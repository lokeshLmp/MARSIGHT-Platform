import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MARS_REGIONS } from '../shared/marsRegions.ts'
import { createPlanetocentricCoord, createPlanetodeticCoord } from '../shared/planetaryMath.ts'
import { DISTANCE_UNAVAILABLE_UNVERIFIED_MSG } from './scienceTargetIntelligence.ts'
import {
  buildMissionBriefingJson,
  buildUnifiedMissionContext,
  computeWaypointKey,
  EXPLICITLY_UNAVAILABLE_CAPABILITIES,
  formatMissionBriefingJson,
  formatMissionBriefingMarkdown,
  MISSION_BRIEFING_SCHEMA_VERSION,
  SIM3292_SAFETY_DISCLAIMER,
} from './missionBriefing.ts'

const JEZERO_ROUTE_B_WP = [
  { label: 'Three Forks Delta', latDeg: 18.498, lonDeg: 77.402, targetId: 'jez-three-forks' },
  { label: 'Bright Angel Margin', latDeg: 18.514, lonDeg: 77.362, targetId: 'jez-neretva-bright-angel' },
  { label: 'Western Rim Candidate', latDeg: 18.545, lonDeg: 77.315, targetId: 'jez-rim-carbonate' },
]

const SAMPLE_ROUTE_EVAL = {
  route_name: 'Jezero Crater Active Marswalk',
  overall_classification: 'Elevated terrain concern',
  dtm_used: {
    item_id: 'DTEEC_002387_1985_003798_1985_A01',
    collection: 'mro_hirise_socet_dtms',
    resolution_m: 2.039,
    overview_factor_used: 2,
  },
  total_distance_m: 5646.4,
  coverage_fraction: 0.98,
  legs: [
    {
      leg_index: 1,
      from_label: 'Three Forks Delta',
      to_label: 'Bright Angel Margin',
      distance_m: 2437.79,
      initial_bearing_deg: 295,
      requested_samples: 22,
      in_bounds_samples: 22,
      valid_samples: 22,
      nodata_samples: 0,
      out_of_coverage_samples: 0,
      coverage_fraction: 1.0,
      elevation_gain_m: 49,
      elevation_loss_m: 37,
      min_elevation_m: -2450,
      max_elevation_m: -2401,
      mean_slope_deg: 3.1,
      max_slope_deg: 9.4,
      steep_intervals_count: 0,
      roughness_rms_m: 8.1,
      classification: 'Evaluated with available terrain data',
      uncertainty_notes: [],
      samples: [],
      selected_dtm: {
        item_id: 'DTEEC_002387_1985_003798_1985_A01',
        collection: 'mro_hirise_socet_dtms',
        resolution_m: 2.039,
        overview_factor_used: 2,
        crs_declared: 'Mars (2015) Equirectangular',
        vertical_reference: 'MOLA Mars 2000',
        stac_item_url: 'https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/DTEEC_002387_1985_003798_1985_A01',
        selection_mode: 'auto_stac_ranked_hirise',
        footprint_intersection_fraction: 1.0,
        candidate_count_evaluated: 12,
      },
      coverage_segments: [
        { state: 'valid', start_distance_m: 0, end_distance_m: 2437.79, sample_count: 22, dtm_item_id: 'DTEEC_002387_1985_003798_1985_A01' },
      ],
      evidence_basis: 'derived_terrain_measurement',
    },
    {
      leg_index: 2,
      from_label: 'Bright Angel Margin',
      to_label: 'Western Rim Candidate',
      distance_m: 3208.61,
      initial_bearing_deg: 302,
      requested_samples: 28,
      in_bounds_samples: 28,
      valid_samples: 27,
      nodata_samples: 1,
      out_of_coverage_samples: 0,
      coverage_fraction: 0.9643,
      elevation_gain_m: 304,
      elevation_loss_m: 6,
      min_elevation_m: -2410,
      max_elevation_m: -2106,
      mean_slope_deg: 6.8,
      max_slope_deg: 21.5,
      steep_intervals_count: 2,
      roughness_rms_m: 32.7,
      classification: 'Elevated terrain concern',
      uncertainty_notes: [],
      samples: [],
      selected_dtm: {
        item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W',
        collection: 'mro_ctx_controlled_usgs_dtms',
        resolution_m: 20.163,
        overview_factor_used: 1,
        crs_declared: 'Mars (2015) Equirectangular',
        vertical_reference: 'MOLA Mars 2000',
        stac_item_url: 'https://stac.astrogeology.usgs.gov/api/collections/mro_ctx_controlled_usgs_dtms/items/P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W',
        selection_mode: 'auto_stac_ranked_ctx_fallback',
        footprint_intersection_fraction: 1.0,
        candidate_count_evaluated: 12,
      },
      coverage_segments: [
        { state: 'valid', start_distance_m: 0, end_distance_m: 3089.77, sample_count: 27, dtm_item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W' },
        { state: 'nodata', start_distance_m: 3208.61, end_distance_m: 3208.61, sample_count: 1, dtm_item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W' },
      ],
      evidence_basis: 'derived_terrain_measurement',
    },
  ],
  cost_breakdown: {
    measured_terrain: {
      total_distance_m: 5646.4,
      coverage_fraction: 0.98,
      requested_samples: 50,
      valid_samples: 49,
      nodata_samples: 1,
      out_of_coverage_samples: 0,
      elevation_gain_m: null,
      elevation_loss_m: null,
      mean_slope_deg: null,
      max_slope_deg: null,
    },
    derived_terrain: {
      roughness_rms_m: null,
      slope_impedance_multiplier: null,
      elevation_gain_penalty_km_equiv: null,
      terrain_effort_index: null,
    },
    user_preferences: { nominal_speed_kmh: 1.8, slope_concern_deg: 15, eva_shift_hours: 6, reserve_pct: 25, sample_interval_m: 120 },
    model_assumptions: [],
    uncertainty: { dtm_posting_m: 2.039, horizontal_control_baseline_m: 100, posting_smoothing_note: 'test', incomplete_coverage_warning: null },
    unavailable_evidence: ['Sub-pixel boulder abundance'],
  },
  estimated_eva: {
    flat_time_h: 3.14,
    terrain_adjusted_time_h: 3.14,
    with_contingency_h: 3.92,
    estimated_sols: 1,
    note: 'Cross-DTM route totals are non-comparable; flat geodesic + reserve only.',
  },
  processing_ms: 1200,
  processed_at: '2026-12-23T08:00:00Z',
  limitations: ['Policy thresholds are not accuracy guarantees.'],
  stac_candidate_stats: [
    { collection: 'mro_hirise_socet_dtms', matched: 2, returned: 2, truncated: false, query_limit: 10, note: 'Complete' },
    { collection: 'mro_ctx_controlled_usgs_dtms', matched: 36, returned: 10, truncated: true, query_limit: 10, note: 'Truncated' },
  ],
  dtm_cap_skipped_candidates: [],
  dataset_transitions: [
    {
      between_legs: [1, 2],
      from_item_id: 'DTEEC_002387_1985_003798_1985_A01',
      from_collection: 'mro_hirise_socet_dtms',
      from_resolution_m: 2.039,
      to_item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W',
      to_collection: 'mro_ctx_controlled_usgs_dtms',
      to_resolution_m: 20.163,
      note: 'No blending across DTMs.',
    },
  ],
  route_totals_comparable: false,
  non_comparable_reason: 'Legs rely on 2 independently controlled DTMs.',
  effort_status: 'non_comparable_cross_dtm',
  measured_terrain_effort_index: null,
  evidence_basis: 'derived_terrain_measurement',
  scientific_records: [
    {
      category: 'derived_terrain_measurement',
      source: 'https://stac.astrogeology.usgs.gov/',
      product_or_collection_id: 'mro_hirise_socet_dtms:DTEEC_002387_1985_003798_1985_A01',
      spatial_coverage: 'Leg 1',
      date_verified: false,
      processing_method: 'GDAL /vsicurl/',
      limitations: [],
      missing_data_state: 'none',
    },
  ],
}

const SAMPLE_GEOLOGY = {
  lon_deg: 77.58,
  lat_deg: 18.38,
  crs_queried: 'EPSG:104905',
  found: true,
  unit_code: 'HNt',
  unit_description: 'Hesperian and Noachian transition unit',
  spherical_area_km2: 123456.7,
  layer_name: 'SIM3292_Global_Geology',
  source_scale: '1:20,000,000',
  citation: 'Tanaka et al. (2014), Geologic Map of Mars, USGS Scientific Investigations Map 3292',
  source_url: 'https://pubs.usgs.gov/sim/3292/',
  evidence_basis: 'interpreted_geological_mapping',
  retrieved_at: '2026-12-23T08:01:00Z',
  cache_hit: false,
  limitations: ['1:20,000,000 global synthesis.'],
  provenance: {
    category: 'interpreted_geological_mapping',
    source: 'https://trek.nasa.gov/mars/trekarcgis/rest/services/SIM3292_Global_Geology/MapServer/identify',
    product_or_collection_id: 'SIM3292_Global_Geology',
    spatial_coverage: 'Global Mars',
    resolution: '1:20,000,000',
    date_value: '2014',
    date_verified: true,
    crs: 'EPSG:104905',
    vertical_reference: null,
    processing_method: 'ArcGIS identify',
    limitations: [],
    missing_data_state: 'none',
  },
}

const SAMPLE_EPHEM = {
  algorithm: 'NASA GISS Mars24 (Allison & McEwen 2000; 2015-06-30 revision)',
  evidence_basis: 'derived_deterministic_calculation',
  timestamp_utc: '2000-01-06T00:00:00Z',
  julian_date_ut: 2451549.5,
  julian_date_tt: 2451549.500743,
  tt_minus_utc_sec: 64.184,
  delta_t_j2000_days: 4.500743,
  mean_anomaly_deg: 21.7,
  fictitious_mean_sun_deg: 272.7,
  perturbers_pbs_deg: 0.01,
  equation_of_center_deg: 4.4,
  ls_deg: 277.188,
  season_label: 'Northern Winter / Southern Summer',
  msd: 44796.0,
  sol_number: 44795,
  eot_deg: -5.1,
  eot_hours: -0.34,
  mst_hours: 23.994,
  mst_hms: '23:59:39',
  lmst_hours: 5.154,
  lmst_hms: '05:09:16',
  ltst_hours: 4.809,
  ltst_hms: '04:48:31',
  solar_declination_deg: -25.228,
  subsolar_lat_deg: -25.228,
  subsolar_lon_west_deg: 174.8,
  subsolar_lon_east_deg: -174.8,
  longitude_input_east_deg: 77.402,
  longitude_input_west_deg: 282.598,
  latitude_input_deg: 18.498,
  solar_zenith_deg: 113.5,
  solar_elevation_deg: -23.5,
  solar_azimuth_deg: 118.2,
  earth_mars_distance_status: 'unavailable_not_computed',
  earth_mars_light_time_status: 'unavailable_not_computed',
  coordinate_convention: 'East-positive input [-180, 180]; Mars24 West-positive [0, 360).',
  timestamp_assumption: 'TAI-UTC=32 s; TT-UTC=64.184 s.',
  accuracy_note: 'Analytic Mars24 accuracy.',
  provenance: {
    category: 'derived_deterministic_calculation',
    source: 'https://www.giss.nasa.gov/tools/mars24/help/algorithm.html',
    product_or_collection_id: 'NASA-GISS-Mars24-AM2000-rev2015',
    spatial_coverage: 'Global Mars',
    date_value: '2000-01-06T00:00:00Z',
    date_verified: true,
    crs: 'Mars IAU 2000 Prime Meridian',
    processing_method: 'Analytic Mars24',
    limitations: [],
    missing_data_state: 'earth_mars_distance_and_light_time_not_computed',
  },
}

test('empty mission context reports unavailable sources honestly and preserves disclaimers', () => {
  const ctx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: [],
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    apiStatus: { phase: 'online', targetApiBase: 'https://example.test', claudeEnabled: false },
    generatedAt: '2026-12-23T08:00:00Z',
  })

  assert.equal(ctx.schema_version, MISSION_BRIEFING_SCHEMA_VERSION)
  assert.equal(ctx.route_evidence, null)
  assert.equal(ctx.geology_context, null)
  assert.equal(ctx.solar_ephemeris, null)
  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'route_evaluation')?.status, 'unavailable')
  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'geology_sim3292')?.status, 'unavailable')
  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'mars24_ephemeris')?.status, 'unavailable')
  assert.equal(ctx.unavailable_capabilities.length, EXPLICITLY_UNAVAILABLE_CAPABILITIES.length)

  const md = formatMissionBriefingMarkdown(ctx)
  assert.ok(md.includes(SIM3292_SAFETY_DISCLAIMER))
  assert.match(md, /Claude AI: DISABLED/)
  assert.match(md, /UNAVAILABLE: Earth–Mars distance/)
  assert.match(md, /UNAVAILABLE: Live Mars weather telemetry/)
})

