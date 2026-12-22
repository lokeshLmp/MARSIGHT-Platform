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

  // South Polar must explicitly declare THEMIS IR and CTX DTM unavailability
  assert.equal(
    MARS_REGIONS['south-polar'].categories.thermal.some((item) => item.status === 'unavailable'),
    true,
  )
  assert.equal(
    MARS_REGIONS['south-polar'].categories.topographic.some((item) => item.status === 'unavailable'),
    true,
  )

  assert.equal(getMarsRegionById('unknown-region').id, 'jezero')
})
