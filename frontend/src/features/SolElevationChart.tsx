import { useMemo, useState } from 'react'
import type { MarsSolCurveResult, SolCurveMode } from './terrainApi'
import {
  buildSolCurveSvgGeometry,
  formatExtremumCount,
  formatRefinementStatusDisplay,
  formatRefinementTruncationDisclosure,
  formatSolCurveBasisLabel,
  formatSolCurveBoundaryDisclosure,
  formatSolCurveModeLabel,
  ILLUMINATION_REGIME_LABELS,
} from './solCurveFormatting'
import './sol-elevation-chart.css'

export interface SolElevationChartProps {
  curve: MarsSolCurveResult | null
  loading?: boolean
  error?: string | null
  stale?: boolean
  mode?: SolCurveMode
  onModeChange?: (mode: SolCurveMode) => void
  onCompute?: (mode: SolCurveMode) => void
  title?: string
  compact?: boolean
}

export function SolElevationChart({
  curve,
  loading = false,
  error = null,
  stale = false,
  mode = 'local_sol',
  onModeChange,
  onCompute,
  title = '1-Sol Solar Elevation Curve (Mars24)',
  compact = false,
}: SolElevationChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const geom = useMemo(() => (curve ? buildSolCurveSvgGeometry(curve.samples) : null), [curve])
  const hovered = geom && hoveredIdx != null && geom.coords[hoveredIdx] ? geom.coords[hoveredIdx] : null

  const truncMsg = curve ? formatRefinementTruncationDisclosure(curve.illumination) : null
  const boundaryMsg = curve ? formatSolCurveBoundaryDisclosure(curve.illumination) : null
  const regimeTone =
    curve?.illumination.illumination_regime === 'always_above_horizon_sampled'
      ? 'above'
      : curve?.illumination.illumination_regime === 'always_at_or_below_horizon_sampled'
        ? 'below'
        : 'mixed'

  return (
    <div className={`sol-curve-box ${compact ? 'is-compact' : ''}`} role="region" aria-label={title}>
      <div className="sol-curve-head">
        <div>
          <span className="sol-curve-eyebrow">NASA GISS MARS24 · UNOBSTRUCTED ELLIPSOID</span>
          <h4>{title}</h4>
        </div>
        <div className="sol-curve-controls">
          {onModeChange && (
            <select
              className="sol-curve-select"
              aria-label="Sol curve window mode"
              value={mode}
              onChange={(e) => onModeChange(e.target.value as SolCurveMode)}
            >
              <option value="local_sol">Local sol (LMST 00:00–24:00)</option>
              <option value="from_timestamp">From reference UTC (+1 sol)</option>
            </select>
          )}
          {onCompute && (
            <button
              type="button"
              className="secondary-action sol-curve-btn"
              disabled={loading}
              onClick={() => onCompute(mode)}
            >
              {loading ? 'Computing curve…' : curve ? 'Refresh 1-sol curve' : 'Compute 1-sol curve'}
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="sol-curve-callout is-error" role="alert">
          {error}
        </p>
      )}
      {stale && curve && (
        <p className="sol-curve-callout is-warn" role="status">
          Stale curve: active region, target, timestamp, or mode changed since this calculation ran.
        </p>
      )}
      {loading && curve && !stale && (
        <p className="sol-curve-callout is-info" role="status">
          Refreshing 1-sol curve…
        </p>
      )}
      {!curve && !loading && !error && (
        <p className="sol-curve-empty">
          No 1-sol elevation curve computed yet. Curves reuse deterministic NASA GISS Mars24 calculations (not live
          weather or terrain-shadow modeling).
        </p>
      )}

      {curve && geom && (
        <>
          <div className="sol-curve-badges">
            <span className={`sol-curve-badge regime-${regimeTone}`}>
              {ILLUMINATION_REGIME_LABELS[curve.illumination.illumination_regime]}
            </span>
            <span className="sol-curve-badge is-neutral">
              Sun above ellipsoid: <strong>{curve.illumination.estimated_sun_above_ellipsoid_mars_hours.toFixed(2)} Mars h</strong>
            </span>
            <span className={`sol-curve-badge ${curve.illumination.grazing_horizon_risk ? 'is-warn' : 'is-neutral'}`}>
              {curve.illumination.grazing_horizon_risk
                ? `Grazing risk: ${formatExtremumCount(curve.illumination.grazing_extremum_count)}`
                : 'Grazing risk: none detected (≤0.5° heuristic)'}
            </span>
          </div>

          {truncMsg && (
            <p className="sol-curve-callout is-warn" role="note">
              <strong>Refinement truncated:</strong> {truncMsg}
            </p>
          )}
          {boundaryMsg && (
            <p className="sol-curve-callout is-info" role="note">
              {boundaryMsg}
            </p>
          )}

          <div className="sol-curve-svg-wrap">
            <svg
              viewBox={`0 0 ${geom.width} ${geom.height}`}
              className="sol-curve-svg"
              role="img"
              aria-label={`Solar elevation angle versus LMST progress over one Martian sol (${curve.mode})`}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              {/* Horizontal elevation gridlines */}
              {geom.ticksY.map((t) => (
                <g key={t.label}>
                  <line
                    x1={geom.padLeft}
                    y1={t.y}
                    x2={geom.width - geom.padRight}
                    y2={t.y}
                    className={t.label === '0°' ? 'sol-curve-horizon' : 'sol-curve-gridline'}
                  />
                  <text x={geom.padLeft - 6} y={t.y + 3.5} textAnchor="end" className="sol-curve-axis-label">
                    {t.label}
                  </text>
                </g>
              ))}

              {/* Vertical LMST gridlines */}
              {geom.ticksX.map((t) => (
                <g key={t.label}>
                  <line
                    x1={t.x}
                    y1={geom.padTop}
                    x2={t.x}
                    y2={geom.height - geom.padBottom}
                    className="sol-curve-gridline"
                  />
                  <text x={t.x} y={geom.height - geom.padBottom + 14} textAnchor="middle" className="sol-curve-axis-label">
                    {t.label}
                  </text>
                </g>
              ))}

              <text
                x={(geom.padLeft + geom.width - geom.padRight) / 2}
                y={geom.height - 5}
                textAnchor="middle"
                className="sol-curve-axis-title"
              >
                LMST sol progress (0.0–24.0 Mars h · LTST differs by EOT)
              </text>

              {/* Elevation polyline */}
              <polyline points={geom.polylinePoints} fill="none" className="sol-curve-line" />

              {/* Accessible hover & keyboard-focus markers */}
              {geom.coords.map((pt, idx) => {
                const label = `+${pt.sample.sol_progress_hours.toFixed(2)}h LMST (${pt.sample.lmst_hms}), LTST ${pt.sample.ltst_hms}, elevation ${pt.sample.solar_elevation_deg.toFixed(2)}°, azimuth ${pt.sample.solar_azimuth_deg.toFixed(1)}°, ${pt.sample.timestamp_utc}${pt.sample.is_sol_end_boundary ? ', 24:00 end boundary' : ''}`
                return (
                  <circle
                    key={pt.sample.sample_index}
                    cx={pt.x}
                    cy={pt.y}
                    r={hoveredIdx === idx ? 4.4 : 2.8}
                    tabIndex={0}
                    aria-label={label}
                    className={
                      hoveredIdx === idx
                        ? 'sol-curve-dot is-active'
                        : pt.sample.solar_elevation_deg > 0
                          ? 'sol-curve-dot is-day'
                          : 'sol-curve-dot is-night'
                    }
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onBlur={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
                  >
                    <title>{label}</title>
                  </circle>
                )
              })}
            </svg>
          </div>
          <p className="sol-curve-scroll-hint" role="note">
            Swipe chart horizontally to inspect all 24 Mars hours (0h–24h LMST) →
          </p>

          <div className="sol-curve-readout">
            {hovered ? (
              <>
                <strong>+{hovered.sample.sol_progress_hours.toFixed(2)} Mars h</strong> · LMST {hovered.sample.lmst_hms} ·
                LTST {hovered.sample.ltst_hms} · Elev {hovered.sample.solar_elevation_deg.toFixed(2)}° · Az{' '}
                {hovered.sample.solar_azimuth_deg.toFixed(1)}° · <code>{hovered.sample.timestamp_utc}</code>
                {hovered.sample.is_sol_end_boundary ? ' (24:00 end boundary)' : ''}
              </>
            ) : (
              <>
                Window ({formatSolCurveModeLabel(curve.mode)}): <code>{curve.start_utc}</code> →{' '}
                <code>{curve.end_utc}</code> · Local sol {curve.local_sol_start_number} · {curve.sample_count} display
                pts · Base grid: {curve.illumination.base_grid_substeps} substeps (
                {curve.illumination.base_grid_point_count} pts @ {curve.illumination.base_grid_step_mars_minutes} Mars
                min) · Crossings: {curve.illumination.base_grid_crossing_count}
              </>
            )}
          </div>

          <div className="sol-curve-meta">
            <span>
              <strong>Refinement:</strong> {formatRefinementStatusDisplay(curve.illumination)} (
              {curve.illumination.grazing_refined_interval_count} flank interval(s),{' '}
              {curve.illumination.grazing_additional_evaluations} extra Mars24 eval(s) @{' '}
              {curve.illumination.refinement_step_mars_seconds} Mars s spacing)
            </span>
            {curve.illumination.grazing_refinement_note && (
              <span>{curve.illumination.grazing_refinement_note}</span>
            )}
            <span>
              <strong>Method:</strong> {formatSolCurveBasisLabel(curve.illumination.classification_basis)} ·{' '}
              {formatSolCurveBasisLabel(curve.illumination.duration_basis)}
            </span>
            <span className="sol-curve-note">
              {curve.illumination.sampling_limitation_note} Earth–Mars distance and one-way light time are unavailable
              (not computed by Mars24). Not live Mars weather telemetry.
            </span>
          </div>
        </>
      )}
    </div>
  )
}