test('unified mission context integrates Jezero Route B, SIM 3292, and Mars24 without inventing data', () => {
  const wpKey = computeWaypointKey(JEZERO_ROUTE_B_WP)
  const ctx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    routeEvaluation: SAMPLE_ROUTE_EVAL,
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    geologyResult: SAMPLE_GEOLOGY,
    geologyRegionId: 'jezero',
    geologyCoord: { latDeg: 18.38, lonDeg: 77.58 },
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    evaAssumptions: { speedKmh: 1.8, shiftHours: 6, reservePct: 25, slopeConcernDeg: 15, distanceKm: 5.65, effectiveHours: 3.92, solsRequired: 1 },
    apiStatus: { phase: 'online', targetApiBase: 'https://marsight-platform-api.onrender.com', claudeEnabled: false },
    generatedAt: '2026-12-23T08:05:00Z',
  })

  // Route B is partial (cross-DTM + NoData + truncated CTX); aggregates stay null
  assert.equal(ctx.route_evidence?.status, 'partial')
  assert.equal(ctx.route_evidence?.distinct_dtms.length, 2)
  assert.equal(ctx.route_evidence?.route_totals_comparable, false)
  assert.equal(ctx.route_evidence?.elevation_gain_m, null)
  assert.equal(ctx.route_evidence?.measured_terrain_effort_index, null)
  assert.equal(ctx.geology_context?.status, 'available')
  assert.equal(ctx.geology_context?.unit_code, 'HNt')
  assert.equal(ctx.solar_ephemeris?.status, 'available')
  assert.equal(ctx.solar_ephemeris?.earth_mars_distance_status, 'unavailable_not_computed')
  assert.equal(ctx.scientific_records.length, 3)

  // Deterministic Markdown output
  const md1 = formatMissionBriefingMarkdown(ctx, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  const md2 = formatMissionBriefingMarkdown(ctx, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  assert.equal(md1, md2)
  assert.match(md1, /Multiple DTMs \(2\)/)
  assert.match(md1, /Sampled valid: 27\/28 \(96\.4%\)/)
  assert.match(md1, /STAC footprint: 100\.0%/)
  assert.match(md1, /1 NoData · 0 OOB \(2 seg\.\)/)
  assert.match(md1, /TRUNCATED/)
  assert.match(md1, /HNt/)
  assert.ok(md1.includes(SIM3292_SAFETY_DISCLAIMER))
  assert.match(md1, /Ls\): 277\.188°/)
  assert.match(md1, /MST \(Prime Meridian\) 23:59:39/)
  assert.match(md1, /LMST \(Local Mean\) 05:09:16/)
  assert.match(md1, /LTST \(Local True\) 04:48:31/)
  assert.match(md1, /TAI-UTC=32 s/)

  // Backward-compatible JSON briefing schema
  const jsonObj = buildMissionBriefingJson(ctx, MARS_REGIONS.jezero.environmentProfile, JEZERO_ROUTE_B_WP)
  assert.equal(jsonObj.schemaVersion, MISSION_BRIEFING_SCHEMA_VERSION)
  assert.equal(jsonObj.region, 'jezero')
  assert.equal(jsonObj.waypoints.length, 3)
  assert.equal(jsonObj.routeEvaluation?.measured_terrain_effort_index, null)
  assert.equal(jsonObj.geologyResult?.unit_code, 'HNt')
  assert.equal(jsonObj.ephemResult?.ls_deg, 277.188)
  assert.ok(jsonObj.evidenceCompleteness.length >= 5)
  assert.ok(jsonObj.unavailableCapabilities.length >= 7)
  assert.ok(jsonObj.scientificRecords.length === 3)
  assert.equal(jsonObj.generatedAt, '2026-12-23T08:05:00Z')
  assert.equal(JSON.parse(formatMissionBriefingJson(ctx, MARS_REGIONS.jezero.environmentProfile, JEZERO_ROUTE_B_WP)).schemaVersion, MISSION_BRIEFING_SCHEMA_VERSION)
})

