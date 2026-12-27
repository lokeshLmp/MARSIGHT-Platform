import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { MARS_REGIONS } from '../shared/marsRegions.ts'
import {
  createRequestSequence,
  formatComparisonDtmLabel,
  formatComparisonEffortDisplay,
  formatCoverageSegmentSummary,
  formatEffortStatusLabel,
  formatEphemerisState,
  formatGeologyIdentifyState,
  formatLegCoverageBreakdown,
  formatLegDtmLabel,
  formatMeasuredEffortDisplay,
  formatStacCandidateStatLine,
  getBriefingDtmLine,
  getDistinctEvaluationDtms,
  getScopedTerrainWindow,
  isAbortError,
  isComparisonScopedToContext,
  isDtmForRegion,
  isEvaluationScopedToContext,
  resolvePlannerDtmKey,
} from './missionState.ts'

test('terrain window measurements are strictly scoped to active region and DTM', () => {
  const southPolarWindow = {
    item_id: 'DTEPD_076532_0920_076203_0920_A01',
    slope_distribution: { max_slope_deg: 49.43 },
  }

  // Must NEVER leak South Polar ~49° window into Jezero or Gale
  assert.equal(getScopedTerrainWindow(southPolarWindow, MARS_REGIONS.jezero, MARS_REGIONS.jezero.primaryDtm), null)
  assert.equal(getScopedTerrainWindow(southPolarWindow, MARS_REGIONS.gale, MARS_REGIONS.gale.primaryDtm), null)
  // Valid inside South Polar when DTEPD_076532 is selected
  assert.equal(
    getScopedTerrainWindow(southPolarWindow, MARS_REGIONS['south-polar'], MARS_REGIONS['south-polar'].primaryDtm)?.slope_distribution?.max_slope_deg,
    49.43,
  )

  // Also reject mismatched alternate DTM within Jezero
  const belvaWindow = { item_id: 'DTEEC_048842_1985_048908_1985_U01', slope_distribution: { max_slope_deg: 11.27 } }
  assert.equal(getScopedTerrainWindow(belvaWindow, MARS_REGIONS.jezero, MARS_REGIONS.jezero.primaryDtm), null)
  assert.equal(isDtmForRegion('DTEEC_048842_1985_048908_1985_U01', MARS_REGIONS.jezero), true)
  assert.equal(isDtmForRegion('DTEEC_048842_1985_048908_1985_U01', MARS_REGIONS.gale), false)
  assert.equal(isDtmForRegion('DTEEC_019698_1750_019988_1750_U01', MARS_REGIONS['south-polar']), false)
  assert.equal(isDtmForRegion('DTEPD_076532_0920_076203_0920_A01', MARS_REGIONS.jezero), false)
})

test('briefing DTM label distinguishes selected-only vs evaluated DTM', () => {
  const jezeroPrimary = MARS_REGIONS.jezero.primaryDtm
  const jezeroCtx = MARS_REGIONS.jezero.alternateDtms.find((d) => d.collection === 'mro_ctx_controlled_usgs_dtms')

  // No evaluation yet -> must say Selected DTM (not yet evaluated)
  assert.match(getBriefingDtmLine(null, jezeroPrimary), /^-\sSelected DTM \(not yet evaluated\): DTEEC_002387_1985_003798_1985_A01/)

  const matchingEval = {
    dtm_used: {
      item_id: 'DTEEC_002387_1985_003798_1985_A01',
      collection: 'mro_hirise_socet_dtms',
      resolution_m: 4.078,
      overview_factor_used: 4,
    },
  }
  assert.match(getBriefingDtmLine(matchingEval, jezeroPrimary), /^-\sEvaluated DTM Source: DTEEC_002387_1985_003798_1985_A01.*4× COG overview/)

  // After switching DTM dropdown to CTX -> stale HiRISE eval must NOT report as Evaluated
  assert.match(getBriefingDtmLine(matchingEval, jezeroCtx), /^-\sSelected DTM \(not yet evaluated\): J10_048842/)
})

test('route comparison DTM label distinguishes HiRISE, CTX, resolution, and missing DTM', () => {
  assert.equal(
    formatComparisonDtmLabel({
      dtm_item_id: 'DTEEC_002387_1985_003798_1985_A01',
      dtm_collection: 'mro_hirise_socet_dtms',
      resolution_m: 4.078,
      overview_factor_used: 4,
    }),
    'HiRISE · DTEEC_002387_1985_003798_1985_A01 (~4.078 m, 4× ov.)',
  )
  assert.equal(
    formatComparisonDtmLabel({
      dtm_item_id: 'J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W',
      dtm_collection: 'mro_ctx_controlled_usgs_dtms',
      resolution_m: 20.118,
      overview_factor_used: 1,
    }),
    'CTX · J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W (~20.118 m)',
  )
  assert.equal(formatComparisonDtmLabel({ dtm_item_id: null }), 'None (No intersecting DTM)')
})

