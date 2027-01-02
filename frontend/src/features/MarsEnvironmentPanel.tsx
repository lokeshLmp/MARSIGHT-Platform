import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ENV_ACCESS_LABELS,
  ENV_CLASSIFICATION_LABELS,
  ENV_DOMAIN_LABELS,
  ENV_FRESHNESS_LABELS,
  ENV_SOURCE_FEED_STATUS_LABELS,
  fetchEnvironmentObservations,
  fetchEnvironmentOverview,
  fetchEnvironmentSources,
  fetchEnvironmentSynthesis,
  fetchRoverWeather,
  formatEnvCacheStatus,
  formatEnvMetric,
  formatEnvRetrievalMode,
  isSafeEnvironmentUrl,
  type EnvironmentObservationRecord,
  type EnvironmentOverviewResponse,
  type EnvironmentRoverWeatherResponse,
  type EnvironmentSourceRecord,
  type EnvironmentSynthesisItem,
  type RoverWeatherSolRecord,
} from './environmentApi'
import { createRequestSequence, isAbortError } from './missionState'
import './mars-environment.css'

interface MarsEnvironmentPanelProps {
  onOpenActiveMissions?: () => void
  onOpenArchives?: () => void
  onOpenCatalogue?: () => void
}

type EnvSubView = 'overview' | 'weather' | 'observations' | 'synthesis' | 'sources'

/** Lightweight SVG polyline chart built strictly from real retrieved numeric sols (nulls create gaps). */
function SolSeriesChart({
  title,
  unit,
  sols,
  series,
}: {
  title: string
  unit: string
  sols: RoverWeatherSolRecord[]
  series: Array<{ label: string; color: string; pick: (s: RoverWeatherSolRecord) => number | null }>
}) {
  const ordered = useMemo(() => [...sols].reverse(), [sols])
  const allValues = useMemo(() => {
    const vals: number[] = []
    for (const s of ordered) {
      for (const line of series) {
        const v = line.pick(s)
        if (v !== null && Number.isFinite(v)) vals.push(v)
      }
    }
    return vals
  }, [ordered, series])

  if (ordered.length < 2 || allValues.length === 0) {
    return (
      <div className="env-chart-box">
        <strong>{title}</strong>
        <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--muted)' }}>
          Insufficient valid numeric samples returned to plot {title.toLowerCase()} (missing values are never filled with zero).
        </p>
      </div>
    )
  }

  const w = 440
  const h = 156
  const padL = 44
  const padR = 14
  const padT = 14
  const padB = 26
  const minVal = Math.min(...allValues)
  const maxVal = Math.max(...allValues)
  const span = maxVal - minVal || 1
  const xAt = (idx: number) => padL + (idx / Math.max(1, ordered.length - 1)) * (w - padL - padR)
  const yAt = (val: number) => padT + (1 - (val - minVal) / span) * (h - padT - padB)

  const buildSegments = (pick: (s: RoverWeatherSolRecord) => number | null): Array<{ pts: string; single: { x: number; y: number } | null }> => {
    const segs: Array<{ pts: string; single: { x: number; y: number } | null }> = []
    let current: Array<{ x: number; y: number }> = []
    const flush = () => {
      if (current.length === 0) return
      segs.push({
        pts: current.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
        single: current.length === 1 ? current[0] : null,
      })
      current = []
    }
    ordered.forEach((s, idx) => {
      const v = pick(s)
      if (v === null || !Number.isFinite(v)) {
        flush()
        return
      }
      current.push({ x: xAt(idx), y: yAt(v) })
    })
    flush()
    return segs
  }

  const firstSol = ordered[0]?.sol ?? '—'
  const lastSol = ordered[ordered.length - 1]?.sol ?? '—'

  return (
    <div className="env-chart-box">
      <div className="env-chart-meta">
        <strong style={{ color: 'var(--text)' }}>{title}</strong>
        <span>
          {minVal.toFixed(1)} – {maxVal.toFixed(1)} {unit}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="env-chart-svg"
        role="img"
        aria-label={`${title} across Sol ${firstSol} to Sol ${lastSol}, range ${minVal.toFixed(1)} to ${maxVal.toFixed(1)} ${unit}`}
      >
        <line x1={padL} y1={padT} x2={w - padR} y2={padT} stroke="var(--line)" strokeWidth="1" />
        <line x1={padL} y1={h - padB} x2={w - padR} y2={h - padB} stroke="var(--line-strong)" strokeWidth="1" />
        <text x={padL - 6} y={padT + 4} textAnchor="end" fontSize="10" fill="var(--muted)">
          {maxVal.toFixed(0)}
        </text>
        <text x={padL - 6} y={h - padB} textAnchor="end" fontSize="10" fill="var(--muted)">
          {minVal.toFixed(0)}
        </text>
        <text x={padL} y={h - 8} textAnchor="start" fontSize="10" fill="var(--muted)">
          Sol {firstSol}
        </text>
        <text x={w - padR} y={h - 8} textAnchor="end" fontSize="10" fill="var(--muted)">
          Sol {lastSol}
        </text>
        {series.map((line) =>
          buildSegments(line.pick).map((seg, sIdx) =>
            seg.single ? (
              <circle
                key={`${line.label}-pt-${sIdx}`}
                cx={seg.single.x.toFixed(1)}
                cy={seg.single.y.toFixed(1)}
                r="2.5"
                fill={line.color}
              />
            ) : (
              <polyline
                key={`${line.label}-${sIdx}`}
                fill="none"
                stroke={line.color}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={seg.pts}
              />
            ),
          ),
        )}
      </svg>
      <div className="env-chart-meta" style={{ flexWrap: 'wrap' }}>
        {series.map((line) => (
          <span key={line.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <i style={{ width: 10, height: 3, background: line.color, display: 'inline-block', borderRadius: 2 }} />
            {line.label} ({unit})
          </span>
        ))}
      </div>
    </div>
  )
}