test('stale detection and failure isolation never erase valid evidence from other sources', () => {
  const originalKey = computeWaypointKey(JEZERO_ROUTE_B_WP)
  const editedWaypoints = JEZERO_ROUTE_B_WP.slice(0, 2)

  // Edited waypoints -> route evaluation is STALE; Mars24 stays AVAILABLE; geology ERROR is isolated
  const ctx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: editedWaypoints,
    routeEvaluation: SAMPLE_ROUTE_EVAL,
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: originalKey,
    geologyResult: null,
    geologyError: 'HTTP 504 timeout',
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    generatedAt: '2026-12-23T08:10:00Z',
  })

  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'route_evaluation')?.status, 'stale')
  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'geology_sim3292')?.status, 'error')
  assert.equal(ctx.evidence_completeness.find((e) => e.id === 'mars24_ephemeris')?.status, 'available')
  assert.match(formatMissionBriefingMarkdown(ctx), /STATUS WARNING: STALE/)

  // Region switch mismatch -> geology and ephemeris also become STALE
  const galeCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.gale,
    waypoints: [],
    routeEvaluation: null,
    geologyResult: SAMPLE_GEOLOGY,
    geologyRegionId: 'jezero',
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    generatedAt: '2026-12-23T08:11:00Z',
  })
  assert.equal(galeCtx.evidence_completeness.find((e) => e.id === 'geology_sim3292')?.status, 'stale')
  assert.equal(galeCtx.evidence_completeness.find((e) => e.id === 'mars24_ephemeris')?.status, 'stale')
})

