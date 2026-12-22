import assert from 'node:assert/strict'
import test from 'node:test'
import { CATEGORY_META, getMarsRegionById, MARS_REGIONS, ORDERED_MARS_REGIONS } from './marsRegions.ts'

test('multi-region registry defines Jezero primary, Gale, and South Polar with honest gaps', () => {
  assert.equal(ORDERED_MARS_REGIONS.length, 3)
  assert.equal(ORDERED_MARS_REGIONS[0].id, 'jezero')
  assert.equal(MARS_REGIONS.jezero.role, 'PRIMARY DEMONSTRATION MISSION')

  for (const region of ORDERED_MARS_REGIONS) {
    assert.ok(region.primaryDtm.itemId.length > 0)
    assert.ok(region.scienceTargets.length >= 3)
    assert.ok(region.routeAlternatives.length >= 2)
    assert.ok(region.environmentProfile.factors.length >= 5)
    for (const cat of Object.keys(CATEGORY_META)) {
      assert.ok(Array.isArray(region.categories[cat]) && region.categories[cat].length >= 1)
    }
  }

  // Jezero default must align with production-verified DTEEC_002387 and expose CTX as explicitly lower-res alternative
  assert.equal(MARS_REGIONS.jezero.primaryDtm.itemId, 'DTEEC_002387_1985_003798_1985_A01')
  assert.equal(MARS_REGIONS.jezero.primaryDtm.collection, 'mro_hirise_socet_dtms')
  const ctxAlt = MARS_REGIONS.jezero.alternateDtms?.find(
    (d) => d.itemId === 'J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W',
  )
  assert.ok(ctxAlt, 'Jezero must keep CTX alternative DTM registered')
  assert.equal(ctxAlt.collection, 'mro_ctx_controlled_usgs_dtms')
  assert.match(ctxAlt.label.toLowerCase(), /lower resolution|coarser/)
  assert.deepEqual(
    MARS_REGIONS.jezero.routeAlternatives[0].waypoints.map((w) => w.targetId),
    ['jez-butler-site', 'jez-three-forks', 'jez-neretva-bright-angel'],
  )

  // Hygiene fix: jez-hirise-mosaic must link siteMosaicId jez_hirise (not global CTX)
  const jezHirise = MARS_REGIONS.jezero.categories.optical.find((c) => c.id === 'jez-hirise-mosaic')
  assert.equal(jezHirise?.siteMosaicId, 'jez_hirise')
  assert.equal(jezHirise?.basemapId, undefined)

  // Jezero & Gale register verified THEMIS Night IR; South Polar marks both Day and Night IR unavailable
  assert.equal(
    MARS_REGIONS.jezero.categories.thermal.some((item) => item.basemapId === 'themis_night_ir' && item.status === 'available'),
    true,
  )
  assert.equal(
    MARS_REGIONS.gale.categories.thermal.some((item) => item.basemapId === 'themis_night_ir' && item.status === 'available'),
    true,
  )
  assert.equal(
    MARS_REGIONS['south-polar'].categories.thermal.filter((item) => item.status === 'unavailable').length >= 2,
    true,
  )

  // South Polar must explicitly declare THEMIS IR and CTX DTM unavailability
  assert.equal(
    MARS_REGIONS['south-polar'].categories.thermal.some((item) => item.status === 'unavailable'),
    true,
  )
  assert.equal(
    MARS_REGIONS['south-polar'].categories.topographic.some((item) => item.status === 'unavailable'),
    true,
  )

  // Thermal category metadata covers both daytime and nighttime IR, not live telemetry
  assert.match(CATEGORY_META.thermal.description, /daytime/i)
  assert.match(CATEGORY_META.thermal.description, /nighttime/i)
  assert.match(CATEGORY_META.thermal.description, /not live temperature/i)

  // Jezero Route B summary distinguishes manual CTX reference from dynamic STAC discovery
  const routeB = MARS_REGIONS.jezero.routeAlternatives[1]
  assert.match(routeB.summary, /manual CTX reference/i)
  assert.match(routeB.summary, /J10_048842/)
  assert.match(routeB.summary, /does not guarantee/i)

  assert.equal(getMarsRegionById('unknown-region').id, 'jezero')
})
