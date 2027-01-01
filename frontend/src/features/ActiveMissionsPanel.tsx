import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AVAILABILITY_LABELS,
  fetchMissionObservations,
  fetchMissions,
  fetchMissionSourcesStatus,
  formatObservationTimestamps,
  formatRetrievalModeLabel,
  FRESHNESS_LABELS,
  isSafeMissionUrl,
  OBSERVATION_CATEGORY_LABELS,
  OPERATIONAL_STATUS_LABELS,
  OPERATIONAL_STATUS_SYMBOLS,
  pickSafeThumbnailUrl,
  type MissionObservation,
  type MissionObservationsResponse,
  type MissionRecord,
  type MissionSourceHealth,
  type OperationalStatus,
} from './missionsApi'
import { createRequestSequence, isAbortError } from './missionState'
import './active-missions.css'

interface ActiveMissionsPanelProps {
  onOpenCatalogue?: () => void
}

function SafeMissionImage({
  url,
  alt,
  className,
}: {
  url: string | null
  alt: string
  className: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [url])

  if (!url || !isSafeMissionUrl(url) || failed) {
    return (
      <div className="obs-thumb-fallback" role="img" aria-label={alt}>
        {failed ? 'Upstream image failed to load (original link preserved below)' : 'No preview thumbnail supplied'}
      </div>
    )
  }

  return (
    <img
      src={url}
      alt={alt}
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  )
}

