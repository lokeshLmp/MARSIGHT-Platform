import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createPlanetocentricCoord, createPlanetodeticCoord } from '../shared/planetaryMath.ts'
import { computeCanonicalWaypointKey } from './missionState.ts'
import { computeWaypointKey } from './missionBriefing.ts'
import {
  buildRouteCoverageOverlay,
  classifyCoverageInterval,
  classifyRouteSample,
  ROUTE_COVERAGE_DISCLAIMERS,
} from './routeCoverageGeometry.ts'

function makeSample(distance_m, lat_deg, lon_deg, elevation_m, in_dtm_bounds = true) {
  return { distance_m, lat_deg, lon_deg, elevation_m, in_dtm_bounds }
}

function makeDtm(item_id, overrides = {}) {
  return {
    item_id,
    collection: 'mro_hirise_socet_dtms',
    resolution_m: 2.04,
    overview_factor_used: 2,
    crs_declared: 'Mars (2015) Equirectangular',
    vertical_reference: 'MOLA Mars 2000 equipotential datum',
    stac_item_url: `https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/${item_id}`,
    selection_mode: 'auto_stac_ranked_hirise',
    footprint_intersection_fraction: 1.0,
    candidate_count_evaluated: 4,
    ...overrides,
  }
}

function makeLeg(leg_index, from_label, to_label, samples, selected_dtm = makeDtm('DTEEC_A'), overrides = {}) {
  const valid_samples = samples.filter((s) => s.in_dtm_bounds && s.elevation_m !== null).length
  const in_bounds = samples.filter((s) => s.in_dtm_bounds).length
  const nodata_samples = in_bounds - valid_samples
  const out_of_coverage_samples = samples.length - in_bounds
  const distance_m = samples.length >= 2 ? samples[samples.length - 1].distance_m - samples[0].distance_m : 0
  return {
    leg_index,
    from_label,
    to_label,
    distance_m,
    initial_bearing_deg: 90,
    requested_samples: samples.length,
    in_bounds_samples: in_bounds,
    valid_samples,
    nodata_samples,
    out_of_coverage_samples,
    coverage_fraction: samples.length ? valid_samples / samples.length : 0,
    elevation_gain_m: null,
    elevation_loss_m: null,
    min_elevation_m: null,
    max_elevation_m: null,
    mean_slope_deg: null,
    max_slope_deg: null,
    steep_intervals_count: 0,
    roughness_rms_m: null,
    classification: valid_samples === 0 ? 'Not evaluated' : 'Evaluated with available terrain data',
    uncertainty_notes: [],
    samples,
    selected_dtm,
    ...overrides,
  }
}

function makeEvaluation(legs, overrides = {}) {
  const total_distance_m = legs.reduce((acc, l) => acc + l.distance_m, 0)
  const req = legs.reduce((acc, l) => acc + l.requested_samples, 0)
  const val = legs.reduce((acc, l) => acc + l.valid_samples, 0)
  return {
    route_name: 'Test Marswalk',
    overall_classification: 'Evaluated with available terrain data',
    dtm_used: legs[0]?.selected_dtm
      ? { item_id: legs[0].selected_dtm.item_id, collection: legs[0].selected_dtm.collection, resolution_m: legs[0].selected_dtm.resolution_m }
      : null,
    total_distance_m,
    coverage_fraction: req ? val / req : 0,
    legs,
    cost_breakdown: {
      measured_terrain: { valid_samples: val, requested_samples: req },
      derived_terrain: {},
      user_preferences: { sample_interval_m: 100 },
      model_assumptions: [],
      uncertainty: { dtm_posting_m: 2.04, horizontal_control_baseline_m: 100, posting_smoothing_note: '', incomplete_coverage_warning: null },
      unavailable_evidence: [],
    },
    estimated_eva: { flat_time_h: 1, terrain_adjusted_time_h: 1, with_contingency_h: 1.25, estimated_sols: 1, note: '' },
    processing_ms: 50,
    processed_at: '2026-12-23T09:00:00Z',
    limitations: [],
    stac_candidate_stats: [],
    dtm_cap_skipped_candidates: [],
    dataset_transitions: [],
    route_totals_comparable: true,
    effort_status: 'measured_terrain_adjusted',
    ...overrides,
  }
}

