import { useMemo, useState, type FormEvent } from 'react'
import type { BackendHealth } from '../shared/apiClient'
import {
  MARS_EQUATORIAL_RADIUS_M,
  MARS_POLAR_RADIUS_M,
  summarizeMarsRoute,
  type MarsCoordinate,
} from '../shared/planetaryMath'
import { discoverDatasets, type DatasetsResponse } from './resourceCatalogueApi'
import './mission-planner.css'

export type RouteWaypoint = MarsCoordinate & {
  id: string
  label: string
}

type TraversePreset = {
  id: string
  name: string
  region: string
  note: string
  waypoints: Array<{ label: string; latDeg: number; lonDeg: number }>
}

const TRAVERSE_PRESETS: TraversePreset[] = [
  {
    id: 'jezero',
    name: 'Jezero Crater Delta -> Rim',
    region: 'Isidis Planitia margin · Mars 2020 region',
    note: 'Illustrative traverse geometry across western Jezero delta deposits.',
    waypoints: [
      { label: 'Octavia E. Butler site', latDeg: 18.4446, lonDeg: 77.4509 },
      { label: 'Three Forks delta', latDeg: 18.498, lonDeg: 77.402 },
      { label: 'Western crater rim', latDeg: 18.545, lonDeg: 77.315 },
    ],
  },
  {
    id: 'gale',
    name: 'Gale Crater -> Aeolis Mons Foothills',
    region: 'Aeolis Palus · MSL region',
    note: 'Illustrative traverse across Aeolis Palus toward Mount Sharp lower strata.',
    waypoints: [
      { label: 'Bradbury Landing', latDeg: -4.5895, lonDeg: 137.4417 },
      { label: 'Vera Rubin Ridge', latDeg: -4.742, lonDeg: 137.386 },
      { label: 'Gediz Vallis approach', latDeg: -4.818, lonDeg: 137.352 },
    ],
  },
  {
    id: 'south-pole',
    name: 'South Polar Residual Cap Study',
    region: 'DTEPD_076532_0920_076203_0920_A01 region',
    note: 'Reference coordinates near the registered HiRISE South Polar product.',
    waypoints: [
      { label: 'Polar cap margin W', latDeg: -87.95, lonDeg: -116.2 },
      { label: 'Polar cap ridge E', latDeg: -87.87, lonDeg: -112.5 },
    ],
  },
]