test('briefing JSON and Markdown are byte-for-byte deterministic, preserve distinct timestamps, and do not mutate inputs', () => {
  const fixedTsA = '2026-12-23T08:15:00.000Z'
  const fixedTsB = '2026-12-23T09:30:00.000Z'

  const frozenRoute = Object.freeze(structuredClone(SAMPLE_ROUTE_EVAL))
  const frozenGeo = Object.freeze(structuredClone(SAMPLE_GEOLOGY))
  const frozenEphem = Object.freeze(structuredClone(SAMPLE_EPHEM))
  const frozenWaypoints = Object.freeze(JEZERO_ROUTE_B_WP.map((w) => Object.freeze({ ...w })))
  const wpKey = computeWaypointKey(frozenWaypoints)

  const beforeRoute = JSON.stringify(frozenRoute)
  const beforeGeo = JSON.stringify(frozenGeo)
  const beforeEphem = JSON.stringify(frozenEphem)

  const buildAt = (generatedAt) =>
    buildUnifiedMissionContext({
      region: MARS_REGIONS.jezero,
      waypoints: frozenWaypoints,
      routeEvaluation: frozenRoute,
      routeEvaluationRegionId: 'jezero',
      routeEvaluationWaypointKey: wpKey,
      geologyResult: frozenGeo,
      geologyRegionId: 'jezero',
      geologyCoord: { latDeg: 18.38, lonDeg: 77.58 },
      ephemResult: frozenEphem,
      ephemRegionId: 'jezero',
      evaAssumptions: { speedKmh: 1.8, shiftHours: 6, reservePct: 25, slopeConcernDeg: 15, distanceKm: 5.65, effectiveHours: 3.92, solsRequired: 1 },
      apiStatus: { phase: 'online', targetApiBase: 'https://marsight-platform-api.onrender.com', claudeEnabled: false },
      generatedAt,
    })

  const ctxA1 = buildAt(fixedTsA)
  const ctxA2 = buildAt(fixedTsA)
  const ctxB = buildAt(fixedTsB)

  // Byte-for-byte identical JSON and Markdown for identical inputs + fixed timestamp
  const jsonA1 = formatMissionBriefingJson(ctxA1, MARS_REGIONS.jezero.environmentProfile, frozenWaypoints)
  const jsonA2 = formatMissionBriefingJson(ctxA2, MARS_REGIONS.jezero.environmentProfile, frozenWaypoints)
  assert.equal(jsonA1, jsonA2)

  const mdA1 = formatMissionBriefingMarkdown(ctxA1, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  const mdA2 = formatMissionBriefingMarkdown(ctxA2, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  assert.equal(mdA1, mdA2)

  // Different briefing timestamps change only generatedAt / Briefing Generated (UTC), never Mars24 or evidence timestamps
  const parsedA = JSON.parse(jsonA1)
  const parsedB = JSON.parse(formatMissionBriefingJson(ctxB, MARS_REGIONS.jezero.environmentProfile, frozenWaypoints))
  assert.equal(parsedA.generatedAt, fixedTsA)
  assert.equal(parsedB.generatedAt, fixedTsB)
  assert.equal(parsedB.ephemResult.timestamp_utc, '2000-01-06T00:00:00Z')
  assert.equal(parsedB.routeEvaluation.processed_at, '2026-12-23T08:00:00Z')
  assert.equal(parsedB.geologyResult.retrieved_at, '2026-12-23T08:01:00Z')
  assert.equal(parsedB.missionContext.solar_ephemeris.timestamp_utc, '2000-01-06T00:00:00Z')
  assert.match(mdA1, /Briefing Generated \(UTC\): 2026-12-23T08:15:00\.000Z/)
  assert.match(mdA1, /Timestamp \(UTC\): 2000-01-06T00:00:00Z/)
  assert.match(mdA1, /Retrieved At: 2026-12-23T08:01:00Z/)

  // Input objects remain completely unmutated
  assert.equal(JSON.stringify(frozenRoute), beforeRoute)
  assert.equal(JSON.stringify(frozenGeo), beforeGeo)
  assert.equal(JSON.stringify(frozenEphem), beforeEphem)
})

test('mobile evidence completeness matrix provides semantic card labels at <=520px', () => {
  const tsx = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('./mars-intelligence-workspace.css', import.meta.url), 'utf8')
  for (const label of ['data-label="Source"', 'data-label="Status"', 'data-label="Evidence Category"', 'data-label="Timestamp"', 'data-label="Summary & Notes"']) {
    assert.ok(tsx.includes(label), `Missing semantic mobile card attribute: ${label}`)
  }
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*\.mission-matrix-table td::before[\s\S]*attr\(data-label\)/)
})