export function ActiveMissionsPanel({ onOpenCatalogue }: ActiveMissionsPanelProps) {
  const [missions, setMissions] = useState<MissionRecord[]>([])
  const [sources, setSources] = useState<MissionSourceHealth[]>([])
  const [catalogueDate, setCatalogueDate] = useState<string | null>(null)
  const [disclaimer, setDisclaimer] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<OperationalStatus | 'all'>('all')
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null)

  const [obsResponse, setObsResponse] = useState<MissionObservationsResponse | null>(null)
  const [obsLoading, setObsLoading] = useState(false)
  const [obsError, setObsError] = useState<string | null>(null)
  const [selectedObs, setSelectedObs] = useState<MissionObservation | null>(null)

  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(12)
  const [solMinInput, setSolMinInput] = useState('')
  const [solMaxInput, setSolMaxInput] = useState('')
  const [instrumentFilter, setInstrumentFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [filterError, setFilterError] = useState<string | null>(null)

  const obsSeqRef = useRef(createRequestSequence())
  const obsAbortRef = useRef<AbortController | null>(null)

  const loadCatalogue = useCallback(async (signal?: AbortSignal) => {
    setListLoading(true)
    setListError(null)
    try {
      const [mRes, sRes] = await Promise.all([
        fetchMissions(undefined, signal),
        fetchMissionSourcesStatus(signal),
      ])
      setMissions(mRes.missions)
      setCatalogueDate(mRes.catalogue_verified_date)
      setDisclaimer(mRes.disclaimer)
      setSources(sRes.sources)
      setSelectedMissionId((prev) => prev ?? mRes.missions[0]?.mission_id ?? null)
    } catch (err) {
      if (isAbortError(err)) return
      setListError(err instanceof Error ? err.message : 'Unable to load Mars mission catalogue.')
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadCatalogue(controller.signal)
    return () => controller.abort()
  }, [loadCatalogue])

  const filteredMissions = useMemo(() => {
    if (statusFilter === 'all') return missions
    return missions.filter((m) => m.operational_status === statusFilter)
  }, [missions, statusFilter])

  const selectedMission = useMemo(
    () => missions.find((m) => m.mission_id === selectedMissionId) ?? null,
    [missions, selectedMissionId],
  )

  const loadObservations = useCallback(
    async (
      mission: MissionRecord,
      opts: { page: number; pageSize: number; solMin: number | null; solMax: number | null; instrument: string; category: string },
    ) => {
      obsAbortRef.current?.abort()
      const controller = new AbortController()
      obsAbortRef.current = controller
      const token = obsSeqRef.current.next()

      setObsLoading(true)
      setObsError(null)
      setSelectedObs(null)
      try {
        const res = await fetchMissionObservations(
          mission.mission_id,
          {
            page: opts.page,
            pageSize: opts.pageSize,
            solMin: opts.solMin,
            solMax: opts.solMax,
            instrument: opts.instrument || null,
            category: opts.category || null,
          },
          controller.signal,
        )
        if (!obsSeqRef.current.isLatest(token)) return
        setObsResponse(res)
        if (mission.observation_source_id) {
          const srcId = mission.observation_source_id
          setSources((prev) =>
            prev.map((s) =>
              s.source_id === srcId
                ? {
                    ...s,
                    availability: res.availability,
                    retrieval_mode: res.retrieval_mode,
                    last_successful_retrieval_utc:
                      res.retrieved_at_utc ?? s.last_successful_retrieval_utc,
                    last_error_summary: res.error_message ?? null,
                  }
                : s,
            ),
          )
        }
      } catch (err) {
        if (isAbortError(err) || !obsSeqRef.current.isLatest(token)) return
        setObsResponse(null)
        setObsError(
          err instanceof Error
            ? err.message
            : 'Observation request failed. This does not imply the mission is inactive.',
        )
        if (mission.observation_source_id) {
          const srcId = mission.observation_source_id
          setSources((prev) =>
            prev.map((s) =>
              s.source_id === srcId
                ? {
                    ...s,
                    availability: 'temporarily_unavailable',
                    last_error_summary: err instanceof Error ? err.message : 'Request failed',
                  }
                : s,
            ),
          )
        }
      } finally {
        if (obsSeqRef.current.isLatest(token)) {
          setObsLoading(false)
        }
      }
    },
    [],
  )

  // Lazy-load observations only when the user selects a mission with a supported adapter.
  useEffect(() => {
    obsAbortRef.current?.abort()
    obsSeqRef.current.invalidate()
    setObsResponse(null)
    setObsError(null)
    setSelectedObs(null)
    setFilterError(null)
    setPage(0)
    setSolMinInput('')
    setSolMaxInput('')
    setInstrumentFilter('')
    setCategoryFilter('')
    if (selectedMission?.observation_feed_supported) {
      void loadObservations(selectedMission, {
        page: 0,
        pageSize,
        solMin: null,
        solMax: null,
        instrument: '',
        category: '',
      })
    }
    return () => {
      obsAbortRef.current?.abort()
    }
    // Intentionally scoped to mission change so filter edits apply cleanly on Submit/Page change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMission?.mission_id])

  const parseSolFilters = (): { ok: true; solMin: number | null; solMax: number | null } | { ok: false; error: string } => {
    const parseOne = (raw: string): number | null | 'err' => {
      const trimmed = raw.trim()
      if (!trimmed) return null
      if (!/^\d+$/.test(trimmed)) return 'err'
      const num = Number(trimmed)
      if (!Number.isInteger(num) || num < 0 || num > 20000) return 'err'
      return num
    }
    const min = parseOne(solMinInput)
    const max = parseOne(solMaxInput)
    if (min === 'err' || max === 'err') {
      return { ok: false, error: 'Sol filters must be whole integers between 0 and 20,000.' }
    }
    if (min !== null && max !== null && min > max) {
      return { ok: false, error: 'Minimum sol must be less than or equal to maximum sol.' }
    }
    return { ok: true, solMin: min, solMax: max }
  }

  const handleApplyFilters = (nextPage = 0, nextPageSize = pageSize) => {
    if (!selectedMission || !selectedMission.observation_feed_supported) return
    const parsed = parseSolFilters()
    if (!parsed.ok) {
      setFilterError(parsed.error)
      return
    }
    setFilterError(null)
    setPage(nextPage)
    void loadObservations(selectedMission, {
      page: nextPage,
      pageSize: nextPageSize,
      solMin: parsed.solMin,
      solMax: parsed.solMax,
      instrument: instrumentFilter,
      category: categoryFilter,
    })
  }

  return (
    <section className="missions-panel" aria-label="Active Mars missions intelligence">
      <div className="missions-intro">
        <div>
          <span className="eyebrow">G4-B · PUBLIC MISSION INTELLIGENCE</span>
          <h2>Mars Missions &amp; Delayed Observation Explorer</h2>
          <p>
            Evidence-based catalogue of priority NASA and ESA Mars missions paired with unauthenticated
            public raw browse imagery where supported. Operational status is tracked independently from
            observation-feed availability.
          </p>
        </div>
        <button
          type="button"
          className="secondary-action"
          onClick={() => void loadCatalogue()}
          disabled={listLoading}
        >
          {listLoading ? 'Refreshing…' : 'Refresh status'}
        </button>
      </div>

      <p className="missions-disclaimer-bar" role="note">
        <strong>Scientific boundary:</strong>{' '}
        {disclaimer ??
          'Publicly released mission observations are delayed or archival — NOT live spacecraft telemetry or real-time camera feeds. Endpoint failures never indicate mission inactivity.'}
        {catalogueDate ? ` Catalogue status verified: ${catalogueDate}.` : ''}
      </p>

      {/* Source Status Strip */}
      {sources.length > 0 && (
        <div className="missions-source-strip" role="list" aria-label="Mission observation source health">
          {sources.map((src) => (
            <div key={src.source_id} className="missions-source-chip" role="listitem">
              <div className="missions-source-chip-head">
                <strong>{src.label}</strong>
                <span className={`m-badge avail-${src.availability}`}>
                  {AVAILABILITY_LABELS[src.availability]}
                </span>
              </div>
              <small>
                {FRESHNESS_LABELS[src.freshness]} · {formatRetrievalModeLabel(src.retrieval_mode)}
                {src.last_successful_retrieval_utc ? ` · Last ok: ${src.last_successful_retrieval_utc}` : ''}
              </small>
            </div>
          ))}
        </div>
      )}

      {/* List Loading / Error */}
      {listLoading && (
        <p className="obs-state-banner" role="status" aria-live="polite">
          Loading verified Mars mission catalogue…
        </p>
      )}
      {listError && (
        <p className="obs-state-banner is-warn" role="alert">
          Unable to reach missions API: {listError}
        </p>
      )}

      {/* Status Filter */}
      {!listLoading && missions.length > 0 && (
        <>
          <div className="missions-filter-bar" role="group" aria-label="Filter missions by operational status">
            {([
              ['all', 'All missions'],
              ['extended_mission', 'Extended mission'],
              ['ended', 'Mission ended'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`missions-filter-btn ${statusFilter === key ? 'is-active' : ''}`}
                aria-pressed={statusFilter === key}
                onClick={() => setStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Mission Cards Grid */}
          <div className="missions-grid" role="group" aria-label="Mars missions catalogue">
            {filteredMissions.map((m) => {
              const isSelected = m.mission_id === selectedMissionId
              return (
                <button
                  key={m.mission_id}
                  type="button"
                  className={`mission-card ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedMissionId(m.mission_id)}
                >
                  <div className="mission-card-head">
                    <div>
                      <span className="eyebrow">
                        {m.operator} · {m.mission_type.toUpperCase()}
                      </span>
                      <h3>{m.name}</h3>
                      <div className="mission-card-sub">{m.location_label}</div>
                    </div>
                  </div>
                  <p className="mission-card-desc">{m.description}</p>
                  <div className="mission-badge-row">
                    <span className={`m-badge op-${m.operational_status}`}>
                      <span aria-hidden="true">{OPERATIONAL_STATUS_SYMBOLS[m.operational_status]}</span>
                      {OPERATIONAL_STATUS_LABELS[m.operational_status]}
                    </span>
                    <span className={`m-badge avail-${m.data_availability}`}>
                      {m.observation_feed_supported ? 'Delayed raw feed' : FRESHNESS_LABELS[m.data_freshness]}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        </>
      )}

      {/* Selected Mission Detail + Observation Explorer */}
      {selectedMission && (
        <div className="mission-detail-box" role="region" aria-label={`${selectedMission.name} details`}>
          <div className="mission-detail-head">
            <div>
              <span className="eyebrow">
                {selectedMission.operator} · {selectedMission.spacecraft_name}
              </span>
              <h3>{selectedMission.name}</h3>
            </div>
            <div className="mission-badge-row">
              <span className={`m-badge op-${selectedMission.operational_status}`}>
                <span aria-hidden="true">{OPERATIONAL_STATUS_SYMBOLS[selectedMission.operational_status]}</span>
                {OPERATIONAL_STATUS_LABELS[selectedMission.operational_status]}
              </span>
              <span className="m-badge">{FRESHNESS_LABELS[selectedMission.data_freshness]}</span>
            </div>
          </div>

          <dl className="mission-meta-dl">
            <div>
              <dt>Operational status note</dt>
              <dd>{selectedMission.operational_status_note}</dd>
            </div>
            <div>
              <dt>Timeline</dt>
              <dd>
                Launch {selectedMission.launch_date ?? 'N/A'} · Arrival {selectedMission.arrival_date ?? 'N/A'}
                {selectedMission.end_date ? ` · Ended ${selectedMission.end_date}` : ''}
              </dd>
            </div>
            <div>
              <dt>Status verified</dt>
              <dd>
                {selectedMission.status_verification_date}
                {isSafeMissionUrl(selectedMission.status_source_url) && (
                  <>
                    {' · '}
                    <a
                      href={selectedMission.status_source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mission-ext-link"
                      aria-label={`Official status verification source for ${selectedMission.name} (opens in a new tab)`}
                    >
                      Status source ↗
                    </a>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt>Freshness &amp; attribution</dt>
              <dd>
                {selectedMission.freshness_note} ({selectedMission.attribution})
              </dd>
            </div>
          </dl>

          <div>
            <span className="eyebrow">VERIFIED INSTRUMENTS</span>
            <div className="mission-instruments-grid" style={{ marginTop: 8 }}>
              {selectedMission.instruments.map((inst) => (
                <div key={inst.code} className="mission-inst-card">
                  <strong>
                    {inst.code} — {inst.name}
                  </strong>
                  <small>{inst.description}</small>
                </div>
              ))}
            </div>
          </div>

          <div className="mission-links-row">
            {selectedMission.resources
              .filter((r) => isSafeMissionUrl(r.url))
              .map((res) => (
                <a
                  key={res.url}
                  href={res.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mission-ext-link"
                >
                  {res.label} ↗
                </a>
              ))}
            {selectedMission.marsight_catalogue_collection && onOpenCatalogue && (
              <button type="button" className="secondary-action" onClick={onOpenCatalogue}>
                Open in Resource Catalogue
              </button>
            )}
          </div>

          {/* Observation Explorer */}
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 14, display: 'grid', gap: 12 }}>
            <div className="mission-detail-head">
              <div>
                <span className="eyebrow">OBSERVATION EXPLORER</span>
                <h4 style={{ margin: '2px 0' }}>
                  {selectedMission.observation_feed_supported
                    ? 'Delayed Public Raw Browse Observations'
                    : 'Archive / Portal Access Only'}
                </h4>
              </div>
              {obsResponse && (
                <span className={`m-badge avail-${obsResponse.availability}`}>
                  {AVAILABILITY_LABELS[obsResponse.availability]} · {formatRetrievalModeLabel(obsResponse.retrieval_mode)}
                </span>
              )}
            </div>

            {!selectedMission.observation_feed_supported ? (
              <p className="obs-state-banner">
                {selectedMission.freshness_note} Automated observation streaming is not integrated for this
                mission in G4-B; use the official archive links above.
              </p>
            ) : (
              <>
                <form
                  className="obs-controls"
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleApplyFilters(0, pageSize)
                  }}
                >
                  <label>
                    Sol min
                    <input
                      type="text"
                      inputMode="numeric"
                      className="missions-input"
                      placeholder="e.g. 2070"
                      value={solMinInput}
                      onChange={(e) => setSolMinInput(e.target.value)}
                    />
                  </label>
                  <label>
                    Sol max
                    <input
                      type="text"
                      inputMode="numeric"
                      className="missions-input"
                      placeholder="e.g. 2082"
                      value={solMaxInput}
                      onChange={(e) => setSolMaxInput(e.target.value)}
                    />
                  </label>
                  <label>
                    Instrument
                    <select
                      className="missions-select"
                      value={instrumentFilter}
                      onChange={(e) => setInstrumentFilter(e.target.value)}
                    >
                      <option value="">All instruments</option>
                      {selectedMission.instruments.map((inst) => (
                        <option key={inst.code} value={inst.code}>
                          {inst.code}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Category (current page)
                    <select
                      className="missions-select"
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                    >
                      <option value="">All categories</option>
                      <option value="engineering_camera">Engineering camera</option>
                      <option value="science_camera">Science camera</option>
                      <option value="microscopic_or_context_camera">Microscopic / context</option>
                    </select>
                  </label>
                  <label>
                    Per page
                    <select
                      className="missions-select"
                      value={pageSize}
                      onChange={(e) => {
                        const nextSize = Number(e.target.value)
                        setPageSize(nextSize)
                        handleApplyFilters(0, nextSize)
                      }}
                    >
                      <option value={6}>6</option>
                      <option value={12}>12</option>
                      <option value={24}>24</option>
                    </select>
                  </label>
                  <button type="submit" className="secondary-action" disabled={obsLoading}>
                    Apply filters
                  </button>
                </form>

                {filterError && (
                  <p className="obs-state-banner is-warn" role="alert">
                    {filterError}
                  </p>
                )}

                {obsLoading && (
                  <p className="obs-state-banner" role="status" aria-live="polite">
                    Fetching delayed public raw observations from NASA/JPL…
                  </p>
                )}

                {obsError && (
                  <p className="obs-state-banner is-warn" role="alert">
                    <strong>Source unavailable:</strong> {obsError}
                  </p>
                )}

                {!obsLoading && obsResponse && (
                  <>
                    <p
                      className={`obs-state-banner ${obsResponse.availability === 'temporarily_unavailable' || obsResponse.is_stale_fallback ? 'is-warn' : ''}`}
                      role="status"
                    >
                      {obsResponse.availability_note}
                      {obsResponse.retrieved_at_utc ? ` Last retrieved: ${obsResponse.retrieved_at_utc}.` : ''}
                      {obsResponse.unsupported_filters_note ? ` ${obsResponse.unsupported_filters_note}` : ''}
                    </p>

                    {obsResponse.observations.length > 0 && (
                      <div className="obs-grid" role="list" aria-label="Mission observations">
                        {obsResponse.observations.map((obs) => {
                          const thumb = pickSafeThumbnailUrl(obs.image_files)
                          const ts = formatObservationTimestamps(obs)
                          return (
                            <article key={`${obs.mission_id}:${obs.observation_id}`} className="obs-card" role="listitem">
                              <div className="obs-thumb-wrap">
                                <SafeMissionImage url={thumb} alt={obs.title} className="obs-thumb" />
                              </div>
                              <div className="obs-card-body">
                                <strong>
                                  {obs.sol != null ? `Sol ${obs.sol}` : 'Sol N/A'} ·{' '}
                                  {obs.instrument_code ?? 'Instrument N/A'}
                                </strong>
                                <span className="obs-card-id">{obs.observation_id}</span>
                                <span>
                                  {OBSERVATION_CATEGORY_LABELS[obs.observation_category] ?? obs.observation_category}
                                </span>
                                <small>Acquired: {ts.acquisitionLabel}</small>
                                <small>Received: {ts.receivedLabel}</small>
                                <button
                                  type="button"
                                  className="obs-card-btn"
                                  onClick={() => setSelectedObs(obs)}
                                >
                                  Inspect metadata
                                </button>
                              </div>
                            </article>
                          )
                        })}
                      </div>
                    )}

                    <div className="obs-pagination">
                      <span>
                        Page {page + 1}
                        {obsResponse.total_matching_results != null
                          ? ` · ${obsResponse.total_matching_results.toLocaleString()} matching`
                          : ''}
                        {obsResponse.total_mission_images != null
                          ? ` (${obsResponse.total_mission_images.toLocaleString()} total in archive)`
                          : ''}
                      </span>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={obsLoading || page === 0}
                          onClick={() => handleApplyFilters(Math.max(0, page - 1), pageSize)}
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          className="secondary-action"
                          disabled={obsLoading || !obsResponse.has_more}
                          onClick={() => handleApplyFilters(page + 1, pageSize)}
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {selectedObs && (
                  <div className="obs-detail-drawer" role="region" aria-label={`Observation details for ${selectedObs.observation_id}`}>
                    <div className="mission-detail-head">
                      <div>
                        <span className="eyebrow">OBSERVATION DETAIL · {FRESHNESS_LABELS[selectedObs.freshness].toUpperCase()}</span>
                        <h4 style={{ margin: '2px 0' }}>{selectedObs.title}</h4>
                      </div>
                      <button
                        type="button"
                        className="secondary-action"
                        onClick={() => setSelectedObs(null)}
                      >
                        Close details
                      </button>
                    </div>
                    <div className="obs-detail-img-wrap">
                      <SafeMissionImage
                        url={
                          isSafeMissionUrl(selectedObs.image_files.large)
                            ? selectedObs.image_files.large
                            : pickSafeThumbnailUrl(selectedObs.image_files)
                        }
                        alt={selectedObs.title}
                        className="obs-detail-img"
                      />
                    </div>
                    {selectedObs.caption && <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--muted)' }}>{selectedObs.caption}</p>}
                    <dl className="mission-meta-dl">
                      <div>
                        <dt>Observation ID</dt>
                        <dd>{selectedObs.observation_id}</dd>
                      </div>
                      <div>
                        <dt>Instrument / Filter</dt>
                        <dd>
                          {selectedObs.instrument_code ?? 'Unspecified'}
                          {selectedObs.instrument_filter ? ` (filter: ${selectedObs.instrument_filter})` : ''}
                        </dd>
                      </div>
                      <div>
                        <dt>Sol / Site / Drive</dt>
                        <dd>
                          Sol {selectedObs.sol ?? 'N/A'} · Site {selectedObs.site_id ?? 'N/A'} · Drive{' '}
                          {selectedObs.drive_id ?? 'N/A'}
                        </dd>
                      </div>
                      <div>
                        <dt>Acquisition timestamp</dt>
                        <dd>{formatObservationTimestamps(selectedObs).acquisitionLabel}</dd>
                      </div>
                      <div>
                        <dt>Mars local solar time</dt>
                        <dd>{formatObservationTimestamps(selectedObs).marsSolTimeLabel}</dd>
                      </div>
                      <div>
                        <dt>Received / Published (UTC)</dt>
                        <dd>{formatObservationTimestamps(selectedObs).receivedLabel}</dd>
                      </div>
                      <div>
                        <dt>Coordinates &amp; globe plotting</dt>
                        <dd>{selectedObs.coordinate_note}</dd>
                      </div>
                      <div>
                        <dt>Provenance &amp; credit</dt>
                        <dd>
                          {selectedObs.provenance_source} · {selectedObs.credit ?? 'NASA/JPL-Caltech'}
                        </dd>
                      </div>
                    </dl>
                    <div className="mission-links-row">
                      {isSafeMissionUrl(selectedObs.source_url) && (
                        <a
                          href={selectedObs.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mission-ext-link"
                        >
                          Original NASA/JPL product page ↗
                        </a>
                      )}
                      {isSafeMissionUrl(selectedObs.image_files.full_res) && (
                        <a
                          href={selectedObs.image_files.full_res}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mission-ext-link"
                        >
                          Full-resolution image ↗
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