const ENVIRONMENT_FACTORS = [
  {
    factor: 'Surface gravity',
    value: '3.72076 m/s² (~0.379 g)',
    classification: 'DOCUMENTED REFERENCE',
    source: 'NASA Mars Fact Sheet (IAU/JPL nominal mean)',
    implication: 'Governs rover traction margins, slope stability limits, and EVA metabolic load baselines.',
  },
  {
    factor: 'Mean surface pressure',
    value: '~610 Pa (6.1 mbar; < 1% Earth sea level)',
    classification: 'DOCUMENTED REFERENCE',
    source: 'NASA Mars Fact Sheet',
    implication: 'Requires full pressurized EVA suits and habitats; prevents liquid water stability at surface.',
  },
  {
    factor: 'Mean solar irradiance',
    value: '~586 W/m² at 1.524 AU (vs 1,361 W/m² at Earth)',
    classification: 'DOCUMENTED REFERENCE',
    source: 'NASA Mars Fact Sheet',
    implication: 'Reduces photovoltaic baseline before atmospheric dust optical depth attenuation.',
  },
  {
    factor: 'Earth–Mars one-way light time',
    value: '3.0 to 22.4 minutes',
    classification: 'DOCUMENTED REFERENCE',
    source: 'Orbital geometry (0.36 to 2.68 AU)',
    implication: 'Real-time teleoperation from Earth is impossible; surface autonomy and local relay are mandatory.',
  },
  {
    factor: 'Planetary shape model',
    value: `${(MARS_EQUATORIAL_RADIUS_M / 1000).toFixed(2)} × ${(MARS_POLAR_RADIUS_M / 1000).toFixed(2)} km`,
    classification: 'DOCUMENTED REFERENCE',
    source: 'Mars 2000 IAU Ellipsoid',
    implication: 'Used directly in Vincenty geodesic traverse distance calculations above.',
  },
  {
    factor: 'EVA nominal slope threshold',
    value: '≤ 15° nominal · > 25° high-risk assumption',
    classification: 'ILLUSTRATIVE MODEL',
    source: 'Engineering planning placeholder (not mission-validated)',
    implication: 'Actual traversability depends on regolith cohesion, rock abundance, and vehicle/suit specs.',
  },
] as const

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`
  return `${meters.toFixed(0)} m`
}

export function MissionPlanner({
  onBack,
  waypoints,
  onChangeWaypoints,
  onViewRouteOnGlobe,
  backendHealth,
}: {
  onBack: () => void
  waypoints: RouteWaypoint[]
  onChangeWaypoints: (waypoints: RouteWaypoint[]) => void
  onViewRouteOnGlobe: (datasets: DatasetsResponse | null) => void
  backendHealth: BackendHealth | null
}) {
  const [latInput, setLatInput] = useState('18.45')
  const [lonInput, setLonInput] = useState('77.45')
  const [labelInput, setLabelInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)

  const [coverage, setCoverage] = useState<DatasetsResponse | null>(null)
  const [coverageBusy, setCoverageBusy] = useState(false)
  const [coverageError, setCoverageError] = useState<string | null>(null)

  const [evaSpeedKmh, setEvaSpeedKmh] = useState('1.8')
  const [evaShiftHours, setEvaShiftHours] = useState('6.0')
  const [powerMarginPct, setPowerMarginPct] = useState('25')

  const summary = useMemo(() => summarizeMarsRoute(waypoints), [waypoints])

  const evaSimulation = useMemo(() => {
    const speed = Math.max(0.1, Math.min(20, Number(evaSpeedKmh) || 1.8))
    const shift = Math.max(0.5, Math.min(16, Number(evaShiftHours) || 6.0))
    const reserve = Math.max(0, Math.min(80, Number(powerMarginPct) || 25))
    const distanceKm = summary.totalDistanceMeters / 1000
    const rawHours = distanceKm / speed
    const effectiveHours = rawHours * (1 + reserve / 100)
    const solsRequired = distanceKm > 0 ? Math.max(1, Math.ceil(effectiveHours / shift)) : 0
    return { speed, shift, reserve, distanceKm, rawHours, effectiveHours, solsRequired }
  }, [summary.totalDistanceMeters, evaSpeedKmh, evaShiftHours, powerMarginPct])

  function addManualWaypoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setInputError(null)
    const latDeg = Number(latInput)
    const lonDeg = Number(lonInput)
    if (!Number.isFinite(latDeg) || latDeg < -90 || latDeg > 90) {
      setInputError('Latitude must be between -90° and +90°.')
      return
    }
    if (!Number.isFinite(lonDeg) || lonDeg < -180 || lonDeg > 180) {
      setInputError('East longitude must be between -180° and +180°.')
      return
    }
    const next: RouteWaypoint = {
      id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: labelInput.trim() || `WP-${String(waypoints.length + 1).padStart(2, '0')}`,
      latDeg,
      lonDeg,
    }
    onChangeWaypoints([...waypoints, next])
    setLabelInput('')
  }

  function loadPreset(preset: TraversePreset) {
    setCoverage(null)
    setCoverageError(null)
    onChangeWaypoints(
      preset.waypoints.map((wp, idx) => ({
        id: `${preset.id}-${idx}`,
        label: wp.label,
        latDeg: wp.latDeg,
        lonDeg: wp.lonDeg,
      })),
    )
  }

  async function checkStacCoverage() {
    if (!summary.bbox) return
    if (summary.crossesAntimeridian) {
      setCoverageError('Antimeridian-crossing routes (±180° longitude) cannot be queried as a single STAC bounding box.')
      return
    }
    setCoverageBusy(true)
    setCoverageError(null)
    try {
      const bboxStr = summary.bbox.map((v) => v.toFixed(4)).join(',')
      const result = await discoverDatasets(bboxStr, 'all', 15)
      setCoverage(result)
    } catch (error) {
      setCoverageError(error instanceof Error ? error.message : 'STAC coverage check failed.')
    } finally {
      setCoverageBusy(false)
    }
  }

  const hiriseCount = coverage?.items.filter((i) => i.collection === 'mro_hirise_socet_dtms').length ?? 0
  const ctxCount = coverage?.items.filter((i) => i.collection === 'mro_ctx_controlled_usgs_dtms').length ?? 0
  const dataConfidenceLabel = !coverage
    ? 'Unchecked'
    : hiriseCount > 0
      ? 'High-res HiRISE metadata discovered'
      : ctxCount > 0
        ? 'Regional CTX metadata discovered only'
        : 'No HiRISE/CTX DTMs discovered in STAC'

  return (
    <div className="planner-page">
      <div className="planner-titlebar">
        <button type="button" className="back-link" onClick={onBack}>
          ← <span>Mission overview</span>
        </button>
        <span className="status-pill-warn">ELLIPSOID GEODESY · EXPERIMENTAL PLANNER</span>
      </div>

      <div className="planner-heading">
        <div>
          <span className="eyebrow warm">
            <span className="eyebrow-line" />
            MISSION ROUTE PLANNER &amp; SURFACE CONSTRAINTS
          </span>
          <h1>
            Plan planetary traverses<span className="title-period">.</span>
          </h1>
          <p>
            Computes Vincenty geodesic distances on the Mars 2000 ellipsoid, checks USGS STAC DTM coverage across your
            route corridor, and frames documented environmental constraints honestly.
          </p>
        </div>
        <div className="planner-top-actions">
          <button type="button" className="secondary-action" onClick={() => onViewRouteOnGlobe(coverage)}>
            Inspect on 3D Mars globe ↗
          </button>
          <button
            type="button"
            className="reset-route"
            disabled={waypoints.length === 0}
            onClick={() => {
              onChangeWaypoints([])
              setCoverage(null)
            }}
          >
            Clear route
          </button>
        </div>
      </div>

      {/* Presets & Metrics */}
      <div className="planner-grid">
        <section className="planner-card" aria-labelledby="route-builder-title">
          <div className="control-head">
            <span className="eyebrow" id="route-builder-title">
              WAYPOINTS · MARS 2000 PLANETOCENTRIC
            </span>
            <span className="live-pill">{waypoints.length} WAYPOINTS</span>
          </div>

          <div className="preset-strip" role="group" aria-label="Example Mars traverses">
            {TRAVERSE_PRESETS.map((preset) => (
              <button key={preset.id} type="button" className="preset-chip" onClick={() => loadPreset(preset)}>
                <strong>{preset.name}</strong>
                <small>{preset.region}</small>
              </button>
            ))}
          </div>

          <form className="waypoint-form" onSubmit={addManualWaypoint}>
            <label>
              Label
              <input
                type="text"
                maxLength={40}
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Site name"
              />
            </label>
            <label>
              Lat (°N)
              <input
                type="number"
                step="any"
                min="-90"
                max="90"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                required
              />
            </label>
            <label>
              Lon (°E)
              <input
                type="number"
                step="any"
                min="-180"
                max="180"
                value={lonInput}
                onChange={(e) => setLonInput(e.target.value)}
                required
              />
            </label>
            <button type="submit">Add waypoint</button>
          </form>
          {inputError && (
            <p className="assistant-error" role="alert">
              {inputError}
            </p>
          )}

          {waypoints.length === 0 ? (
            <p className="empty-planner">
              No waypoints placed yet. Select an example traverse above, enter coordinates, or click coordinates on the
              3D Mars Map.
            </p>
          ) : (
            <div className="planner-waypoint-list">
              {waypoints.map((wp, idx) => (
                <div className="planner-waypoint-row" key={wp.id}>
                  <span className="wp-idx">{String(idx + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{wp.label}</strong>
                    <small>
                      {wp.latDeg.toFixed(4)}° N, {wp.lonDeg.toFixed(4)}° E
                    </small>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${wp.label}`}
                    onClick={() => onChangeWaypoints(waypoints.filter((item) => item.id !== wp.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="planner-card" aria-labelledby="route-metrics-title">
          <div className="control-head">
            <span className="eyebrow" id="route-metrics-title">
              ELLIPSOID GEODESIC METRICS
            </span>
            <span className="live-pill">COMPUTED · VINCENTY</span>
          </div>

          <div className="route-kpi-grid">
            <div>
              <span>Total traverse</span>
              <strong>{formatDistance(summary.totalDistanceMeters)}</strong>
            </div>
            <div>
              <span>Direct geodesic</span>
              <strong>{formatDistance(summary.directDistanceMeters)}</strong>
            </div>
            <div>
              <span>Tortuosity ratio</span>
              <strong>{summary.tortuosityRatio !== null ? summary.tortuosityRatio.toFixed(3) : '—'}</strong>
            </div>
            <div>
              <span>STAC data confidence</span>
              <strong>{dataConfidenceLabel}</strong>
            </div>
          </div>

          {summary.legs.length > 0 && (
            <div className="legs-table-wrap">
              <table className="legs-table">
                <thead>
                  <tr>
                    <th>Leg</th>
                    <th>Distance</th>
                    <th>Initial Bearing</th>
                    <th>Method</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.legs.map((leg, i) => (
                    <tr key={`leg-${i}`}>
                      <td>
                        WP {i + 1} → {i + 2}
                      </td>
                      <td>{formatDistance(leg.distanceMeters)}</td>
                      <td>{leg.initialBearingDeg.toFixed(1)}°</td>
                      <td>{leg.method === 'vincenty_ellipsoid' ? 'Mars 2000 ellipsoid' : 'Spherical fallback'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="coverage-check-bar">
            <button
              type="button"
              className="primary-action"
              disabled={!summary.bbox || coverageBusy}
              onClick={checkStacCoverage}
            >
              {coverageBusy ? 'Querying USGS STAC…' : 'Check USGS STAC DTM coverage for corridor'}
            </button>
            {summary.bbox && (
              <small>
                Query corridor bbox: [{summary.bbox.map((v) => v.toFixed(2)).join(', ')}]
              </small>
            )}
          </div>

          {coverageError && (
            <p className="assistant-error" role="alert">
              {coverageError}
            </p>
          )}

          {coverage && (
            <div className="coverage-summary">
              <p>
                <strong>{coverage.items.length}</strong> catalogued DTM product{coverage.items.length === 1 ? '' : 's'}{' '}
                intersect this route corridor ({hiriseCount} HiRISE, {ctxCount} CTX).
              </p>
              <small>{coverage.coverage_note}</small>
            </div>
          )}

          <p className="planner-limitation-note">
            <strong>Honesty boundary:</strong> Geodesic distance and STAC footprint discovery do not measure surface
            slope, boulder density, or regolith bearing strength. Do not treat any planned corridor here as a validated
            safe rover or EVA route.
          </p>
        </section>
      </div>

      {/* Human Mission & Surface Constraints */}
      <section className="survival-section" aria-labelledby="survival-title">
        <div className="control-head">
          <div>
            <span className="eyebrow" id="survival-title">
              HUMAN MISSION &amp; SURFACE PLANNING CONSTRAINTS
            </span>
            <h2>Environmental baselines &amp; terrain dependency status</h2>
          </div>
          <span className="status-pill-warn">
            RASTER STATUS: {backendHealth?.raster?.status?.toUpperCase() ?? 'UNKNOWN'}
          </span>
        </div>
        <p className="survival-intro">
          Separates documented Mars planetary constants from illustrative mission-planning models. MARSIGHT does not
          simulate astronaut life-support telemetry or issue crew safety clearances.
        </p>

        <div className="survival-grid">
          {ENVIRONMENT_FACTORS.map((item) => (
            <article className="survival-card" key={item.factor}>
              <div className="survival-card-top">
                <strong>{item.factor}</strong>
                <span
                  className={
                    item.classification === 'DOCUMENTED REFERENCE' ? 'tag-doc' : 'tag-illustrative'
                  }
                >
                  {item.classification}
                </span>
              </div>
              <div className="survival-value">{item.value}</div>
              <p>{item.implication}</p>
              <small>Source: {item.source}</small>
            </article>
          ))}
        </div>

        {/* Mission Simulation / EVA Traverse Model */}
        <div className="eva-sim-box">
          <div className="control-head">
            <div>
              <span className="eyebrow">MISSION SIMULATION / EVA TRAVERSE MODEL</span>
              <h3>Illustrative traverse duration &amp; sol budget</h3>
            </div>
            <span className="tag-illustrative">ILLUSTRATIVE MODEL · NOT VALIDATED</span>
          </div>
          <p>
            Combines the exact Mars 2000 ellipsoid traverse distance ({evaSimulation.distanceKm.toFixed(2)} km) with
            explicit engineering assumptions below. Does not model terrain slope impedance, obstacle avoidance, or crew
            metabolic telemetry.
          </p>
          <div className="eva-inputs">
            <label>
              Nominal traverse speed (km/h)
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="20"
                value={evaSpeedKmh}
                onChange={(e) => setEvaSpeedKmh(e.target.value)}
              />
            </label>
            <label>
              EVA shift limit (hours / sol)
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="16"
                value={evaShiftHours}
                onChange={(e) => setEvaShiftHours(e.target.value)}
              />
            </label>
            <label>
              Contingency time / reserve margin (%)
              <input
                type="number"
                step="5"
                min="0"
                max="80"
                value={powerMarginPct}
                onChange={(e) => setPowerMarginPct(e.target.value)}
              />
            </label>
          </div>
          <div className="route-kpi-grid">
            <div>
              <span>Ideal traverse time</span>
              <strong>{evaSimulation.distanceKm > 0 ? `${evaSimulation.rawHours.toFixed(2)} h` : 'Add ≥2 waypoints'}</strong>
            </div>
            <div>
              <span>With {evaSimulation.reserve}% contingency</span>
              <strong>{evaSimulation.distanceKm > 0 ? `${evaSimulation.effectiveHours.toFixed(2)} h` : '—'}</strong>
            </div>
            <div>
              <span>Estimated EVA sols ({evaSimulation.shift} h/sol)</span>
              <strong>{evaSimulation.distanceKm > 0 ? `${evaSimulation.solsRequired} sol${evaSimulation.solsRequired === 1 ? '' : 's'}` : '—'}</strong>
            </div>
            <div>
              <span>Terrain impedance factor</span>
              <strong>Unavailable (no corridor DTM loaded)</strong>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