test('P3-P0.3 briefing separates active route targets, focused inspector target, and nearby reference targets', () => {
  const butler = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-butler-site')
  const fixedTs = '2026-12-24T09:00:00.000Z'
  const wpKey = computeWaypointKey(JEZERO_ROUTE_B_WP)

  const ctx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    selectedScienceTarget: butler,
    routeEvaluation: SAMPLE_ROUTE_EVAL,
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    geologyResult: SAMPLE_GEOLOGY,
    geologyRegionId: 'jezero',
    geologyCoord: { latDeg: 18.38, lonDeg: 77.58 },
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    generatedAt: fixedTs,
  })

  // Active route targets exclude Butler; untagged coordinates fail closed without route-distance or membership claims
  assert.equal(ctx.selected_targets.some((t) => t.id === 'jez-butler-site'), false)
  assert.equal(ctx.selected_science_target?.id, 'jez-butler-site')
  assert.equal(ctx.selected_science_target?.in_active_route, null)
  assert.equal(ctx.selected_science_target?.distance_to_route_m, null)
  assert.equal(ctx.selected_science_target?.distance_status, 'unavailable_unverified_convention')
  assert.equal(ctx.selected_science_target?.distance_unavailable_reason, DISTANCE_UNAVAILABLE_UNVERIFIED_MSG)
  assert.equal(ctx.selected_science_target?.date_verified, false)

  // Untagged waypoints fail closed in geodesic_summary instead of running legacy planetodetic assumption
  assert.equal(ctx.geodesic_summary.status, 'unavailable_unverified_convention')
  assert.equal(ctx.geodesic_summary.unavailable_reason, DISTANCE_UNAVAILABLE_UNVERIFIED_MSG)
  assert.equal(ctx.geodesic_summary.total_distance_m, null)
  assert.equal(ctx.geodesic_summary.direct_distance_m, null)
  assert.equal(ctx.geodesic_summary.tortuosity_ratio, null)
  assert.equal(ctx.geodesic_summary.leg_count, 0)

  // Nearby reference targets include Butler & Belva only, never active route waypoints, and fail closed on untagged distances
  const nearbyIds = ctx.nearby_reference_targets.map((t) => t.id)
  assert.equal(nearbyIds.includes('jez-butler-site'), true)
  assert.equal(nearbyIds.includes('jez-belva-scarp'), true)
  assert.equal(nearbyIds.includes('jez-three-forks'), false)
  for (const nearby of ctx.nearby_reference_targets) {
    assert.equal(nearby.distance_to_route_m, null)
    assert.equal(nearby.nearest_waypoint_label, null)
    assert.equal(nearby.distance_status, 'unavailable_unverified_convention')
    assert.equal(nearby.distance_unavailable_reason, DISTANCE_UNAVAILABLE_UNVERIFIED_MSG)
  }

  // Markdown preserves explicit separation sections, unavailable disclosures, and determinism
  const md1 = formatMissionBriefingMarkdown(ctx, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  const md2 = formatMissionBriefingMarkdown(ctx, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  assert.equal(md1, md2)
  assert.match(md1, /### Active Route Targets/)
  assert.match(md1, /### Selected Science Target \(Inspector Focus — Not an active waypoint unless listed above\)/)
  assert.match(md1, /### Nearby Reference Targets \(NOT in active route\)/)
  assert.ok(md1.includes(`Status vs Route: ${DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}`))
  assert.ok(md1.includes(`Geodesic Distance: ${DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}`))
  assert.equal(md1.includes('Reference only (NOT a waypoint)'), false)
  assert.equal(md1.includes('Total Vincenty Geodesic Distance:'), false)
  assert.match(md1, /External Literature References:/)

  // Cross-region selectedScienceTarget is ignored cleanly
  const crossRegion = buildUnifiedMissionContext({
    region: MARS_REGIONS.gale,
    waypoints: [],
    selectedScienceTarget: butler,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    generatedAt: fixedTs,
  })
  assert.equal(crossRegion.selected_science_target, null)
  assert.equal(crossRegion.geodesic_summary.status, 'unavailable_no_waypoints')
  assert.equal(crossRegion.geodesic_summary.total_distance_m, null)
})

test('H-3 verified Planetocentric/Planetodetic coordinates still produce numeric briefing route distances', () => {
  const baseButler = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-butler-site')
  const baseBelva = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-belva-scarp')
  const baseThreeForks = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-three-forks')

  const verifiedWaypoints = JEZERO_ROUTE_B_WP.map((wp, idx) => ({
    ...wp,
    coordinate:
      idx === 1
        ? createPlanetodeticCoord({ latDeg: wp.latDeg, lonDeg: wp.lonDeg, sourceId: `wp-${idx}` })
        : createPlanetocentricCoord({ latDeg: wp.latDeg, lonDeg: wp.lonDeg, sourceId: `wp-${idx}` }),
  }))
  const verifiedButler = {
    ...baseButler,
    coordinate: createPlanetocentricCoord({
      latDeg: baseButler.latDeg,
      lonDeg: baseButler.lonDeg,
      sourceId: baseButler.id,
    }),
  }
  const verifiedBelva = {
    ...baseBelva,
    coordinate: createPlanetodeticCoord({
      latDeg: baseBelva.latDeg,
      lonDeg: baseBelva.lonDeg,
      sourceId: baseBelva.id,
    }),
  }
  const verifiedThreeForks = {
    ...baseThreeForks,
    coordinate: createPlanetocentricCoord({
      latDeg: baseThreeForks.latDeg,
      lonDeg: baseThreeForks.lonDeg,
      sourceId: baseThreeForks.id,
    }),
  }
  const verifiedRegion = {
    ...MARS_REGIONS.jezero,
    scienceTargets: MARS_REGIONS.jezero.scienceTargets.map((t) => {
      if (t.id === verifiedButler.id) return verifiedButler
      if (t.id === verifiedBelva.id) return verifiedBelva
      if (t.id === verifiedThreeForks.id) return verifiedThreeForks
      return t
    }),
  }

  const fixedTs = '2026-12-24T09:05:00.000Z'
  const ctx = buildUnifiedMissionContext({
    region: verifiedRegion,
    waypoints: verifiedWaypoints,
    selectedScienceTarget: verifiedButler,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    generatedAt: fixedTs,
  })

  assert.equal(ctx.selected_science_target?.distance_status, 'ok')
  assert.equal(ctx.selected_science_target?.distance_unavailable_reason, null)
  assert.equal(ctx.selected_science_target?.in_active_route, false)
  assert.ok((ctx.selected_science_target?.distance_to_route_m ?? 0) > 1000)

  assert.equal(ctx.geodesic_summary.status, 'ok')
  assert.equal(ctx.geodesic_summary.unavailable_reason, null)
  assert.equal(ctx.geodesic_summary.leg_count, 2)
  assert.ok((ctx.geodesic_summary.total_distance_m ?? 0) > 5000)
  assert.ok((ctx.geodesic_summary.direct_distance_m ?? 0) > 4000)
  assert.ok((ctx.geodesic_summary.tortuosity_ratio ?? 0) >= 1)

  const belvaNearby = ctx.nearby_reference_targets.find((t) => t.id === verifiedBelva.id)
  assert.equal(belvaNearby?.distance_status, 'ok')
  assert.ok((belvaNearby?.distance_to_route_m ?? 0) > 0)
  assert.ok(typeof belvaNearby?.nearest_waypoint_label === 'string' && belvaNearby.nearest_waypoint_label.length > 0)

  const md = formatMissionBriefingMarkdown(ctx, { environmentProfile: verifiedRegion.environmentProfile })
  assert.match(md, /Reference only \(NOT a waypoint\) · \d+\.\d{2} km from route/)
  assert.match(md, /Total Vincenty Geodesic Distance: \d+\.\d{2} km/)

  // Linked verified target reports in_active_route === true and 0 m distance
  const linkedCtx = buildUnifiedMissionContext({
    region: verifiedRegion,
    waypoints: verifiedWaypoints,
    selectedScienceTarget: verifiedThreeForks,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    generatedAt: fixedTs,
  })
  assert.equal(linkedCtx.selected_science_target?.distance_status, 'ok')
  assert.equal(linkedCtx.selected_science_target?.in_active_route, true)
  assert.equal(linkedCtx.selected_science_target?.distance_to_route_m, 0)
  assert.match(formatMissionBriefingMarkdown(linkedCtx), /Status vs Route: Linked to active route/)

  // Verified target with empty waypoints reports unavailable_no_waypoints (not unverified convention)
  const noWpCtx = buildUnifiedMissionContext({
    region: verifiedRegion,
    waypoints: [],
    selectedScienceTarget: verifiedButler,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    generatedAt: fixedTs,
  })
  assert.equal(noWpCtx.selected_science_target?.distance_status, 'unavailable_no_waypoints')
  assert.equal(noWpCtx.selected_science_target?.in_active_route, null)
  assert.equal(noWpCtx.selected_science_target?.distance_to_route_m, null)
  assert.match(formatMissionBriefingMarkdown(noWpCtx), /— no active route/)
})

test('P3-P0.4 briefing integrates sol-curve summary, truncation disclosure, and orthogonal environmental provenance', () => {
  const fixedTs = '2026-12-25T10:00:00.000Z'
  const solCurve = {
    algorithm: 'NASA GISS Mars24 (Allison & McEwen 2000; 2015-06-30 revision)',
    evidence_basis: 'derived_deterministic_calculation',
    mode: 'local_sol',
    reference_timestamp_utc: '2000-01-06T00:00:00Z',
    start_utc: '2000-01-06T00:00:00Z',
    end_utc: '2000-01-07T00:39:35.244Z',
    local_sol_start_number: 44795,
    longitude_input_east_deg: 77.402,
    longitude_input_west_deg: 282.598,
    latitude_input_deg: 18.498,
    sample_count: 49,
    sol_duration_earth_seconds: 88775.24414688,
    x_axis_convention: 'LMST progress',
    periodicity_note: 'Closed single-sol interval; not strictly periodic.',
    reference_snapshot: SAMPLE_EPHEM,
    illumination: {
      illumination_regime: 'mixed_diurnal_sampled',
      classification_basis: 'fixed_288_substep_grid_unobstructed_ellipsoid',
      estimated_sun_above_ellipsoid_mars_hours: 11.84,
      duration_basis: 'fixed_grid_estimate_unobstructed_ellipsoid',
      base_grid_substeps: 288,
      base_grid_point_count: 289,
      base_grid_step_mars_minutes: 5.0,
      base_grid_crossing_count: 2,
      grazing_horizon_risk: true,
      grazing_horizon_threshold_deg: 0.5,
      grazing_extremum_count: 5,
      grazing_refined_extremum_count: 4,
      grazing_unrefined_extremum_count: 1,
      grazing_refinement_truncated: true,
      grazing_refined_interval_count: 8,
      grazing_additional_evaluations: 120,
      grazing_refinement_status: 'partially_refined_no_crossing_found',
      grazing_boundary_candidate_indices: [],
      refinement_subintervals_per_interval: 16,
      refinement_interior_points_per_interval: 15,
      refinement_step_mars_seconds: 18.75,
      refinement_step_earth_seconds: 19.265460969,
      sampling_limitation_note: 'Finite 288-substep sampling cannot guarantee detection of arbitrarily short crossings.',
    },
    samples: [],
    earth_mars_distance_status: 'unavailable_not_computed',
    earth_mars_light_time_status: 'unavailable_not_computed',
    coordinate_convention: 'East-positive input',
    timestamp_assumption: 'TAI-UTC=32 s',
    accuracy_note: 'Analytic Mars24',
    provenance: {
      category: 'derived_deterministic_calculation',
      source: 'https://www.giss.nasa.gov/tools/mars24/help/algorithm.html',
      product_or_collection_id: 'NASA-GISS-Mars24-AM2000-rev2015-sol-curve',
      spatial_coverage: 'Single coordinate',
      date_value: '2000-01-06T00:00:00Z',
      date_verified: true,
      processing_method: 'Fixed 288-substep Mars24 curve',
      limitations: [],
      missing_data_state: 'earth_mars_distance_and_light_time_not_computed',
    },
  }

  const ctx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: [],
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    solCurve,
    solCurveRegionId: 'jezero',
    generatedAt: fixedTs,
  })
  assert.equal(ctx.sol_curve_status, 'available')
  const md = formatMissionBriefingMarkdown(ctx, { environmentProfile: MARS_REGIONS.jezero.environmentProfile })
  assert.match(md, /11\.84 Mars h/)
  assert.match(md, /REFINEMENT TRUNCATED/)
  assert.match(md, /Published physical constant \(`published_physical_constant`\)/)
  assert.match(md, /Orbital geometry reference range \(`orbital_geometry_reference_range`\)/)
  assert.match(md, /Static orbital range only; instantaneous Mars24 Earth–Mars distance & light time remain unavailable_not_computed\./)

  const jsonPayload = buildMissionBriefingJson(ctx, MARS_REGIONS.jezero.environmentProfile, [])
  assert.equal(jsonPayload.solCurve?.illumination.grazing_refinement_truncated, true)
  assert.equal(jsonPayload.missionContext.sol_curve_status, 'available')
  assert.equal(jsonPayload.environmentalProvenance.length, MARS_REGIONS.jezero.environmentProfile.factors.length)
  const gravEntry = jsonPayload.environmentalProvenance.find((p) => p.parameter === 'Surface gravity')
  assert.equal(gravEntry?.provenanceClass, 'published_physical_constant')
  assert.equal(gravEntry?.provenanceLabel, 'Published physical constant')
  assert.equal(gravEntry?.canonicalEvidenceCategory, null)
  assert.equal(gravEntry?.canonicalEvidenceLabel, null)
  const climEntry = jsonPayload.environmentalProvenance.find((p) => p.parameter === 'Basin elevation & pressure')
  assert.equal(climEntry?.canonicalEvidenceCategory, 'climatological_range')
  assert.equal(climEntry?.canonicalEvidenceLabel, 'Climatological range')

  // Region mismatch marks sol curve stale
  const staleCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.gale,
    waypoints: [],
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    solCurve,
    solCurveRegionId: 'jezero',
    generatedAt: fixedTs,
  })
  assert.equal(staleCtx.sol_curve_status, 'stale')
  assert.match(formatMissionBriefingMarkdown(staleCtx), /SOL CURVE STATUS WARNING: STALE/)

  // Explicit solCurveStale (timestamp/mode change) marks briefing & JSON stale
  const modeStaleCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: [],
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: SAMPLE_EPHEM,
    ephemRegionId: 'jezero',
    solCurve,
    solCurveRegionId: 'jezero',
    solCurveStale: true,
    generatedAt: fixedTs,
  })
  assert.equal(modeStaleCtx.sol_curve_status, 'stale')
  assert.match(formatMissionBriefingMarkdown(modeStaleCtx), /SOL CURVE STATUS WARNING: STALE/)
})