test('sample and interval classification strictly follow backend contract', () => {
  assert.equal(classifyRouteSample({ in_dtm_bounds: false, elevation_m: -2400 }), 'out_of_coverage')
  assert.equal(classifyRouteSample({ in_dtm_bounds: false, elevation_m: null }), 'out_of_coverage')
  assert.equal(classifyRouteSample({ in_dtm_bounds: true, elevation_m: null }), 'nodata')
  assert.equal(classifyRouteSample({ in_dtm_bounds: true, elevation_m: Number.NaN }), 'nodata')
  assert.equal(classifyRouteSample({ in_dtm_bounds: true, elevation_m: -2400.5 }), 'valid')

  assert.equal(classifyCoverageInterval('valid', 'valid'), 'valid')
  assert.equal(classifyCoverageInterval('valid', 'nodata'), 'nodata')
  assert.equal(classifyCoverageInterval('nodata', 'valid'), 'nodata')
  assert.equal(classifyCoverageInterval('nodata', 'out_of_coverage'), 'out_of_coverage')
  assert.equal(classifyCoverageInterval('valid', 'out_of_coverage'), 'out_of_coverage')
})

test('all-valid route emits a single merged valid span with zero gap or transition markers', () => {
  const waypoints = [
    { label: 'WP1', latDeg: 18.4, lonDeg: 77.4 },
    { label: 'WP2', latDeg: 18.42, lonDeg: 77.42 },
  ]
  const samples = [
    makeSample(0, 18.4, 77.4, -2450),
    makeSample(100, 18.405, 77.405, -2448),
    makeSample(200, 18.41, 77.41, -2445),
    makeSample(300, 18.42, 77.42, -2440),
  ]
  const ev = makeEvaluation([makeLeg(1, 'WP1', 'WP2', samples)])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(model.status, 'evaluated')
  assert.equal(model.spans.length, 1)
  assert.equal(model.spans[0].state, 'valid')
  assert.equal(model.spans[0].intervalCount, 3)
  assert.equal(model.spans[0].sampleCount, 4)
  assert.equal(model.spans[0].approxSampleSpacingM, 100)
  assert.equal(model.gapMarkers.length, 0)
  assert.equal(model.transitionMarkers.length, 0)
  assert.equal(model.summary.validSamples, 4)
  assert.equal(model.summary.nodataSamples, 0)
  assert.equal(model.summary.outOfCoverageSamples, 0)
  assert.ok(ROUTE_COVERAGE_DISCLAIMERS.some((d) => /centreline/i.test(d)))
})

test('valid -> nodata -> valid splits spans cleanly and emits an isolated NoData marker', () => {
  const waypoints = [
    { label: 'A', latDeg: 18.5, lonDeg: 77.3 },
    { label: 'B', latDeg: 18.52, lonDeg: 77.32 },
  ]
  const samples = [
    makeSample(0, 18.5, 77.3, -2400, true),
    makeSample(100, 18.505, 77.305, -2395, true),
    makeSample(200, 18.51, 77.31, null, true), // isolated NoData
    makeSample(300, 18.515, 77.315, -2390, true),
    makeSample(400, 18.52, 77.32, -2385, true),
  ]
  const ev = makeEvaluation([makeLeg(1, 'A', 'B', samples)])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.deepEqual(
    model.spans.map((s) => s.state),
    ['valid', 'nodata', 'valid'],
  )
  assert.equal(model.spans[1].intervalCount, 2) // (100->200) and (200->300)
  assert.equal(model.gapMarkers.length, 1)
  assert.equal(model.gapMarkers[0].state, 'nodata')
  assert.equal(model.gapMarkers[0].isolated, true)
  assert.equal(model.gapMarkers[0].distanceM, 200)
  assert.equal(model.summary.isolatedGapMarkerCount, 1)
  assert.equal(model.summary.nodataSamples, 1)
})