test('request sequence rejects stale Jezero response arriving after Gale starts', () => {
  const seq = createRequestSequence()
  const jezeroToken = seq.next()
  // Switch region -> invalidate in-flight Jezero request
  seq.invalidate()
  const galeToken = seq.next()

  // Older Jezero response completes LAST
  assert.equal(seq.isLatest(galeToken), true)
  assert.equal(seq.isLatest(jezeroToken), false)

  // Switch DTM invalidates galeToken too
  seq.invalidate()
  assert.equal(seq.isLatest(galeToken), false)

  // Distinguish intentional AbortError from genuine API failure
  assert.equal(isAbortError(new DOMException('Aborted', 'AbortError')), true)
  assert.equal(isAbortError(new Error('HTTP 502 Bad Gateway')), false)
})

test('P2-A3 effort presentation never displays null or assumption-only as measured zero', () => {
  assert.equal(formatMeasuredEffortDisplay(null), 'N/A')
  assert.equal(formatMeasuredEffortDisplay(undefined), 'N/A')
  assert.equal(formatMeasuredEffortDisplay(7.842), '7.84')

  assert.equal(
    formatComparisonEffortDisplay({
      effort_status: 'assumption_flat_geodesic_only',
      terrain_effort_index: 5.5,
      measured_terrain_effort_index: null,
    }),
    'N/A (assumption)',
  )
  assert.equal(
    formatComparisonEffortDisplay({
      effort_status: 'non_comparable_cross_dtm',
      terrain_effort_index: 6.2,
      measured_terrain_effort_index: null,
    }),
    'N/A (cross-DTM)',
  )
  assert.equal(
    formatComparisonEffortDisplay({
      effort_status: 'measured_terrain_adjusted',
      terrain_effort_index: 8.15,
      measured_terrain_effort_index: 8.15,
    }),
    '8.15',
  )
  assert.match(formatEffortStatusLabel('assumption_flat_geodesic_only'), /Assumption only/i)
  assert.match(formatEffortStatusLabel('non_comparable_cross_dtm'), /Non-comparable/i)
  assert.match(formatEffortStatusLabel('measured_terrain_adjusted'), /Measured/i)
})

test('P2-A3 per-leg DTM labels, coverage segments, and STAC truncation disclosures', () => {
  assert.equal(formatLegDtmLabel({ selected_dtm: null }), 'None (No intersecting DTM)')
  assert.match(
    formatLegDtmLabel({
      selected_dtm: {
        item_id: 'P18_007925',
        collection: 'mro_ctx_controlled_usgs_dtms',
        resolution_m: 20.16,
        overview_factor_used: 1,
      },
    }),
    /^CTX · P18_007925 · ~20\.2 m$/,
  )
  assert.equal(
    formatCoverageSegmentSummary([
      { state: 'valid', start_distance_m: 0, end_distance_m: 300, sample_count: 4, dtm_item_id: 'A' },
      { state: 'nodata', start_distance_m: 400, end_distance_m: 500, sample_count: 2, dtm_item_id: 'A' },
      { state: 'out_of_coverage', start_distance_m: 600, end_distance_m: 800, sample_count: 3, dtm_item_id: null },
    ]),
    '4 valid · 2 NoData · 3 OOB (3 seg.)',
  )
  assert.equal(
    formatStacCandidateStatLine({
      collection: 'mro_ctx_controlled_usgs_dtms',
      matched: 4566,
      returned: 10,
      truncated: true,
      query_limit: 10,
      note: '',
    }),
    'mro_ctx_controlled_usgs_dtms: 10 returned / 4566 matched (limit 10) · TRUNCATED',
  )
  assert.match(
    formatStacCandidateStatLine({
      collection: 'mro_hirise_socet_dtms',
      matched: null,
      returned: 10,
      truncated: true,
      query_limit: 10,
      note: '',
    }),
    /unknown total matched.*TRUNCATED/,
  )
})

