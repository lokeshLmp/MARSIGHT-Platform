/**
 * Shared terminology, geometry, and briefing formatting helpers for the
 * deterministic NASA GISS Mars24 1-sol elevation curve.
 *
 * Ensures API responses, SolElevationChart badges, MissionPlanner,
 * ScienceTargetInspector, and Markdown/JSON briefings use identical language.
 */
import type {
  GrazingRefinementStatus,
  IlluminationRegime,
  MarsSolCurveIllumination,
  MarsSolCurveResult,
  MarsSolCurveSample,
} from './terrainApi'

export const ILLUMINATION_REGIME_LABELS: Record<IlluminationRegime, string> = {
  mixed_diurnal_sampled: 'Mixed diurnal (sampled 288-substep grid)',
  always_above_horizon_sampled: 'Above ellipsoid at all 289 base samples',
  always_at_or_below_horizon_sampled: 'At or below ellipsoid at all 289 base samples',
}

export const REFINEMENT_STATUS_LABELS: Record<GrazingRefinementStatus, string> = {
  not_triggered: 'Not triggered (no near-horizon extrema)',
  refined_no_crossing_found: 'Refined — no additional crossing found',
  refined_additional_crossing_found: 'Refined — additional crossing found (diagnostic only)',
  partially_refined_no_crossing_found: 'Partially refined — no additional crossing in refined subset (truncated)',
  partially_refined_additional_crossing_found:
    'Partially refined — additional crossing found in refined subset (truncated)',
}

export function formatExtremumCount(count: number): string {
  return count === 1 ? '1 extremum' : `${count} extrema`
}

export function formatSolCurveModeLabel(mode: 'local_sol' | 'from_timestamp' | string): string {
  if (mode === 'local_sol') return 'Local sol (LMST 00:00–24:00)'
  if (mode === 'from_timestamp') return '24 Mars h from timestamp'
  return mode.replace(/_/g, ' ')
}

export function formatSolCurveBasisLabel(basis: string): string {
  if (basis === 'fixed_288_substep_grid_unobstructed_ellipsoid') {
    return 'Fixed 288-substep grid (unobstructed ellipsoid)'
  }
  if (basis === 'fixed_grid_estimate_unobstructed_ellipsoid') {
    return 'Fixed-grid estimate (unobstructed ellipsoid)'
  }
  return basis.replace(/_/g, ' ')
}

export function formatRefinementStatusDisplay(illum: MarsSolCurveIllumination): string {
  if (illum.grazing_extremum_count > 0 && illum.grazing_refined_interval_count === 0) {
    return 'Candidate detected — 0 eligible flank intervals refined (0 extra evals)'
  }
  return REFINEMENT_STATUS_LABELS[illum.grazing_refinement_status]
}

export function formatRefinementTruncationDisclosure(illum: MarsSolCurveIllumination): string | null {
  if (!illum.grazing_refinement_truncated) return null
  return (
    `Diagnostic refinement truncated by 4-extrema cap: ` +
    `${illum.grazing_refined_extremum_count}/${illum.grazing_extremum_count} extrema refined ` +
    `(${illum.grazing_unrefined_extremum_count} unrefined) — not complete.`
  )
}

export function formatSolCurveBoundaryDisclosure(illum: MarsSolCurveIllumination): string | null {
  if (!illum.grazing_boundary_candidate_indices || illum.grazing_boundary_candidate_indices.length === 0) {
    return null
  }
  const labels = illum.grazing_boundary_candidate_indices.map((idx) => (idx === 0 ? '0.0 h (start)' : '24.0 h (end)'))
  return (
    `One-sided sol-boundary candidate(s) flagged at ${labels.join(' and ')}. ` +
    `Because exterior neighbors outside [start_utc, end_utc] are not evaluated, a boundary flag is conservative and does not prove a local extremum.`
  )
}

export interface SolCurveSvgGeometry {
  width: number
  height: number
  padLeft: number
  padRight: number
  padTop: number
  padBottom: number
  minElevDeg: number
  maxElevDeg: number
  zeroY: number
  polylinePoints: string
  coords: Array<{
    x: number
    y: number
    sample: MarsSolCurveSample
  }>
  ticksX: Array<{ x: number; label: string }>
  ticksY: Array<{ y: number; label: string }>
}