test('valid -> out_of_coverage -> valid and consecutive invalid samples keep priority and counts exact', () => {
  const waypoints = [
    { label: 'A', latDeg: 18.5, lonDeg: 77.3 },
    { label: 'B', latDeg: 18.55, lonDeg: 77.35 },
  ]
  const samples = [
    makeSample(0, 18.5, 77.3, -2400, true),
    makeSample(100, 18.51, 77.31, null, true), // nodata
    makeSample(200, 18.52, 77.32, null, false), // oob (takes priority over nodata!)
    makeSample(300, 18.53, 77.33, null, false), // consecutive oob
    makeSample(400, 18.54, 77.34, -2390, true),
    makeSample(500, 18.55, 77.35, -2385, true),
  ]
  const ev = makeEvaluation([makeLeg(1, 'A', 'B', samples)])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  // Intervals: (v,n)=nodata, (n,oob)=oob, (oob,oob)=oob, (oob,v)=oob, (v,v)=valid
  assert.deepEqual(
    model.spans.map((s) => s.state),
    ['nodata', 'out_of_coverage', 'valid'],
  )
  assert.equal(model.spans[1].intervalCount, 3)
  assert.equal(model.spans[1].dtmItemId, null)
  // Isolated single nodata sample at 100m produces a marker; consecutive OOB run is shown by span
  assert.equal(model.gapMarkers.length, 1)
  assert.equal(model.gapMarkers[0].state, 'nodata')
  assert.equal(model.summary.nodataSamples, 1)
  assert.equal(model.summary.outOfCoverageSamples, 2)
  assert.equal(model.summary.validSamples, 3)
})

test('isolated single-sample OOB endpoint and 100% STAC footprint with NoData render accurately', () => {
  const waypoints = [
    { label: 'Start', latDeg: 18.5, lonDeg: 77.3 },
    { label: 'End', latDeg: 18.52, lonDeg: 77.32 },
  ]
  const leg = makeLeg(
    1,
    'Start',
    'End',
    [
      makeSample(0, 18.5, 77.3, -2400, true),
      makeSample(100, 18.51, 77.31, null, true), // 100% STAC footprint but NoData raster pixel
      makeSample(200, 18.52, 77.32, null, false), // isolated OOB endpoint
    ],
    makeDtm('DTEEC_100FP', { footprint_intersection_fraction: 1.0 }),
  )
  const ev = makeEvaluation([leg])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(model.summary.perLegFootprintFractions[0].footprintFraction, 1.0)
  assert.ok(Math.abs(model.summary.perLegFootprintFractions[0].sampledValidFraction - 1 / 3) < 0.01)
  assert.deepEqual(
    model.gapMarkers.map((m) => m.state),
    ['nodata', 'out_of_coverage'],
  )
  assert.ok(model.gapMarkers.every((m) => m.isolated))
})

test('mixed DTM products, transition to None, STAC truncation, and 2-COG cap skips are preserved', () => {
  const waypoints = [
    { label: 'Three Forks', latDeg: 18.498, lonDeg: 77.402 },
    { label: 'Bright Angel', latDeg: 18.514, lonDeg: 77.362 },
    { label: 'Western Rim', latDeg: 18.545, lonDeg: 77.315 },
    { label: 'Unmapped Plateau', latDeg: 18.57, lonDeg: 77.28 },
  ]
  const leg1 = makeLeg(
    1,
    'Three Forks',
    'Bright Angel',
    [makeSample(0, 18.498, 77.402, -2450), makeSample(100, 18.514, 77.362, -2420)],
    makeDtm('DTEEC_002387_1985_003798_1985_A01', { vertical_reference: 'MOLA Mars 2000 (strip A)' }),
  )
  const leg2 = makeLeg(
    2,
    'Bright Angel',
    'Western Rim',
    [makeSample(0, 18.514, 77.362, -2410), makeSample(100, 18.53, 77.34, -2300), makeSample(200, 18.545, 77.315, null, true)],
    makeDtm('P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W', {
      collection: 'mro_ctx_controlled_usgs_dtms',
      resolution_m: 20.16,
      overview_factor_used: 1,
      vertical_reference: 'MOLA Mars 2000 (CTX ASP)',
    }),
  )
  const leg3 = makeLeg(
    3,
    'Western Rim',
    'Unmapped Plateau',
    [makeSample(0, 18.545, 77.315, null, false), makeSample(100, 18.57, 77.28, null, false)],
    null,
  )
  const ev = makeEvaluation([leg1, leg2, leg3], {
    route_totals_comparable: false,
    non_comparable_reason: 'Legs rely on 2 independently controlled DTMs.',
    effort_status: 'non_comparable_cross_dtm',
    stac_candidate_stats: [
      { collection: 'mro_ctx_controlled_usgs_dtms', matched: 36, returned: 10, truncated: true, query_limit: 10, note: 'Truncated' },
    ],
    dtm_cap_skipped_candidates: ['DTEEC_EXTRA_SKIPPED'],
    dataset_transitions: [
      {
        between_legs: [1, 2],
        from_item_id: 'DTEEC_002387_1985_003798_1985_A01',
        from_collection: 'mro_hirise_socet_dtms',
        from_resolution_m: 2.04,
        to_item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W',
        to_collection: 'mro_ctx_controlled_usgs_dtms',
        to_resolution_m: 20.16,
        note: 'No cross-DTM blending.',
      },
      {
        between_legs: [2, 3],
        from_item_id: 'P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W',
        from_collection: 'mro_ctx_controlled_usgs_dtms',
        from_resolution_m: 20.16,
        to_item_id: null,
        to_collection: null,
        to_resolution_m: null,
        note: 'Transition to uncovered leg.',
      },
    ],
  })

  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(model.transitionMarkers.length, 2)
  assert.equal(model.transitionMarkers[0].fromVerticalReference, 'MOLA Mars 2000 (strip A)')
  assert.equal(model.transitionMarkers[0].toVerticalReference, 'MOLA Mars 2000 (CTX ASP)')
  assert.equal(model.transitionMarkers[1].toItemId, null)
  assert.equal(model.summary.routeTotalsComparable, false)
  assert.deepEqual(model.summary.distinctDtmIds.length, 2)
  assert.deepEqual(model.summary.stacTruncatedCollections, ['mro_ctx_controlled_usgs_dtms'])
  assert.deepEqual(model.summary.dtmCapSkippedCandidates, ['DTEEC_EXTRA_SKIPPED'])
})

