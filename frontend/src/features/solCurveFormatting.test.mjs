import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildSolCurveSvgGeometry,
  formatExtremumCount,
  formatRefinementStatusDisplay,
  formatRefinementTruncationDisclosure,
  formatSolCurveBasisLabel,
  formatSolCurveBoundaryDisclosure,
  formatSolCurveBriefingLines,
  formatSolCurveModeLabel,
  ILLUMINATION_REGIME_LABELS,
  REFINEMENT_STATUS_LABELS,
} from './solCurveFormatting.ts'

const SAMPLE_CURVE = {
  algorithm: 'NASA GISS Mars24 (Allison & McEwen 2000; 2015-06-30 revision)',
  evidence_basis: 'derived_deterministic_calculation',
  mode: 'local_sol',
  reference_timestamp_utc: '2024-06-15T12:30:00Z',
  start_utc: '2024-06-15T00:00:00Z',
  end_utc: '2024-06-16T00:39:35.244Z',
  local_sol_start_number: 53480,
  longitude_input_east_deg: 77.4509,
  longitude_input_west_deg: 282.5491,
  latitude_input_deg: 18.4446,
  sample_count: 3,
  sol_duration_earth_seconds: 88775.24414688,
  x_axis_convention: 'LMST progress',
  periodicity_note: 'Closed single-sol interval; not strictly periodic.',
  reference_snapshot: {},
  illumination: {
    illumination_regime: 'mixed_diurnal_sampled',
    classification_basis: 'fixed_288_substep_grid_unobstructed_ellipsoid',
    estimated_sun_above_ellipsoid_mars_hours: 12.42,
    duration_basis: 'fixed_grid_estimate_unobstructed_ellipsoid',
    base_grid_substeps: 288,
    base_grid_point_count: 289,
    base_grid_step_mars_minutes: 5.0,
    base_grid_crossing_count: 2,
    grazing_horizon_risk: true,
    grazing_horizon_threshold_deg: 0.5,
    grazing_extremum_count: 6,
    grazing_refined_extremum_count: 4,
    grazing_unrefined_extremum_count: 2,
    grazing_refinement_truncated: true,
    grazing_refined_interval_count: 8,
    grazing_additional_evaluations: 120,
    grazing_refinement_status: 'partially_refined_no_crossing_found',
    grazing_boundary_candidate_indices: [0],
    refinement_subintervals_per_interval: 16,
    refinement_interior_points_per_interval: 15,
    refinement_step_mars_seconds: 18.75,
    refinement_step_earth_seconds: 19.265460969,
    sampling_limitation_note: 'Finite 288-substep base-grid sampling cannot guarantee detection of arbitrarily short crossings.',
  },
  samples: [
    {
      sample_index: 0,
      timestamp_utc: '2024-06-15T00:00:00Z',
      sol_progress_hours: 0,
      is_sol_end_boundary: false,
      local_sol_number: 53480,
      sol_number: 53480,
      msd: 53480,
      ls_deg: 180,
      lmst_hours: 0,
      lmst_hms: '00:00:00',
      ltst_hours: 0.1,
      ltst_hms: '00:06:00',
      solar_elevation_deg: -60,
      solar_zenith_deg: 150,
      solar_azimuth_deg: 180,
    },
    {
      sample_index: 1,
      timestamp_utc: '2024-06-15T12:19:47.622Z',
      sol_progress_hours: 12,
      is_sol_end_boundary: false,
      local_sol_number: 53480,
      sol_number: 53480,
      msd: 53480.5,
      ls_deg: 180.2,
      lmst_hours: 12,
      lmst_hms: '12:00:00',
      ltst_hours: 12.1,
      ltst_hms: '12:06:00',
      solar_elevation_deg: 71.5,
      solar_zenith_deg: 18.5,
      solar_azimuth_deg: 180,
    },
    {
      sample_index: 2,
      timestamp_utc: '2024-06-16T00:39:35.244Z',
      sol_progress_hours: 24,
      is_sol_end_boundary: true,
      local_sol_number: 53481,
      sol_number: 53481,
      msd: 53481,
      ls_deg: 180.5,
      lmst_hours: 0,
      lmst_hms: '00:00:00',
      ltst_hours: 0.1,
      ltst_hms: '00:06:00',
      solar_elevation_deg: -60.2,
      solar_zenith_deg: 150.2,
      solar_azimuth_deg: 180,
    },
  ],
}