test('P2-A3 geology identify and Mars24 ephemeris state formatters stay honest', () => {
  assert.equal(formatGeologyIdentifyState({ loading: true, error: null, result: null }).status, 'loading')
  assert.equal(formatGeologyIdentifyState({ loading: false, error: 'HTTP 504', result: null }).status, 'error')
  const unavailableGeo = formatGeologyIdentifyState({
    loading: false,
    error: null,
    result: { found: false, unit_code: null, unit_description: null, source_scale: '1:20,000,000', citation: 'Tanaka 2014' },
  })
  assert.equal(unavailableGeo.status, 'unavailable')
  assert.match(unavailableGeo.headline, /unavailable/i)
  const okGeo = formatGeologyIdentifyState({
    loading: false,
    error: null,
    result: {
      found: true,
      unit_code: 'HNt',
      unit_description: 'Hesperian and Noachian transition unit',
      source_scale: '1:20,000,000',
      citation: 'Tanaka et al. (2014)',
    },
  })
  assert.equal(okGeo.status, 'found')
  assert.match(okGeo.headline, /HNt/)
  assert.match(okGeo.detail, /NOT a local hazard/i)

  assert.equal(formatEphemerisState({ loading: false, error: 'HTTP 502', result: null }).status, 'error')
  const okEph = formatEphemerisState({
    loading: false,
    error: null,
    result: {
      ls_deg: 277.188,
      season_label: 'Northern Winter / Southern Summer',
      sol_number: 44795,
      msd: 44795.999,
      ltst_hms: '23:38:54',
    },
  })
  assert.equal(okEph.status, 'ready')
  assert.match(okEph.headline, /Ls 277\.19°/)
  assert.match(okEph.detail, /unavailable \(not computed\)/i)
})

test('P2 polish distinguishes multi-DTM comparison labels and STAC footprint vs valid pixels', () => {
  const jezeroRouteBEval = {
    legs: [
      {
        leg_index: 1,
        valid_samples: 22,
        requested_samples: 22,
        nodata_samples: 0,
        out_of_coverage_samples: 0,
        coverage_segments: [{ state: 'valid', start_distance_m: 0, end_distance_m: 2437.79, sample_count: 22, dtm_item_id: 'DTEEC_002387_1985_003798_1985_A01' }],
        selected_dtm: {
          item_id: 'DTEEC_002387_1985_003798_1985_A01',
          collection: 'mro_hirise_socet_dtms',
          resolution_m: 2.039,
          overview_factor_used: 2,
          footprint_intersection_fraction: 1.0,
        },
      },
      {
        leg_index: 2,
        valid_samples: 27,
        requested_samples: 28,
        nodata_samples: 1,
        out_of_coverage_samples: 0,
        coverage_segments: [
          { state: 'valid', start_distance_m: 0, end_distance_m: 3089.77, sample_count: 27, dtm_item_id: 'P18_007925' },
          { state: 'nodata', start_distance_m: 3208.61, end_distance_m: 3208.61, sample_count: 1, dtm_item_id: 'P18_007925' },
        ],
        selected_dtm: {
          item_id: 'P18_007925',
          collection: 'mro_ctx_controlled_usgs_dtms',
          resolution_m: 20.163,
          overview_factor_used: 1,
          footprint_intersection_fraction: 1.0,
        },
      },
    ],
  }

  const distinct = getDistinctEvaluationDtms(jezeroRouteBEval)
  assert.equal(distinct.length, 2)
  assert.deepEqual(distinct.map((d) => d.legs), [[1], [2]])

  // Never show only the first DTM when multiple products were used
  assert.equal(
    formatComparisonDtmLabel(
      {
        dtm_item_id: 'DTEEC_002387_1985_003798_1985_A01',
        dtm_collection: 'mro_hirise_socet_dtms',
        resolution_m: 2.039,
        overview_factor_used: 2,
        effort_status: 'non_comparable_cross_dtm',
        route_totals_comparable: false,
      },
      jezeroRouteBEval,
    ),
    'Multiple DTMs (2)',
  )
  // Even without per-leg evaluation payload, non-comparable cross-DTM rows must not display only one DTM ID
  assert.equal(
    formatComparisonDtmLabel({
      dtm_item_id: 'DTEEC_002387_1985_003798_1985_A01',
      dtm_collection: 'mro_hirise_socet_dtms',
      resolution_m: 2.039,
      overview_factor_used: 2,
      effort_status: 'non_comparable_cross_dtm',
      route_totals_comparable: false,
    }),
    'Multiple DTMs (non-comparable)',
  )

  // Preserve Jezero Route B Leg 2 evidence: STAC footprint 100.0% vs 27/28 (96.4%) valid pixels + 1 NoData
  const leg2Cov = formatLegCoverageBreakdown(jezeroRouteBEval.legs[1])
  assert.equal(leg2Cov.validLine, 'Sampled valid: 27/28 (96.4%)')
  assert.equal(leg2Cov.footprintLine, 'STAC footprint: 100.0%')
  assert.equal(leg2Cov.gapLine, '1 NoData · 0 OOB (2 seg.)')
})