export function buildSolCurveSvgGeometry(samples: ReadonlyArray<MarsSolCurveSample>): SolCurveSvgGeometry | null {
  if (samples.length < 2) return null
  const width = 620
  const height = 196
  const padLeft = 48
  const padRight = 18
  const padTop = 18
  const padBottom = 34
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const elevs = samples.map((s) => s.solar_elevation_deg)
  const rawMin = Math.min(...elevs, 0)
  const rawMax = Math.max(...elevs, 0)
  const pad = Math.max(4, (rawMax - rawMin) * 0.1)
  const minElevDeg = Math.max(-95, Math.floor((rawMin - pad) / 5) * 5)
  const maxElevDeg = Math.min(95, Math.ceil((rawMax + pad) / 5) * 5)
  const spanY = maxElevDeg - minElevDeg || 1

  const toX = (progressHours: number) => padLeft + (Math.max(0, Math.min(24, progressHours)) / 24) * plotW
  const toY = (elevDeg: number) => padTop + (1 - (elevDeg - minElevDeg) / spanY) * plotH

  const coords = samples.map((sample) => ({
    x: toX(sample.sol_progress_hours),
    y: toY(sample.solar_elevation_deg),
    sample,
  }))

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
  const ticksX = [0, 6, 12, 18, 24].map((h) => ({ x: toX(h), label: `${h}h` }))
  const midElev = (minElevDeg + maxElevDeg) / 2
  const ticksY = [
    { y: toY(maxElevDeg), label: `${maxElevDeg.toFixed(0)}°` },
    { y: toY(0), label: '0°' },
    { y: toY(minElevDeg), label: `${minElevDeg.toFixed(0)}°` },
  ]
  if (Math.abs(midElev) > spanY * 0.18 && maxElevDeg - 0 > spanY * 0.15 && 0 - minElevDeg > spanY * 0.15) {
    ticksY.splice(1, 0, { y: toY(midElev), label: `${midElev.toFixed(0)}°` })
  }

  return {
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    minElevDeg,
    maxElevDeg,
    zeroY: toY(0),
    polylinePoints,
    coords,
    ticksX,
    ticksY,
  }
}

export function formatSolCurveBriefingLines(curve: MarsSolCurveResult, stale = false): string[] {
  const illum = curve.illumination
  const lines: string[] = [
    ...(stale ? ['- **SOL CURVE STATUS WARNING: STALE** — active region or target changed after calculation.'] : []),
    `- Sol Elevation Curve Window (${curve.mode}): closed [${curve.start_utc}, ${curve.end_utc}] · local sol ${curve.local_sol_start_number} · ${curve.sample_count} display samples (LMST x-axis 0.0–24.0 h; LTST reported separately)`,
    `- Sampled Illumination Regime: **${ILLUMINATION_REGIME_LABELS[illum.illumination_regime]}** (\`${illum.illumination_regime}\`, basis: \`${illum.classification_basis}\`)`,
    `- Estimated Sun Above Ellipsoid: **${illum.estimated_sun_above_ellipsoid_mars_hours.toFixed(2)} Mars h** (basis: \`${illum.duration_basis}\`, ${illum.base_grid_substeps} substeps / ${illum.base_grid_point_count} base points @ ${illum.base_grid_step_mars_minutes} Mars min; independent of display samples & diagnostic refinement)`,
    `- Base-Grid Zero Crossings: ${illum.base_grid_crossing_count} · Grazing Horizon Risk (≤${illum.grazing_horizon_threshold_deg}° heuristic): ${illum.grazing_horizon_risk ? 'YES' : 'NO'} (${formatExtremumCount(illum.grazing_extremum_count)})`,
    `- Option A Diagnostic Refinement: ${formatRefinementStatusDisplay(illum)} (\`${illum.grazing_refinement_status}\`, ${illum.grazing_refined_interval_count} unique flank interval(s), ${illum.grazing_additional_evaluations} extra Mars24 eval(s) @ ${illum.refinement_step_mars_seconds} Mars s spacing)`,
  ]
  const trunc = formatRefinementTruncationDisclosure(illum)
  if (trunc) lines.push(`- **REFINEMENT TRUNCATED:** ${trunc}`)
  const boundary = formatSolCurveBoundaryDisclosure(illum)
  if (boundary) lines.push(`- **Boundary Note:** ${boundary}`)
  lines.push(`- Periodicity Note: ${curve.periodicity_note}`)
  lines.push(`- Sampling Limitation: ${illum.sampling_limitation_note}`)
  return lines
}
