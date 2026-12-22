import assert from 'node:assert/strict'
import test from 'node:test'
import { MARS_REGIONS } from '../shared/marsRegions.ts'
import {
  createRequestSequence,
  formatComparisonDtmLabel,
  getBriefingDtmLine,
  getScopedTerrainWindow,
  isAbortError,
  isDtmForRegion,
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