export function MarsEnvironmentPanel({
  onOpenActiveMissions,
  onOpenArchives,
  onOpenCatalogue,
}: MarsEnvironmentPanelProps) {
  const [subView, setSubView] = useState<EnvSubView>('overview')

  const [overview, setOverview] = useState<EnvironmentOverviewResponse | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  const [sources, setSources] = useState<EnvironmentSourceRecord[]>([])
  const [observations, setObservations] = useState<EnvironmentObservationRecord[]>([])
  const [obsLoading, setObsLoading] = useState(false)
  const [obsError, setObsError] = useState<string | null>(null)
  const [domainFilter, setDomainFilter] = useState('')
  const [classFilter, setClassFilter] = useState('')
  const [obsQuery, setObsQuery] = useState('')

  const [synthesis, setSynthesis] = useState<EnvironmentSynthesisItem[]>([])
  const [synError, setSynError] = useState<string | null>(null)

  const [weatherMission, setWeatherMission] = useState<'msl-curiosity' | 'mars2020-perseverance'>('msl-curiosity')
  const [weatherLimit, setWeatherLimit] = useState(30)
  const [weatherSolMin, setWeatherSolMin] = useState('')
  const [weatherSolMax, setWeatherSolMax] = useState('')
  const [weatherFilterErr, setWeatherFilterErr] = useState<string | null>(null)
  const [weatherData, setWeatherData] = useState<EnvironmentRoverWeatherResponse | null>(null)
  const [runtimeWeatherBySource, setRuntimeWeatherBySource] = useState<Record<string, EnvironmentRoverWeatherResponse>>({})
  const [weatherLoading, setWeatherLoading] = useState(false)
  const [weatherError, setWeatherError] = useState<string | null>(null)
  const weatherSeqRef = useRef(createRequestSequence())

  const loadBootstrap = useCallback(async (signal?: AbortSignal) => {
    setOverviewLoading(true)
    setOverviewError(null)
    try {
      const [ov, src, syn] = await Promise.all([
        fetchEnvironmentOverview(signal),
        fetchEnvironmentSources(signal),
        fetchEnvironmentSynthesis(undefined, signal),
      ])
      setOverview(ov)
      setSources(src.sources)
      setSynthesis(syn.items)
      setSynError(null)
    } catch (err) {
      if (isAbortError(err)) return
      const msg = err instanceof Error ? err.message : 'Unable to load Mars Environment Intelligence.'
      setOverviewError(msg)
      setSynError(msg)
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const loadObservations = useCallback(async () => {
    setObsLoading(true)
    setObsError(null)
    try {
      const res = await fetchEnvironmentObservations({
        domain: domainFilter,
        classification: classFilter,
        q: obsQuery,
        pageSize: 48,
      })
      setObservations(res.observations)
    } catch (err) {
      setObsError(err instanceof Error ? err.message : 'Unable to load environmental observations.')
    } finally {
      setObsLoading(false)
    }
  }, [domainFilter, classFilter, obsQuery])

  const loadWeather = useCallback(
    async (missionId: 'msl-curiosity' | 'mars2020-perseverance', limit: number, solMin: number | null, solMax: number | null) => {
      const token = weatherSeqRef.current.next()
      setWeatherLoading(true)
      setWeatherError(null)
      try {
        const res = await fetchRoverWeather(missionId, { limit, solMin, solMax })
        if (!weatherSeqRef.current.isLatest(token)) return
        setWeatherData(res)
        setRuntimeWeatherBySource((prev) => ({ ...prev, [res.source_id]: res }))
      } catch (err) {
        if (!weatherSeqRef.current.isLatest(token)) return
        setWeatherData(null)
        setWeatherError(err instanceof Error ? err.message : 'Unable to load rover weather summary.')
      } finally {
        if (weatherSeqRef.current.isLatest(token)) {
          setWeatherLoading(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    const controller = new AbortController()
    void loadBootstrap(controller.signal)
    void loadObservations()
    return () => controller.abort()
    // Initial bootstrap only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleWeatherSubmit = (nextMission = weatherMission, nextLimit = weatherLimit) => {
    const parseSol = (raw: string): number | null | 'err' => {
      const trimmed = raw.trim()
      if (!trimmed) return null
      if (!/^\d+$/.test(trimmed)) return 'err'
      const n = Number(trimmed)
      return Number.isInteger(n) && n >= 0 && n <= 20000 ? n : 'err'
    }
    const min = parseSol(weatherSolMin)
    const max = parseSol(weatherSolMax)
    if (min === 'err' || max === 'err') {
      setWeatherFilterErr('Sol filters must be whole integers between 0 and 20,000.')
      return
    }
    if (min !== null && max !== null && min > max) {
      setWeatherFilterErr('Minimum sol must be less than or equal to maximum sol.')
      return
    }
    setWeatherFilterErr(null)
    void loadWeather(nextMission, nextLimit, min, max)
  }

  return (
    <section className="env-panel" aria-label="Mars Environment Intelligence">
      <div className="missions-intro">
        <div>
          <span className="eyebrow">G4-D · ATMOSPHERE, WEATHER, DUST &amp; RADIATION</span>
          <h2>Mars Environment Intelligence</h2>
          <p>
            Evidence-based environmental workspace combining verified NASA/JPL/CAB rover weather summary feeds
            (Curiosity REMS &amp; Perseverance MEDA), published planetary atmospheric constants, peer-reviewed historical
            radiation baselines, and orbital PDS archive references.
          </p>
        </div>
        <button type="button" className="secondary-action" onClick={() => void loadBootstrap()} disabled={overviewLoading}>
          {overviewLoading ? 'Refreshing…' : 'Refresh metadata'}
        </button>
      </div>

      <p className="missions-disclaimer-bar" role="note">
        <strong>Scientific boundary:</strong>{' '}
        {overview?.disclaimer ??
          'NONE of these sources represent live spacecraft telemetry, real-time global dust tracking, or certified human-safety forecasts. A reachable HTTP 200 endpoint or fresh local cache never implies current Martian environmental conditions.'}
        {overview?.catalogue_verified_date ? ` Sources verified: ${overview.catalogue_verified_date}.` : ''}
      </p>

      <div className="env-subtabs" role="tablist" aria-label="Environment intelligence views">
        {([
          ['overview', 'Overview'],
          ['weather', 'Rover Weather (REMS & MEDA)'],
          ['observations', 'Atmosphere, Dust & Radiation'],
          ['synthesis', 'Scientific Synthesis'],
          ['sources', 'Sources & Feasibility'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={subView === key}
            className={`env-subtab ${subView === key ? 'is-active' : ''}`}
            onClick={() => {
              setSubView(key)
              if (key === 'weather' && !weatherData && !weatherLoading) {
                void loadWeather(weatherMission, weatherLimit, null, null)
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {overviewError && (
        <p className="obs-state-banner is-warn" role="alert">
          Unable to load Environment Intelligence API: {overviewError}
        </p>
      )}

      {/* OVERVIEW */}
      {subView === 'overview' && overview && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="env-stat-grid" aria-label="Derived environment catalogue statistics">
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.total_sources}</span>
              <span className="env-stat-label">Evaluated sources</span>
            </div>
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.verified_api_sources}</span>
              <span className="env-stat-label">Reachable JSON endpoints</span>
            </div>
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.external_archive_sources}</span>
              <span className="env-stat-label">External PDS archive portals</span>
            </div>
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.deferred_sources}</span>
              <span className="env-stat-label">Deferred / empty feeds</span>
            </div>
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.total_catalogue_observations}</span>
              <span className="env-stat-label">Catalogue reference records</span>
            </div>
            <div className="env-stat-card">
              <span className="env-stat-value">{overview.counts.total_synthesis_items}</span>
              <span className="env-stat-label">Evidence-linked syntheses</span>
            </div>
          </div>

          <div className="env-chart-grid">
            <div className="env-box">
              <span className="eyebrow">RECORDS BY DOMAIN</span>
              <ul className="env-kv-list">
                {Object.entries(overview.counts.observations_by_domain).map(([dom, cnt]) => (
                  <li key={dom}>
                    <span>{ENV_DOMAIN_LABELS[dom as keyof typeof ENV_DOMAIN_LABELS] ?? dom}</span>
                    <strong>{cnt}</strong>
                  </li>
                ))}
              </ul>
            </div>
            <div className="env-box">
              <span className="eyebrow">RECORDS BY MEASUREMENT CLASS</span>
              <ul className="env-kv-list">
                {Object.entries(overview.counts.observations_by_classification).map(([cls, cnt]) => (
                  <li key={cls}>
                    <span>{ENV_CLASSIFICATION_LABELS[cls as keyof typeof ENV_CLASSIFICATION_LABELS] ?? cls}</span>
                    <strong>{cnt}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="env-box">
            <span className="eyebrow">INTEGRATION WITH EXISTING MARSIGHT CAPABILITIES</span>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--muted)' }}>
              G4-D reuses rather than duplicates MARSIGHT&apos;s existing solar geometry (
              <code>{overview.existing_internal_endpoints.mars24_ephemeris}</code>) and geocentric Earth–Mars geometry (
              <code>{overview.existing_internal_endpoints.jpl_horizons_earth_mars}</code>). Cross-navigate directly to
              active mission context, historical archives, or controlled STAC terrain products:
            </p>
            <div className="mission-links-row">
              {onOpenActiveMissions && (
                <button type="button" className="secondary-action" onClick={onOpenActiveMissions}>
                  Open Active Mars Missions
                </button>
              )}
              {onOpenArchives && (
                <button type="button" className="secondary-action" onClick={onOpenArchives}>
                  Open Mission Archives
                </button>
              )}
              {onOpenCatalogue && (
                <button type="button" className="secondary-action" onClick={onOpenCatalogue}>
                  Open Resource Catalogue
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ROVER WEATHER (REMS & MEDA) */}
      {subView === 'weather' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="env-badge-row" role="group" aria-label="Select rover weather instrument">
            <button
              type="button"
              className={`env-pill-btn ${weatherMission === 'msl-curiosity' ? 'is-active' : ''}`}
              aria-pressed={weatherMission === 'msl-curiosity'}
              onClick={() => {
                setWeatherMission('msl-curiosity')
                setWeatherSolMin('')
                setWeatherSolMax('')
                void loadWeather('msl-curiosity', weatherLimit, null, null)
              }}
            >
              Curiosity · REMS (Gale Crater)
            </button>
            <button
              type="button"
              className={`env-pill-btn ${weatherMission === 'mars2020-perseverance' ? 'is-active' : ''}`}
              aria-pressed={weatherMission === 'mars2020-perseverance'}
              onClick={() => {
                setWeatherMission('mars2020-perseverance')
                setWeatherSolMin('')
                setWeatherSolMax('')
                void loadWeather('mars2020-perseverance', weatherLimit, null, null)
              }}
            >
              Perseverance · MEDA (Jezero Crater)
            </button>
          </div>

          <form
            className="env-controls"
            onSubmit={(e) => {
              e.preventDefault()
              handleWeatherSubmit()
            }}
          >
            <label>
              Recent sols shown
              <select
                className="env-select"
                value={weatherLimit}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setWeatherLimit(next)
                  handleWeatherSubmit(weatherMission, next)
                }}
              >
                <option value={7}>7</option>
                <option value={30}>30</option>
                <option value={90}>90</option>
              </select>
            </label>
            <label>
              Sol min
              <input
                type="text"
                inputMode="numeric"
                className="env-input"
                placeholder="Optional"
                value={weatherSolMin}
                onChange={(e) => setWeatherSolMin(e.target.value)}
              />
            </label>
            <label>
              Sol max
              <input
                type="text"
                inputMode="numeric"
                className="env-input"
                placeholder="Optional"
                value={weatherSolMax}
                onChange={(e) => setWeatherSolMax(e.target.value)}
              />
            </label>
            <button type="submit" className="secondary-action" disabled={weatherLoading}>
              Apply
            </button>
          </form>

          {weatherFilterErr && <p className="obs-state-banner is-warn" role="alert">{weatherFilterErr}</p>}
          {weatherLoading && <p className="obs-state-banner" role="status">Loading public weather summary JSON…</p>}
          {weatherError && <p className="obs-state-banner is-warn" role="alert">{weatherError}</p>}

          {weatherData && !weatherLoading && (
            <>
              <div className="env-badge-row">
                <span className="e-badge tone-cool">{ENV_CLASSIFICATION_LABELS[weatherData.measurement_classification]}</span>
                <span className={`e-badge ${weatherData.freshness === 'stale_upstream_feed' || weatherData.freshness === 'unknown' ? 'tone-warn' : ''}`}>
                  {ENV_FRESHNESS_LABELS[weatherData.freshness]}
                </span>
                <span className="e-badge">{formatEnvRetrievalMode(weatherData.retrieval_mode)}</span>
                <span className={`e-badge ${weatherData.access_status === 'temporarily_unavailable' ? 'tone-warn' : ''}`}>
                  {ENV_ACCESS_LABELS[weatherData.access_status]}
                </span>
              </div>

              {weatherData.summary?.is_upstream_stale && weatherData.summary.staleness_note && (
                <p className="obs-state-banner is-warn" role="alert">
                  <strong>Stale upstream data:</strong> {weatherData.summary.staleness_note}
                </p>
              )}

              <div className="env-box" aria-label="Provenance and freshness separation">
                <span className="eyebrow">PROVENANCE &amp; FRESHNESS AXES (KEPT SEPARATE)</span>
                <ul className="env-kv-list">
                  <li>
                    <span>Upstream observation freshness</span>
                    <strong>
                      {ENV_FRESHNESS_LABELS[weatherData.freshness]}
                      {weatherData.summary?.observation_age_days != null
                        ? ` (${weatherData.summary.observation_age_days} d old; stale >${weatherData.summary.stale_threshold_days} d)`
                        : weatherData.summary
                          ? ` (stale >${weatherData.summary.stale_threshold_days} d)`
                          : ''}
                    </strong>
                  </li>
                  <li>
                    <span>Local cache status</span>
                    <strong>
                      {formatEnvCacheStatus(weatherData.cache_status)}
                      {weatherData.cache_age_seconds != null ? ` (cache age: ${Math.round(weatherData.cache_age_seconds)} s)` : ''}
                    </strong>
                  </li>
                  <li>
                    <span>Latest retrieval</span>
                    <strong>
                      {weatherData.retrieval_succeeded ? 'Succeeded' : 'Failed / degraded'}
                      {weatherData.retrieved_at_utc ? ` (${weatherData.retrieved_at_utc})` : ''}
                    </strong>
                  </li>
                  <li>
                    <span>Source availability</span>
                    <strong>{ENV_ACCESS_LABELS[weatherData.access_status]}</strong>
                  </li>
                  {weatherData.summary && (
                    <li>
                      <span>Temporal coverage</span>
                      <strong>
                        {weatherData.summary.earliest_terrestrial_date ?? 'Unspecified'} →{' '}
                        {weatherData.summary.latest_terrestrial_date ?? 'Unspecified'} (
                        {weatherData.summary.total_sols_in_feed.toLocaleString()} sols)
                      </strong>
                    </li>
                  )}
                </ul>
                {weatherData.summary?.timestamp_precision_note && (
                  <small style={{ color: 'var(--muted)' }}>
                    <strong>Timestamp note:</strong> {weatherData.summary.timestamp_precision_note}
                  </small>
                )}
              </div>

              {weatherData.error_message && (
                <p className="obs-state-banner is-warn" role="alert">
                  {weatherData.error_message}
                </p>
              )}

              {weatherData.upstream_disclaimer && (
                <p className="obs-state-banner" role="note">
                  <strong>Source disclaimer (CAB / NASA):</strong> {weatherData.upstream_disclaimer}
                </p>
              )}

              {weatherData.summary && (
                <div className="env-stat-grid">
                  <div className="env-stat-card">
                    <span className="env-stat-value">
                      {weatherData.summary.latest_sol != null ? `Sol ${weatherData.summary.latest_sol}` : 'N/A'}
                    </span>
                    <span className="env-stat-label">
                      Latest date: {weatherData.summary.latest_terrestrial_date ?? 'Unspecified'}
                    </span>
                  </div>
                  <div className="env-stat-card">
                    <span className="env-stat-value">{formatEnvMetric(weatherData.summary.pressure_pa_mean, 'Pa')}</span>
                    <span className="env-stat-label">
                      Mean pressure ({weatherData.summary.pressure_valid_count} valid sols)
                    </span>
                  </div>
                  <div className="env-stat-card">
                    <span className="env-stat-value">
                      {weatherData.summary.air_temp_c_min != null && weatherData.summary.air_temp_c_max != null
                        ? `${weatherData.summary.air_temp_c_min} to ${weatherData.summary.air_temp_c_max} °C`
                        : 'N/A'}
                    </span>
                    <span className="env-stat-label">Air temperature range (returned subset)</span>
                  </div>
                  <div className="env-stat-card">
                    <span className="env-stat-value">{weatherData.summary.total_sols_in_feed.toLocaleString()}</span>
                    <span className="env-stat-label">Total sols in upstream feed</span>
                  </div>
                </div>
              )}

              {weatherData.sols.length > 0 && (
                <>
                  <div className="env-chart-grid">
                    <SolSeriesChart
                      title="Atmospheric Pressure"
                      unit="Pa"
                      sols={weatherData.sols}
                      series={[{ label: 'Pressure', color: 'var(--cool)', pick: (s) => s.pressure_pa }]}
                    />
                    <SolSeriesChart
                      title="Diurnal Air Temperature"
                      unit="°C"
                      sols={weatherData.sols}
                      series={[
                        { label: 'Max air temp', color: 'var(--accent)', pick: (s) => s.max_air_temp_c },
                        { label: 'Min air temp', color: 'var(--cool)', pick: (s) => s.min_air_temp_c },
                      ]}
                    />
                  </div>

                  <div className="env-table-wrap">
                    <table className="env-table">
                      <thead>
                        <tr>
                          <th>Sol</th>
                          <th>Earth Date</th>
                          <th>Ls (deg)</th>
                          <th>Pressure (Pa)</th>
                          <th>Air Min/Max (°C)</th>
                          <th>Ground Min/Max (°C)</th>
                          <th>Opacity</th>
                          <th>UV Index</th>
                        </tr>
                      </thead>
                      <tbody>
                        {weatherData.sols.map((s) => (
                          <tr key={`${s.sol ?? 'x'}-${s.terrestrial_date ?? 'y'}`}>
                            <td>{s.sol ?? 'N/A'}</td>
                            <td>{s.terrestrial_date ?? 'N/A'}</td>
                            <td>{s.ls_deg ?? 'N/A'}</td>
                            <td>{s.pressure_pa ?? 'N/A'}</td>
                            <td>
                              {s.min_air_temp_c ?? 'N/A'} / {s.max_air_temp_c ?? 'N/A'}
                            </td>
                            <td>
                              {s.min_ground_temp_c ?? 'N/A'} / {s.max_ground_temp_c ?? 'N/A'}
                            </td>
                            <td>{s.atmo_opacity_label ?? 'N/A'}</td>
                            <td>{s.uv_irradiance_index ?? 'N/A'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {weatherData.sols.length === 0 && !weatherError && (
                <p className="obs-state-banner">No weather sols returned for the applied filters.</p>
              )}

              <div className="mission-links-row">
                {isSafeEnvironmentUrl(weatherData.source_url) && (
                  <a href={weatherData.source_url} target="_blank" rel="noopener noreferrer" className="mission-ext-link">
                    Upstream JSON endpoint ↗
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ATMOSPHERE, DUST & RADIATION OBSERVATIONS */}
      {subView === 'observations' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <form
            className="env-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void loadObservations()
            }}
          >
            <label>
              Domain
              <select className="env-select" value={domainFilter} onChange={(e) => setDomainFilter(e.target.value)}>
                <option value="">All domains</option>
                {Object.entries(ENV_DOMAIN_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Measurement class
              <select className="env-select" value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
                <option value="">All classes</option>
                {Object.entries(ENV_CLASSIFICATION_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Search
              <input
                type="search"
                className="env-input"
                placeholder="Variable, instrument…"
                value={obsQuery}
                onChange={(e) => setObsQuery(e.target.value)}
              />
            </label>
            <button type="submit" className="secondary-action" disabled={obsLoading}>
              Apply
            </button>
          </form>

          {obsLoading && <p className="obs-state-banner" role="status">Loading environmental records…</p>}
          {obsError && <p className="obs-state-banner is-warn" role="alert">{obsError}</p>}

          {!obsLoading && observations.length === 0 && (
            <p className="obs-state-banner">No environmental records matched the applied filters.</p>
          )}

          <div className="env-card-grid">
            {observations.map((obs) => (
              <article key={obs.observation_id} className="env-obs-card">
                <span className="eyebrow">
                  {ENV_DOMAIN_LABELS[obs.domain]} · {obs.spatial_location}
                </span>
                <strong>{obs.variable}</strong>
                <div className="env-obs-value">{obs.value_display}</div>
                <div className="env-badge-row">
                  <span className="e-badge tone-cool">{ENV_CLASSIFICATION_LABELS[obs.measurement_classification]}</span>
                  <span className="e-badge">{ENV_FRESHNESS_LABELS[obs.freshness]}</span>
                </div>
                <small style={{ color: 'var(--muted)' }}>
                  Period: {obs.acquisition_timestamp_label}
                  {obs.instrument ? ` · ${obs.instrument}` : ''}
                </small>
                <small style={{ color: 'var(--muted)' }}>Source: {obs.source_organization}</small>
                {obs.limitations.length > 0 && (
                  <small style={{ color: 'var(--muted)' }}>{obs.limitations[0]}</small>
                )}
                {isSafeEnvironmentUrl(obs.source_url) && (
                  <a
                    href={obs.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mission-ext-link"
                    style={{ width: 'fit-content', marginTop: 4 }}
                  >
                    Source record ↗
                  </a>
                )}
              </article>
            ))}
          </div>
        </div>
      )}

      {/* SCIENTIFIC SYNTHESIS */}
      {subView === 'synthesis' && (
        <div style={{ display: 'grid', gap: 12 }}>
          {synError && <p className="obs-state-banner is-warn" role="alert">{synError}</p>}
          {synthesis.map((item) => (
            <article key={item.synthesis_id} className="env-box">
              <span className="eyebrow">{ENV_DOMAIN_LABELS[item.domain]} · EVIDENCE-LINKED SYNTHESIS</span>
              <h3 style={{ margin: 0 }}>{item.title}</h3>
              <p style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.5 }}>{item.summary}</p>
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--muted)' }}>
                <strong>Planning relevance:</strong> {item.planning_relevance}
              </p>
              <div className="env-badge-row">
                {item.supporting_observation_ids.map((id) => (
                  <span key={id} className="e-badge tone-cool">
                    Obs: {id}
                  </span>
                ))}
                {item.supporting_source_ids.map((id) => (
                  <span key={id} className="e-badge">
                    Src: {id}
                  </span>
                ))}
              </div>
              <small style={{ color: 'var(--muted)' }}>
                <strong>Limitations:</strong> {item.limitations.join(' ')}
              </small>
            </article>
          ))}
        </div>
      )}

      {/* SOURCES & FEASIBILITY */}
      {subView === 'sources' && (
        <div style={{ display: 'grid', gap: 12 }}>
          <p className="obs-state-banner" role="note">
            <strong>Static catalogue vs. runtime freshness:</strong> Source cards show a point-in-time catalogue
            snapshot verified {overview?.catalogue_verified_date ?? 'at build review'} — <em>not</em> a permanent status.
            For REMS and MEDA, dynamic runtime freshness is re-evaluated from the latest observation date in Rover Weather
            and takes precedence if upstream publishes newer sols.
          </p>
          <div className="env-card-grid">
            {sources.map((src) => {
              const runtime = runtimeWeatherBySource[src.source_id]
              const isWeatherFeed =
                src.source_id === 'nasa_jpl_msl_rems_weather' || src.source_id === 'nasa_jpl_m2020_meda_weather'
              return (
                <article key={src.source_id} className="env-obs-card">
                  <span className="eyebrow">{src.organization}</span>
                  <strong>{src.name}</strong>
                  <div className="env-badge-row">
                    <span
                      className={`e-badge ${src.access_status === 'verified_api' ? 'tone-cool' : src.access_status === 'deferred' || src.access_status === 'empty_upstream_feed' ? 'tone-warn' : ''}`}
                    >
                      {ENV_ACCESS_LABELS[src.access_status]}
                    </span>
                    <span
                      className={`e-badge ${src.operational_or_archival === 'stale_public_feed' || src.operational_or_archival === 'deferred' ? 'tone-warn' : ''}`}
                    >
                      {src.operational_or_archival === 'stale_public_feed' || src.operational_or_archival === 'delayed_public_feed'
                        ? `Snapshot (${overview?.catalogue_verified_date ?? 'catalogue'}): ${ENV_SOURCE_FEED_STATUS_LABELS[src.operational_or_archival]}`
                        : ENV_SOURCE_FEED_STATUS_LABELS[src.operational_or_archival]}
                    </span>
                    <span className="e-badge">{src.is_free ? 'Free / public' : 'Restricted'}</span>
                    <span className="e-badge">{src.machine_readable ? 'Machine-readable' : 'Document'}</span>
                  </div>
                  {isWeatherFeed && (
                    <small style={{ color: 'var(--muted)' }}>
                      <strong>Runtime check:</strong>{' '}
                      {runtime
                        ? `${ENV_FRESHNESS_LABELS[runtime.freshness]} · latest ${runtime.summary?.latest_terrestrial_date ?? 'unspecified'}${runtime.summary?.observation_age_days != null ? ` (${runtime.summary.observation_age_days} d old)` : ''} · ${formatEnvCacheStatus(runtime.cache_status)}`
                        : 'Not yet fetched in this session (open Rover Weather to evaluate dynamically).'}
                    </small>
                  )}
                  <small style={{ color: 'var(--muted)' }}>
                    <strong>Temporal:</strong> {src.temporal_coverage}
                  </small>
                  <small style={{ color: 'var(--muted)' }}>
                    <strong>Spatial:</strong> {src.spatial_coverage}
                  </small>
                  {src.update_frequency && (
                    <small style={{ color: 'var(--muted)' }}>
                      <strong>Updates:</strong> {src.update_frequency}
                    </small>
                  )}
                  <small style={{ color: 'var(--muted)' }}>
                    <strong>License:</strong> {src.licensing_note}
                  </small>
                  {src.limitations.length > 0 && (
                    <small style={{ color: 'var(--muted)' }}>
                      <strong>Caveat:</strong> {src.limitations[0]}
                    </small>
                  )}
                  {isSafeEnvironmentUrl(src.url) && (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mission-ext-link"
                      style={{ width: 'fit-content', marginTop: 4 }}
                    >
                      Open {src.short_name} ↗
                    </a>
                  )}
                </article>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