test('P2 remediation: planner DTM selector, evaluation, and comparison stay strictly coherent across nav/region/failures', () => {
  // 1. Selector normalization preserves valid keys & rejects cross-region DTM IDs
  assert.equal(resolvePlannerDtmKey('primary', MARS_REGIONS.jezero), 'primary')
  assert.equal(resolvePlannerDtmKey(MARS_REGIONS.jezero.primaryDtm.itemId, MARS_REGIONS.jezero), 'primary')
  assert.equal(resolvePlannerDtmKey('auto', MARS_REGIONS.jezero), 'auto')
  assert.equal(resolvePlannerDtmKey(null, MARS_REGIONS.jezero), 'primary')
  const altJezero = MARS_REGIONS.jezero.alternateDtms[0].itemId
  assert.equal(resolvePlannerDtmKey(altJezero, MARS_REGIONS.jezero), altJezero)
  assert.equal(resolvePlannerDtmKey(altJezero, MARS_REGIONS.gale), 'primary')

  // 2. Navigation away/back preserves matching multi-DTM evaluation & comparison; changes invalidate
  const evalMeta = { regionId: 'jezero', waypointKey: 'wp-b-key', dtmKey: 'auto' }
  const cmpMeta = { regionId: 'jezero', dtmKey: 'auto' }
  assert.equal(isEvaluationScopedToContext(evalMeta, 'jezero', 'auto', 'wp-b-key'), true)
  assert.equal(isComparisonScopedToContext(cmpMeta, 'jezero', 'auto'), true)
  // DTM selector changed -> both hidden
  assert.equal(isEvaluationScopedToContext(evalMeta, 'jezero', 'primary', 'wp-b-key'), false)
  assert.equal(isComparisonScopedToContext(cmpMeta, 'jezero', 'primary'), false)
  // Region changed -> both hidden
  assert.equal(isEvaluationScopedToContext(evalMeta, 'gale', 'auto', 'wp-b-key'), false)
  assert.equal(isComparisonScopedToContext(cmpMeta, 'gale', 'auto'), false)
  // Waypoints changed -> evaluation hidden, comparison remains valid for region+DTM
  assert.equal(isEvaluationScopedToContext(evalMeta, 'jezero', 'auto', 'wp-a-key'), false)
  assert.equal(isComparisonScopedToContext(cmpMeta, 'jezero', 'auto'), true)
  assert.equal(isEvaluationScopedToContext(null, 'jezero', 'auto', 'wp-b-key'), false)
  assert.equal(isComparisonScopedToContext(null, 'jezero', 'auto'), false)

  // 3. App.tsx single-source-of-truth lifting & failure clearing in MissionPlanner.tsx
  const appTsx = readFileSync(new URL('../app/App.tsx', import.meta.url), 'utf8')
  assert.match(appTsx, /const \[plannerDtmKey,\s*setPlannerDtmKey\]/)
  assert.match(appTsx, /const \[plannerComparison,\s*setPlannerComparison\]/)
  assert.match(appTsx, /const handlePlannerDtmKeyChange = useCallback/)
  assert.match(appTsx, /externalSelectedDtmKey=\{plannerDtmKey\}/)
  assert.match(appTsx, /externalComparisonResult=\{plannerComparison\}/)

  const plannerTsx = readFileSync(new URL('./MissionPlanner.tsx', import.meta.url), 'utf8')
  // Failed/starting comparison clears stale results so old rows never pose as current
  const cmpIdx = plannerTsx.indexOf('async function runCompareAlternatives')
  const cmpSlice = plannerTsx.slice(cmpIdx, cmpIdx + 1600)
  assert.match(cmpSlice, /setComparisonResult\(null\)/)
  assert.match(cmpSlice, /setComparisonResult\(res,\s*requestDtmKey\)/)

  // Container-aware responsive tables & explicit mobile Sol chart scroll cue
  const plannerCss = readFileSync(new URL('./mission-planner.css', import.meta.url), 'utf8')
  assert.match(plannerCss, /@container legs-box \(max-width:\s*760px\)/)
  assert.match(plannerCss, /@container compare-box \(max-width:\s*760px\)/)
  const solCss = readFileSync(new URL('./sol-elevation-chart.css', import.meta.url), 'utf8')
  assert.match(solCss, /\.sol-curve-scroll-hint/)
  const solTsx = readFileSync(new URL('./SolElevationChart.tsx', import.meta.url), 'utf8')
  assert.match(solTsx, /sol-curve-scroll-hint/)
})