test('empty, unevaluated, failed, stale waypoint edit, and region switch never show valid styling', () => {
  const wp = [
    { label: 'A', latDeg: 18.4, lonDeg: 77.4 },
    { label: 'B', latDeg: 18.5, lonDeg: 77.5 },
  ]
  const validEv = makeEvaluation([makeLeg(1, 'A', 'B', [makeSample(0, 18.4, 77.4, -2400), makeSample(100, 18.5, 77.5, -2390)])])

  const empty = buildRouteCoverageOverlay({ waypoints: [], routeEvaluation: null })
  assert.equal(empty.status, 'empty')
  assert.equal(empty.spans.length, 0)

  const uneval = buildRouteCoverageOverlay({ waypoints: wp, routeEvaluation: null })
  assert.equal(uneval.status, 'unevaluated')
  assert.equal(uneval.spans.length, 1)
  assert.equal(uneval.spans[0].state, 'unevaluated')

  const err = buildRouteCoverageOverlay({ waypoints: wp, routeEvaluation: null, routeEvaluationError: 'HTTP 504' })
  assert.equal(err.status, 'error')
  assert.ok(err.spans.every((s) => s.state === 'unevaluated'))

  const staleWp = buildRouteCoverageOverlay({
    waypoints: [{ label: 'A', latDeg: 18.4, lonDeg: 77.4 }, { label: 'C', latDeg: 18.6, lonDeg: 77.6 }],
    routeEvaluation: validEv,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(wp),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(staleWp.status, 'stale')
  assert.ok(staleWp.spans.every((s) => s.state === 'unevaluated'))
  assert.equal(staleWp.gapMarkers.length, 0)
  assert.equal(staleWp.transitionMarkers.length, 0)

  const staleRegion = buildRouteCoverageOverlay({
    waypoints: wp,
    routeEvaluation: validEv,
    activeRegionId: 'gale',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(wp),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(staleRegion.status, 'stale')
  assert.ok(staleRegion.spans.every((s) => s.state === 'unevaluated'))
})

test('antimeridian crossing splits spans safely without global chords or losing gap visibility', () => {
  const waypoints = [
    { label: 'East', latDeg: 0, lonDeg: 179.9 },
    { label: 'West', latDeg: 0, lonDeg: -179.9 },
  ]
  const samples = [
    makeSample(0, 0, 179.8, -1000, true),
    makeSample(100, 0, 179.95, -1002, true),
    makeSample(200, 0, -179.95, null, true), // across ±180° — unconnected!
    makeSample(300, 0, -179.8, -1004, true),
  ]
  const ev = makeEvaluation([makeLeg(1, 'East', 'West', samples)])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  for (const span of model.spans) {
    for (let i = 1; i < span.coordinates.length; i += 1) {
      assert.ok(Math.abs(span.coordinates[i].lonDeg - span.coordinates[i - 1].lonDeg) <= 180)
    }
  }
  assert.ok(model.spans.some((s) => s.splitAtAntimeridian))
  assert.equal(model.gapMarkers.length, 1)
  assert.equal(model.gapMarkers[0].lonDeg, -179.95)
})

test('antimeridian splitAtAntimeridian flag is symmetric on both spans across ±180°', () => {
  const waypoints = [
    { label: 'East', latDeg: 0, lonDeg: 179.8 },
    { label: 'West', latDeg: 0, lonDeg: -179.8 },
  ]
  const samples = [
    makeSample(0, 0, 179.8, -1000, true),
    makeSample(100, 0, 179.95, -1002, true),
    makeSample(200, 0, -179.95, -1003, true),
    makeSample(300, 0, -179.8, -1004, true),
  ]
  const ev = makeEvaluation([makeLeg(1, 'East', 'West', samples)])
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(model.spans.length, 2)
  assert.equal(model.spans[0].splitAtAntimeridian, true)
  assert.equal(model.spans[1].splitAtAntimeridian, true)
})

test('P2-A failed re-evaluation never retains stale valid overlay even if prior evaluation object is supplied', () => {
  const wp = [
    { label: 'A', latDeg: 18.498, lonDeg: 77.402 },
    { label: 'B', latDeg: 18.514, lonDeg: 77.362 },
  ]
  const wpKey = computeWaypointKey(wp)
  const validEv = makeEvaluation([
    makeLeg(1, 'A', 'B', [makeSample(0, 18.498, 77.402, -2450), makeSample(100, 18.514, 77.362, -2420)]),
  ])

  // 1. Initial successful evaluation
  const okModel = buildRouteCoverageOverlay({
    waypoints: wp,
    routeEvaluation: validEv,
    routeEvaluationError: null,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(okModel.status, 'evaluated')
  assert.equal(okModel.spans[0].state, 'valid')

  // 2. Prior evaluation object STILL passed alongside non-null error -> MUST be error, never valid!
  const failedWithOldObj = buildRouteCoverageOverlay({
    waypoints: wp,
    routeEvaluation: validEv,
    routeEvaluationError: 'HTTP 504 remote GeoTIFF timeout',
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(failedWithOldObj.status, 'error')
  assert.ok(failedWithOldObj.spans.every((s) => s.state === 'unevaluated'))
  assert.equal(failedWithOldObj.gapMarkers.length, 0)
  assert.equal(failedWithOldObj.transitionMarkers.length, 0)
  assert.equal(failedWithOldObj.summary.validSamples, 0)

  // 3. New successful retry restores evaluated state cleanly
  const retryOk = buildRouteCoverageOverlay({
    waypoints: wp,
    routeEvaluation: validEv,
    routeEvaluationError: null,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(retryOk.status, 'evaluated')
  assert.equal(retryOk.spans[0].state, 'valid')

  // 4. Region mismatch + error still reports stale (region-change invalidation preserved)
  const regionMismatchWithErr = buildRouteCoverageOverlay({
    waypoints: wp,
    routeEvaluation: validEv,
    routeEvaluationError: 'HTTP 504',
    activeRegionId: 'gale',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: wpKey,
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  assert.equal(regionMismatchWithErr.status, 'stale')
  assert.ok(regionMismatchWithErr.spans.every((s) => s.state === 'unevaluated'))
})

test('consecutive DTM transitions HiRISE -> None -> CTX and >6 isolated gap markers are tracked accurately', () => {
  const waypoints = [
    { label: 'W1', latDeg: 18.4, lonDeg: 77.3 },
    { label: 'W2', latDeg: 18.42, lonDeg: 77.32 },
    { label: 'W3', latDeg: 18.44, lonDeg: 77.34 },
    { label: 'W4', latDeg: 18.46, lonDeg: 77.36 },
  ]
  const pts1 = Array.from({ length: 15 }, (_, i) =>
    makeSample(i * 100, 18.4 + i * 0.001, 77.3 + i * 0.001, i % 2 === 1 ? null : -2400 + i, true),
  ) // 7 isolated NoData gaps
  const leg1 = makeLeg(1, 'W1', 'W2', pts1, makeDtm('DTEEC_HI'))
  const leg2 = makeLeg(2, 'W2', 'W3', [makeSample(0, 18.42, 77.32, null, false), makeSample(100, 18.44, 77.34, null, false)], null)
  const leg3 = makeLeg(
    3,
    'W3',
    'W4',
    [makeSample(0, 18.44, 77.34, -2380), makeSample(100, 18.46, 77.36, -2370)],
    makeDtm('CTX_B', { collection: 'mro_ctx_controlled_usgs_dtms', resolution_m: 20.1 }),
  )
  const ev = makeEvaluation([leg1, leg2, leg3], {
    dataset_transitions: [
      { between_legs: [1, 2], from_item_id: 'DTEEC_HI', from_collection: 'mro_hirise_socet_dtms', from_resolution_m: 2.04, to_item_id: null, to_collection: null, to_resolution_m: null, note: 'HiRISE to None' },
      { between_legs: [2, 3], from_item_id: null, from_collection: null, from_resolution_m: null, to_item_id: 'CTX_B', to_collection: 'mro_ctx_controlled_usgs_dtms', to_resolution_m: 20.1, note: 'None to CTX' },
    ],
  })
  const model = buildRouteCoverageOverlay({
    waypoints,
    routeEvaluation: ev,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(waypoints),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(model.transitionMarkers.length, 2)
  assert.equal(model.transitionMarkers[0].toItemId, null)
  assert.equal(model.transitionMarkers[1].fromItemId, null)
  assert.equal(model.gapMarkers.length, 7)
  assert.equal(model.summary.isolatedGapMarkerCount, 7)
})

test('max-size route (19 legs x 96 samples), immutability, determinism, and missing optional fields', () => {
  const waypoints = Array.from({ length: 20 }, (_, i) => ({
    label: `WP${i + 1}`,
    latDeg: 18 + i * 0.01,
    lonDeg: 77 + i * 0.01,
  }))
  const legs = Array.from({ length: 19 }, (_, li) => {
    const pts = Array.from({ length: 96 }, (_, si) =>
      makeSample(si * 50, 18 + li * 0.01 + si * 0.0001, 77 + li * 0.01 + si * 0.0001, si % 17 === 0 ? null : -2400 + si, true),
    )
    return makeLeg(li + 1, `WP${li + 1}`, `WP${li + 2}`, pts, makeDtm('DTEEC_MAX'))
  })
  const rawEv = makeEvaluation(legs, {
    stac_candidate_stats: undefined,
    dtm_cap_skipped_candidates: undefined,
    dataset_transitions: undefined,
  })
  const frozenEv = Object.freeze(structuredClone(rawEv))
  const frozenWp = Object.freeze(waypoints.map((w) => Object.freeze({ ...w })))
  const before = JSON.stringify(frozenEv)

  const m1 = buildRouteCoverageOverlay({
    waypoints: frozenWp,
    routeEvaluation: frozenEv,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(frozenWp),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })
  const m2 = buildRouteCoverageOverlay({
    waypoints: frozenWp,
    routeEvaluation: frozenEv,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: computeWaypointKey(frozenWp),
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  })

  assert.equal(JSON.stringify(frozenEv), before)
  assert.deepEqual(m1, m2)
  assert.equal(m1.summary.requestedSamples, 19 * 96)
  assert.ok(m1.spans.length > 19)
  assert.equal(m1.summary.gapMarkerCount, m1.summary.nodataSamples)
})

test('G4A-QA-01/02 canonical waypoint parity, mutation invalidation, and fail-closed region/DTM/key metadata', () => {
  const ocA = createPlanetocentricCoord({ latDeg: 18.444601, lonDeg: 77.450901, sourceId: 'src-a' })
  const odA = createPlanetodeticCoord({ latDeg: 18.444601, lonDeg: 77.450901, sourceId: 'src-a' })
  const liveWaypoints = [
    { id: 'wp-1', label: 'Three Forks', latDeg: 18.444601, lonDeg: 77.450901, targetId: 'jez-three-forks', latitudeType: 'planetocentric', coordinate: ocA },
    { id: 'wp-2', label: 'Bright Angel', latDeg: 18.498, lonDeg: 77.402, targetId: 'jez-neretva-bright-angel', latitudeType: 'planetocentric' },
  ]
  const canonicalKey = computeCanonicalWaypointKey(liveWaypoints)
  assert.equal(canonicalKey, computeWaypointKey(liveWaypoints))
  const validEv = makeEvaluation([
    makeLeg(1, 'Three Forks', 'Bright Angel', [makeSample(0, 18.444601, 77.450901, -2450), makeSample(100, 18.498, 77.402, -2420)]),
  ])
  const baseInput = {
    waypoints: liveWaypoints,
    routeEvaluation: validEv,
    activeRegionId: 'jezero',
    routeEvaluationRegionId: 'jezero',
    routeEvaluationWaypointKey: canonicalKey,
    routeEvaluationDtmKey: 'primary',
    activeDtmKey: 'primary',
  }

  // Group A: fresh complete RouteWaypoint[] MUST evaluate cleanly (never falsely stale)
  const fresh = buildRouteCoverageOverlay(baseInput)
  assert.equal(fresh.status, 'evaluated')
  assert.equal(fresh.spans.length, 1)
  assert.equal(fresh.spans[0].state, 'valid')

  // Group B: every identity/metadata/order mutation invalidates the overlay
  const mutatedRoutes = [
    [{ ...liveWaypoints[0], id: 'wp-1b' }, liveWaypoints[1]], // id
    [{ ...liveWaypoints[0], targetId: 'jez-butler-site' }, liveWaypoints[1]], // targetId
    [{ ...liveWaypoints[0], latitudeType: 'planetodetic' }, liveWaypoints[1]], // latitudeType
    [{ ...liveWaypoints[0], coordinate: odA }, liveWaypoints[1]], // coordinate metadata
    [{ ...liveWaypoints[0], latDeg: 18.444604, lonDeg: 77.450904 }, liveWaypoints[1]], // sub-0.00001° coord change
    [...liveWaypoints, { id: 'wp-3', label: 'Extra', latDeg: 18.51, lonDeg: 77.38 }], // insertion
    [liveWaypoints[0]], // removal
    [liveWaypoints[1], liveWaypoints[0]], // reorder
  ]
  for (const mutated of mutatedRoutes) {
    const res = buildRouteCoverageOverlay({ ...baseInput, waypoints: mutated })
    assert.equal(res.status, 'stale')
    assert.ok(res.spans.every((s) => s.state === 'unevaluated'))
  }

  // Group C/D/E: missing, empty, null, malformed, or mismatched region/DTM/waypoint metadata ALL fail closed
  const failClosedCases = [
    { ...baseInput, activeRegionId: null },
    { ...baseInput, routeEvaluationRegionId: null },
    { ...baseInput, routeEvaluationRegionId: '   ' },
    { ...baseInput, activeRegionId: 'gale' },
    { ...baseInput, routeEvaluationDtmKey: null },
    { ...baseInput, routeEvaluationDtmKey: '' },
    { ...baseInput, activeDtmKey: null },
    { ...baseInput, activeDtmKey: '  ' },
    { ...baseInput, activeDtmKey: 'DTEEC_ALT' },
    { ...baseInput, routeEvaluationDtmKey: 'DTEEC_ALT' },
    { ...baseInput, routeEvaluationWaypointKey: null },
    { ...baseInput, routeEvaluationWaypointKey: '   ' },
    { ...baseInput, routeEvaluationWaypointKey: 'not-a-canonical-key' },
    { waypoints: liveWaypoints, routeEvaluation: validEv }, // all metadata omitted
  ]
  for (const bad of failClosedCases) {
    const res = buildRouteCoverageOverlay(bad)
    assert.equal(res.status, 'stale')
    assert.ok(res.spans.every((s) => s.state === 'unevaluated'))
    assert.equal(res.gapMarkers.length, 0)
    assert.equal(res.transitionMarkers.length, 0)
  }

  // Group F: genuinely absent evaluation stays 'unevaluated' (not stale)
  const uneval = buildRouteCoverageOverlay({ waypoints: liveWaypoints, routeEvaluation: null })
  assert.equal(uneval.status, 'unevaluated')

  // Group G: App.tsx -> MarsGlobe.tsx -> routeCoverageGeometry.ts wiring preserves DTM metadata
  const appSrc = readFileSync(new URL('../app/App.tsx', import.meta.url), 'utf8')
  const globeSrc = readFileSync(new URL('./MarsGlobe.tsx', import.meta.url), 'utf8')
  assert.match(appSrc, /<MarsGlobe[\s\S]*routeEvaluationDtmKey=\{routeEvalMeta\?\.dtmKey \?\? null\}[\s\S]*activeDtmKey=\{plannerDtmKey\}/)
  assert.match(globeSrc, /buildRouteCoverageOverlay\(\{[\s\S]*routeEvaluationDtmKey,[\s\S]*activeDtmKey,[\s\S]*\}\)/)
})