test('illumination terminology never asserts continuous uninterrupted illumination', () => {
  for (const label of Object.values(ILLUMINATION_REGIME_LABELS)) {
    assert.doesNotMatch(label, /continuous|uninterrupted|guaranteed/i)
  }
  assert.match(REFINEMENT_STATUS_LABELS.partially_refined_no_crossing_found, /truncated/i)
  assert.match(REFINEMENT_STATUS_LABELS.partially_refined_additional_crossing_found, /truncated/i)
})

test('truncation, boundary disclosure, SVG geometry, and briefing lines stay consistent', () => {
  const trunc = formatRefinementTruncationDisclosure(SAMPLE_CURVE.illumination)
  assert.equal(
    trunc,
    'Diagnostic refinement truncated by 4-extrema cap: 4/6 extrema refined (2 unrefined) — not complete.',
  )

  const boundary = formatSolCurveBoundaryDisclosure(SAMPLE_CURVE.illumination)
  assert.ok(boundary)
  assert.match(boundary, /0\.0 h \(start\)/)
  assert.match(boundary, /does not prove a local extremum/i)

  const geom = buildSolCurveSvgGeometry(SAMPLE_CURVE.samples)
  assert.ok(geom)
  assert.equal(geom.coords.length, 3)
  assert.equal(geom.ticksX.length, 5)
  assert.ok(Number.isFinite(geom.zeroY))
  assert.ok(geom.polylinePoints.split(' ').length === 3)
  assert.equal(buildSolCurveSvgGeometry(SAMPLE_CURVE.samples.slice(0, 1)), null)

  const lines = formatSolCurveBriefingLines(SAMPLE_CURVE, true)
  const joined = lines.join('\n')
  assert.match(joined, /STALE/)
  assert.match(joined, /12\.42 Mars h/)
  assert.match(joined, /fixed_288_substep_grid_unobstructed_ellipsoid/)
  assert.match(joined, /fixed_grid_estimate_unobstructed_ellipsoid/)
  assert.match(joined, /REFINEMENT TRUNCATED/)
  assert.match(joined, /Boundary Note/)
  assert.match(joined, /18\.75 Mars s/)
})