test('H-3a briefing strips unverified EVA distance/duration assumptions while preserving planning params and verified evaluations', () => {
  const fixedTs = '2026-12-29T19:00:00.000Z'
  const unverifiedCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    evaAssumptions: {
      speedKmh: 1.8,
      shiftHours: 6,
      reservePct: 25,
      slopeConcernDeg: 15,
      distanceKm: 5.65,
      rawHours: 3.14,
      effectiveHours: 3.92,
      solsRequired: 1,
    },
    generatedAt: fixedTs,
  })
  assert.equal(unverifiedCtx.eva_assumptions?.speedKmh, 1.8)
  assert.equal(unverifiedCtx.eva_assumptions?.shiftHours, 6)
  assert.equal(unverifiedCtx.eva_assumptions?.reservePct, 25)
  assert.equal(unverifiedCtx.eva_assumptions?.slopeConcernDeg, 15)
  assert.equal(unverifiedCtx.eva_assumptions?.distanceKm, undefined)
  assert.equal(unverifiedCtx.eva_assumptions?.rawHours, undefined)
  assert.equal(unverifiedCtx.eva_assumptions?.effectiveHours, undefined)
  assert.equal(unverifiedCtx.eva_assumptions?.solsRequired, undefined)

  const unverifiedMd = formatMissionBriefingMarkdown(unverifiedCtx)
  assert.equal(unverifiedMd.includes('Estimated Traverse Duration: 3.92 h'), false)
  assert.match(unverifiedMd, /Estimated Traverse Duration: Unavailable — Distance unavailable — coordinate convention unverified/)

  // Legacy route evaluation with distance_verified_convention=false must also strip distance-based EVA fields
  const legacyEvalCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    routeEvaluation: { ...SAMPLE_ROUTE_EVAL, distance_verified_convention: false },
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(JEZERO_ROUTE_B_WP),
    geologyResult: null,
    ephemResult: null,
    evaAssumptions: {
      speedKmh: 1.8,
      shiftHours: 6,
      reservePct: 25,
      slopeConcernDeg: 15,
      distanceKm: 5.65,
      rawHours: 3.14,
      effectiveHours: 3.92,
      solsRequired: 1,
    },
    generatedAt: fixedTs,
  })
  assert.equal(legacyEvalCtx.eva_assumptions?.distanceKm, undefined)
  assert.equal(legacyEvalCtx.eva_assumptions?.effectiveHours, undefined)

  // Verified route evaluation with complete correspondence metadata preserves recomputed EVA distance/duration fields
  const verifiedEvalCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    routeEvaluation: { ...SAMPLE_ROUTE_EVAL, distance_verified_convention: true },
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(JEZERO_ROUTE_B_WP),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
    geologyResult: null,
    ephemResult: null,
    evaAssumptions: {
      speedKmh: 1.8,
      shiftHours: 6,
      reservePct: 25,
      slopeConcernDeg: 15,
      // Caller-injected bogus values MUST be ignored and recomputed from routeEvaluation
      distanceKm: 999.9,
      rawHours: 555.5,
      effectiveHours: 777.7,
      solsRequired: 99,
    },
    generatedAt: fixedTs,
  })
  assert.ok(Math.abs((verifiedEvalCtx.eva_assumptions?.distanceKm ?? 0) - 5.6464) < 1e-6)
  assert.equal(verifiedEvalCtx.eva_assumptions?.effectiveHours, 3.92)
  assert.equal(verifiedEvalCtx.eva_assumptions?.solsRequired, 1)
  assert.match(formatMissionBriefingMarkdown(verifiedEvalCtx), /Estimated Traverse Duration: 3\.92 h \(1 EVA sol\(s\)\)/)

  // F4a: C5_OMITTED_META_LEAKED_EFFECTIVE_HOURS closed — omitted metadata strips injected EVA fields
  const omittedMetaCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: JEZERO_ROUTE_B_WP,
    routeEvaluation: { ...SAMPLE_ROUTE_EVAL, distance_verified_convention: true },
    geologyResult: null,
    ephemResult: null,
    evaAssumptions: {
      speedKmh: 1.8,
      shiftHours: 6,
      reservePct: 25,
      slopeConcernDeg: 15,
      distanceKm: 9.999,
      rawHours: 5.55,
      effectiveHours: 7.77,
      solsRequired: 2,
    },
    generatedAt: fixedTs,
  })
  assert.equal(omittedMetaCtx.eva_assumptions?.distanceKm, undefined)
  assert.equal(omittedMetaCtx.eva_assumptions?.effectiveHours, undefined)
  assert.equal(omittedMetaCtx.eva_assumptions?.solsRequired, undefined)
  assert.equal(formatMissionBriefingMarkdown(omittedMetaCtx).includes('7.77 h'), false)

  // F4b: C5_GEODESIC_OK_SHORT_CIRCUIT_EFFECTIVE_HOURS closed — verified waypoints without eligible eval strip injected EVA fields
  const verifiedWps = JEZERO_ROUTE_B_WP.map((wp) => ({
    ...wp,
    coordinate: createPlanetocentricCoord({ latDeg: wp.latDeg, lonDeg: wp.lonDeg, sourceId: wp.targetId }),
  }))
  const shortCircuitCtx = buildUnifiedMissionContext({
    region: MARS_REGIONS.jezero,
    waypoints: verifiedWps,
    routeEvaluation: null,
    geologyResult: null,
    ephemResult: null,
    evaAssumptions: {
      speedKmh: 1.8,
      shiftHours: 6,
      reservePct: 25,
      slopeConcernDeg: 15,
      distanceKm: 999.9,
      rawHours: 555.5,
      effectiveHours: 555.5,
      solsRequired: 99,
    },
    generatedAt: fixedTs,
  })
  assert.equal(shortCircuitCtx.geodesic_summary.status, 'ok')
  assert.equal(shortCircuitCtx.eva_assumptions?.distanceKm, undefined)
  assert.equal(shortCircuitCtx.eva_assumptions?.effectiveHours, undefined)
  assert.equal(shortCircuitCtx.eva_assumptions?.solsRequired, undefined)
  assert.equal(formatMissionBriefingMarkdown(shortCircuitCtx).includes('555.5'), false)
  assert.equal(shortCircuitCtx.eva_assumptions?.speedKmh, 1.8)
})