test('V2 human-readable Mars24 mode & basis formatters replace raw snake_case in UI', () => {
  assert.equal(formatSolCurveModeLabel('local_sol'), 'Local sol (LMST 00:00–24:00)')
  assert.equal(formatSolCurveModeLabel('from_timestamp'), '24 Mars h from timestamp')
  assert.equal(
    formatSolCurveBasisLabel('fixed_288_substep_grid_unobstructed_ellipsoid'),
    'Fixed 288-substep grid (unobstructed ellipsoid)',
  )
  assert.equal(
    formatSolCurveBasisLabel('fixed_grid_estimate_unobstructed_ellipsoid'),
    'Fixed-grid estimate (unobstructed ellipsoid)',
  )

  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
  const themeInit = readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8')
  const globeCss = readFileSync(new URL('./mars-globe.css', import.meta.url), 'utf8')
  const intelCss = readFileSync(new URL('./mars-intelligence-workspace.css', import.meta.url), 'utf8')
  const catalogueCss = readFileSync(new URL('./resource-catalogue.css', import.meta.url), 'utf8')

  // Light Mode warm sandstone/parchment elevation + header smudge fix
  assert.match(indexCss, /--bg:\s*#e9e2d5/)
  assert.match(indexCss, /--topbar-bg:\s*rgba\(233,\s*226,\s*213,\s*0\.94\)/)
  assert.match(themeInit, /#e9e2d5/)
  // Inspector Card A/B masonry flow + Intelligence TIMESTAMP nowrap + Catalogue semantic badges
  assert.match(globeCss, /\.sti-grid\s*\{[\s\S]*?column-count:\s*2/)
  assert.match(globeCss, /\.sti-section-wide\s*\{[\s\S]*?column-span:\s*all/)
  assert.match(intelCss, /\.mission-matrix-table th\s*\{[\s\S]*?white-space:\s*nowrap/)
  assert.match(catalogueCss, /\.dataset-kind-pill\.is-dtm/)
  assert.match(catalogueCss, /\.dataset-kind-pill\.is-optical/)
  assert.match(catalogueCss, /\.dataset-kind-pill\.is-unknown/)
})

test('Defect A, Defect B, and chart placement wiring match finalized P3-P0.4 scope', () => {
  const appTsx = readFileSync(new URL('../app/App.tsx', import.meta.url), 'utf8')
  const wsSection = appTsx.slice(appTsx.indexOf('<MarsIntelligenceWorkspace'), appTsx.indexOf('<ResourceCatalogue'))
  assert.match(wsSection, /selectedScienceTarget=\{selectedScienceTarget\}/)
  assert.match(wsSection, /solCurve=\{solCurve\}/)
  assert.doesNotMatch(appTsx.slice(appTsx.indexOf("view === 'overview'")), /<SolElevationChart/)

  const catTsx = readFileSync(new URL('./ResourceCatalogue.tsx', import.meta.url), 'utf8')
  assert.match(catTsx, /wrap_antimeridian=false/)
  assert.match(catTsx, /wrap_antimeridian=true/)

  const plannerTsx = readFileSync(new URL('./MissionPlanner.tsx', import.meta.url), 'utf8')
  assert.match(plannerTsx, /<SolElevationChart/)
  assert.match(plannerTsx, /resolveEnvironmentalProvenance/)

  const inspectorTsx = readFileSync(new URL('./ScienceTargetInspector.tsx', import.meta.url), 'utf8')
  assert.match(inspectorTsx, /<SolElevationChart/)
  assert.match(inspectorTsx, /stale=\{/)

  // P2-3: MissionPlanner passes stale state and region IDs into unified context
  assert.match(plannerTsx, /stale=\{solCurveStale\}/)
  assert.match(plannerTsx, /solCurveRegionId:/)
  assert.match(plannerTsx, /ephemRegionId:/)
  assert.match(plannerTsx, /solCurveStale,/)
  assert.match(plannerTsx, /EVIDENCE_CATEGORY_LABELS\[prov\.canonicalEvidenceCategory\]/)
  assert.match(plannerTsx, /unavailable_not_computed/)

  // P2-4: Keyboard accessibility on chart dots (no fake role="button")
  const chartTsx = readFileSync(new URL('./SolElevationChart.tsx', import.meta.url), 'utf8')
  assert.match(chartTsx, /tabIndex=\{0\}/)
  assert.match(chartTsx, /onBlur=/)
  assert.match(chartTsx, /aria-label=\{label\}/)
  assert.doesNotMatch(chartTsx, /role="button"/)
  assert.match(chartTsx, /Refreshing 1-sol curve/)

  // P3-1 / P3-3: Grammar, zero-interval truthfulness, Light Mode amber contrast
  assert.equal(formatExtremumCount(1), '1 extremum')
  assert.equal(formatExtremumCount(3), '3 extrema')
  assert.match(
    formatRefinementStatusDisplay({
      ...SAMPLE_CURVE.illumination,
      grazing_extremum_count: 1,
      grazing_refined_interval_count: 0,
      grazing_additional_evaluations: 0,
    }),
    /0 eligible flank intervals refined/,
  )
  const chartCss = readFileSync(new URL('./sol-elevation-chart.css', import.meta.url), 'utf8')
  assert.match(chartCss, /:root\[data-theme="light"\] \.sol-curve-badge\.is-warn/)
  assert.match(chartCss, /\.sol-curve-dot:focus-visible/)

  // P3-2: Workspace shows compact focused-target and sol-curve summaries without duplicate chart
  const wsTsx = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')
  assert.match(wsTsx, /Focused inspector target:/)
  assert.match(wsTsx, /1-sol curve \(/)
  assert.doesNotMatch(wsTsx, /<SolElevationChart/)
})
