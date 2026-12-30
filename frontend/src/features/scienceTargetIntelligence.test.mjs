import assert from 'node:assert/strict'
import test from 'node:test'
import { ORDERED_MARS_REGIONS, MARS_REGIONS } from '../shared/marsRegions.ts'
import { EVIDENCE_CATEGORY_LABELS } from '../shared/scientificEvidence.ts'
import {
  AVAILABILITY_STATUS_LABELS,
  FRESHNESS_CLASS_LABELS,
  LICENSE_VERIFICATION_LABELS,
  MARS24_LICENSE_DISCLOSURE,
  RETRIEVAL_STATE_LABELS,
  SCIENTIFIC_ORIGIN_LABELS,
} from '../shared/dataMetadata.ts'
import {
  buildTargetEvidenceRecord,
  buildTargetStacBbox,
  classifyStacProductKind,
  computeCoordinateDistanceOutcome,
  computeDistanceToActiveRoute,
  computeDistanceToCoordinate,
  computeNearestWaypointDistance,
  computeTargetDistanceOutcome,
  createEmptySlot,
  DEFAULT_TARGET_FILTERS,
  DEFAULT_TARGET_STAC_HALF_SPAN_DEG,
  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
  evaluateTargetFootprintRelations,
  filterScienceTargets,
  formatRouteRelationshipHeader,
  isSlotFreshFor,
  matchTargetProductRefs,
  pointInGeoJsonFootprint,
  summarizeFootprintRelations,
  TARGET_CATEGORY_LABELS,
  toGlobeFootprintClassification,
} from './scienceTargetIntelligence.ts'
import { createPlanetocentricCoord, createPlanetodeticCoord, createUnknownCoord } from '../shared/planetaryMath.ts'

const ALL_TARGETS = ORDERED_MARS_REGIONS.flatMap((r) => r.scienceTargets)

test('all 12 curated ScienceTarget records carry valid structured evidence without invented dates or scores', () => {
  assert.equal(ALL_TARGETS.length, 12)
  assert.equal(MARS_REGIONS.jezero.scienceTargets.length, 5)
  assert.equal(MARS_REGIONS.gale.scienceTargets.length, 4)
  assert.equal(MARS_REGIONS['south-polar'].scienceTargets.length, 3)

  for (const region of ORDERED_MARS_REGIONS) {
    for (const target of region.scienceTargets) {
      const ev = target.evidence
      assert.ok(ev, `Missing evidence on ${target.id}`)
      assert.ok(ev.targetCategory in TARGET_CATEGORY_LABELS, `Invalid targetCategory on ${target.id}`)
      assert.ok(ev.evidenceCategory in EVIDENCE_CATEGORY_LABELS, `Invalid evidenceCategory on ${target.id}`)
      assert.ok(ev.supportingProductRefs.length >= 1, `Missing product refs on ${target.id}`)
      assert.ok(ev.observedFacts.length >= 1, `Missing observedFacts on ${target.id}`)
      assert.ok(ev.literatureClaims.length >= 1, `Missing literatureClaims on ${target.id}`)
      assert.ok(ev.externalReferences.length >= 1, `Missing externalReferences on ${target.id}`)
      assert.ok(ev.limitations.length >= 1, `Missing limitations on ${target.id}`)
      assert.ok(ev.missingDataState.length > 0, `Missing missingDataState on ${target.id}`)

      // Honest verification dates: never fabricated
      assert.equal(ev.verificationDate, null, `Unexpected fabricated verificationDate on ${target.id}`)
      assert.equal(ev.dateVerified, false, `Unexpected dateVerified=true on ${target.id}`)

      // Zero fabricated scores / confidence numbers
      const rawKeys = Object.keys(ev).join(' ').toLowerCase()
      assert.doesNotMatch(rawKeys, /score|confidence|rating|priority|safety/)

      // Canonical ScientificEvidenceRecord projection succeeds
      const rec = buildTargetEvidenceRecord(target, region.name)
      assert.equal(rec.category, ev.evidenceCategory)
      assert.equal(rec.date_verified, false)
      assert.equal(rec.date_value, null)
      assert.equal(rec.missing_data_state, ev.missingDataState)
    }
  }
})

test('candidate targets preserve epistemic honesty (no observed-mineralogy claims)', () => {
  const jezRim = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-rim-carbonate')
  const galeSulf = MARS_REGIONS.gale.scienceTargets.find((t) => t.id === 'gale-mount-sharp-sulfate')
  const spEdge = MARS_REGIONS['south-polar'].scienceTargets.find((t) => t.id === 'sp-perimeter-candidate')

  assert.equal(jezRim?.evidence.evidenceCategory, 'unavailable')
  assert.match(jezRim?.evidence.limitations.join(' ') ?? '', /CRISM.*NOT ingested/i)
  assert.equal(galeSulf?.evidence.evidenceCategory, 'unavailable')
  assert.equal(spEdge?.evidence.evidenceCategory, 'unavailable')
  assert.equal(spEdge?.evidence.targetCategory, 'coverage_boundary')
})

test('filterScienceTargets filters by query, category, evidence category, and route membership', () => {
  const jez = MARS_REGIONS.jezero.scienceTargets
  const wps = [
    { label: 'Three Forks', latDeg: 18.498, lonDeg: 77.402, targetId: 'jez-three-forks' },
    { label: 'Bright Angel', latDeg: 18.514, lonDeg: 77.362, targetId: 'jez-neretva-bright-angel' },
  ]

  assert.equal(filterScienceTargets(jez, {}, wps).length, 5)
  assert.equal(filterScienceTargets(jez, { observationFilter: 'candidate' }, wps).length, 1)
  assert.equal(filterScienceTargets(jez, { observationFilter: 'observed' }, wps).length, 4)
  assert.equal(filterScienceTargets(jez, { observationFilter: 'in_route' }, wps).length, 2)
  assert.equal(filterScienceTargets(jez, { targetCategory: 'dtm_validation' }, wps)[0]?.id, 'jez-belva-scarp')
  assert.equal(filterScienceTargets(jez, { evidenceCategory: 'unavailable' }, wps)[0]?.id, 'jez-rim-carbonate')
  assert.equal(filterScienceTargets(jez, { query: 'neretva' }, wps)[0]?.id, 'jez-neretva-bright-angel')
  assert.equal(filterScienceTargets(jez, { query: 'nonexistent-xyz' }, wps).length, 0)
})

test('geodesic distances handle empty routes, Jezero, Gale, South Polar, and antimeridian crossing', () => {
  const jezTf = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-three-forks')
  const spCenter = MARS_REGIONS['south-polar'].scienceTargets.find((t) => t.id === 'sp-dtepd-center')
  const spEdge = MARS_REGIONS['south-polar'].scienceTargets.find((t) => t.id === 'sp-perimeter-candidate')

  assert.equal(computeNearestWaypointDistance(jezTf, []), null)
  assert.equal(computeDistanceToActiveRoute(jezTf, []), null)
  assert.equal(computeDistanceToCoordinate(jezTf, null), null)

  // Distance between Three Forks and Butler Site in Jezero (~4.3 km on Mars)
  const jezButler = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-butler-site')
  const distJez = computeDistanceToCoordinate(jezTf, jezButler)
  assert.ok(distJez !== null && distJez > 4000 && distJez < 5000, `Expected ~4.3 km, got ${distJez}`)

  // South Polar DTEPD center to out-of-coverage edge (~7 km)
  const distPolar = computeDistanceToCoordinate(spCenter, spEdge)
  assert.ok(distPolar !== null && distPolar > 4000 && distPolar < 10000, `Expected polar distance, got ${distPolar}`)

  // Antimeridian crossing: 179.9° E to -179.9° E at equator is ~11.8 km on Mars, NOT ~21,000 km
  const antiDist = computeDistanceToActiveRoute(
    { id: 'anti-target', latDeg: 0, lonDeg: 179.95 },
    [
      { label: 'West', latDeg: 0, lonDeg: 179.9 },
      { label: 'East', latDeg: 0, lonDeg: -179.9 },
    ],
  )
  assert.ok(antiDist !== null && antiDist.distanceToRouteMeters < 100, `Expected point near antimeridian arc, got ${antiDist?.distanceToRouteMeters}`)
  assert.equal(antiDist.nearestLegIndex, 1)

  // Target linked to waypoint reports inActiveRoute=true and ~0 m
  const exactRoute = computeDistanceToActiveRoute(jezTf, [
    { label: 'Three Forks', latDeg: jezTf.latDeg, lonDeg: jezTf.lonDeg, targetId: jezTf.id },
  ])
  assert.equal(exactRoute?.inActiveRoute, true)
  assert.equal(exactRoute?.distanceToRouteMeters, 0)
})

test('buildTargetStacBbox handles polar latitude widening and antimeridian wrap', () => {
  const antiBox = buildTargetStacBbox({ latDeg: 0, lonDeg: 179.98 }, 0.1)
  assert.equal(antiBox.wrapAntimeridian, true)

  const polarBox = buildTargetStacBbox({ latDeg: -87.9, lonDeg: -114.5 }, 0.08)
  const [minLon, minLat, maxLon, maxLat] = polarBox.bounds
  assert.ok(minLat >= -90 && maxLat <= 90)
  // Longitude span widened near South Pole relative to equator
  const lonSpan = maxLon >= minLon ? maxLon - minLon : 360 - minLon + maxLon
  assert.ok(lonSpan > 1.0, `Expected widened polar lon span, got ${lonSpan}`)
})

test('pointInGeoJsonFootprint validates Polygon, MultiPolygon, holes, antimeridian, and rejects missing geometry', () => {
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.6, 18.4],
        [77.6, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }
  assert.equal(pointInGeoJsonFootprint(18.5, 77.45, poly), 'inside')
  assert.equal(pointInGeoJsonFootprint(18.7, 77.45, poly), 'outside')
  assert.equal(pointInGeoJsonFootprint(18.5, 77.45, null), 'unknown')
  assert.equal(pointInGeoJsonFootprint(18.5, 77.45, { type: 'Point', coordinates: [77.45, 18.5] }), 'unknown')

  const withHole = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [
        [4, 4],
        [6, 4],
        [6, 6],
        [4, 6],
        [4, 4],
      ],
    ],
  }
  assert.equal(pointInGeoJsonFootprint(2, 2, withHole), 'inside')
  assert.equal(pointInGeoJsonFootprint(5, 5, withHole), 'outside')

  const antiPoly = {
    type: 'Polygon',
    coordinates: [
      [
        [179, -1],
        [-179, -1],
        [-179, 1],
        [179, 1],
        [179, -1],
      ],
    ],
  }
  assert.equal(pointInGeoJsonFootprint(0, 179.5, antiPoly), 'inside')
  assert.equal(pointInGeoJsonFootprint(0, -179.5, antiPoly), 'inside')
  assert.equal(pointInGeoJsonFootprint(0, 170, antiPoly), 'outside')

  const rel = evaluateTargetFootprintRelations(
    { latDeg: 18.5, lonDeg: 77.45 },
    [
      { item_id: 'A', collection: 'mro_hirise_socet_dtms', footprint: poly, resolution_m: 1.02 },
      { item_id: 'B', collection: 'mro_ctx_controlled_usgs_dtms', footprint: null, resolution_m: 20 },
    ],
  )
  assert.equal(rel[0].state, 'inside')
  assert.equal(rel[1].state, 'unknown')
})

test('matchTargetProductRefs distinguishes error, unavailable, partial, matched, and unmatched', () => {
  const target = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-three-forks')

  // Error MUST NOT be interpreted as unmatched / zero observations
  const onErr = matchTargetProductRefs(target, null, 'error')
  assert.equal(onErr.overallState, 'unavailable')
  assert.match(onErr.caveat, /must NOT be treated as absence/i)

  const onIdle = matchTargetProductRefs(target, null, 'idle')
  assert.equal(onIdle.overallState, 'unavailable')

  const containingPoly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.5, 18.4],
        [77.5, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }
  const matched = matchTargetProductRefs(
    target,
    [
      {
        item_id: 'DTEEC_002387_1985_003798_1985_A01',
        collection: 'mro_hirise_socet_dtms',
        resolution_m: 1.02,
        footprint: containingPoly,
      },
    ],
    'success',
  )
  assert.equal(matched.overallState, 'matched')
  assert.equal(matched.matchedCount, 1)

  const unmatched = matchTargetProductRefs(
    target,
    [{ item_id: 'OTHER_ITEM', collection: 'mro_hirise_socet_dtms' }],
    'success',
  )
  assert.equal(unmatched.overallState, 'unmatched')
  assert.equal(unmatched.unmatchedCount, 1)

  const partial = matchTargetProductRefs(target, [], 'partial')
  assert.equal(partial.overallState, 'partial')
})

test('P2-1 optical-only products never increase DTM footprint counts', () => {
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.6, 18.4],
        [77.6, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }
  const rels = evaluateTargetFootprintRelations({ latDeg: 18.5, lonDeg: 77.45 }, [
    { item_id: 'OPT_1', collection: 'mro_hirise_uncontrolled_observations', product_kind: 'optical_observation', has_dtm_asset: false, footprint: poly, resolution_m: 0.25 },
    { item_id: 'OPT_2', collection: 'mro_hirise_uncontrolled_observations', product_kind: 'optical_observation', has_dtm_asset: false, footprint: null, resolution_m: 0.25 },
    { item_id: 'DTM_1', collection: 'mro_hirise_socet_dtms', product_kind: 'dtm', has_dtm_asset: true, footprint: poly, resolution_m: 1.02 },
  ])
  const summary = summarizeFootprintRelations(rels)
  assert.equal(summary.dtm.total, 1)
  assert.equal(summary.dtm.inside, 1)
  assert.equal(summary.optical.total, 2)
  assert.equal(summary.optical.inside, 1)
  assert.equal(summary.optical.unknown, 1)

  const opticalOnly = summarizeFootprintRelations(rels.filter((r) => r.productKind === 'optical_observation'))
  assert.equal(opticalOnly.dtm.total, 0)
  assert.equal(opticalOnly.dtm.inside, 0)
  assert.equal(opticalOnly.unknown.total, 0)
})

test('P2-1 fail-closed classifyStacProductKind and aggregation reject missing, unsupported, and conflicting metadata', () => {
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.6, 18.4],
        [77.6, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }

  // Confirmed valid classifications (existing backend contract)
  assert.equal(classifyStacProductKind({ has_dtm_asset: true, product_kind: 'dtm' }), 'dtm')
  assert.equal(classifyStacProductKind({ has_dtm_asset: false, product_kind: 'optical_observation' }), 'optical_observation')
  // Missing has_dtm_asset with valid optical product_kind still establishes optical observation
  assert.equal(classifyStacProductKind({ product_kind: 'optical_observation' }), 'optical_observation')

  // Missing, unsupported, and conflicting metadata MUST return 'unknown'
  assert.equal(classifyStacProductKind({ product_kind: 'dtm' }), 'unknown')
  assert.equal(classifyStacProductKind({ has_dtm_asset: true }), 'unknown')
  assert.equal(classifyStacProductKind({ has_dtm_asset: false }), 'unknown')
  assert.equal(classifyStacProductKind({}), 'unknown')
  assert.equal(classifyStacProductKind({ product_kind: 'spectral_cube' }), 'unknown')
  assert.equal(classifyStacProductKind({ has_dtm_asset: false, product_kind: 'dtm' }), 'unknown')
  assert.equal(classifyStacProductKind({ has_dtm_asset: true, product_kind: 'optical_observation' }), 'unknown')

  // Aggregation path: unknown & optical items MUST NOT increment confirmed DTM counts
  const rels = evaluateTargetFootprintRelations({ latDeg: 18.5, lonDeg: 77.45 }, [
    { item_id: 'VALID_DTM', collection: 'mro_hirise_socet_dtms', has_dtm_asset: true, product_kind: 'dtm', footprint: poly },
    { item_id: 'VALID_OPT', collection: 'mro_hirise_uncontrolled_observations', has_dtm_asset: false, product_kind: 'optical_observation', footprint: poly },
    { item_id: 'MISS_BOTH', collection: 'mro_hirise_socet_dtms', footprint: poly },
    { item_id: 'MISS_FLAG', collection: 'mro_hirise_socet_dtms', product_kind: 'dtm', footprint: poly },
    { item_id: 'MISS_KIND', collection: 'mro_hirise_socet_dtms', has_dtm_asset: true, footprint: poly },
    { item_id: 'UNSUPPORTED', collection: 'mro_hirise_socet_dtms', product_kind: 'spectral_cube', footprint: poly },
    { item_id: 'CONFLICT_A', collection: 'mro_hirise_socet_dtms', has_dtm_asset: false, product_kind: 'dtm', footprint: poly },
    { item_id: 'CONFLICT_B', collection: 'mro_hirise_uncontrolled_observations', has_dtm_asset: true, product_kind: 'optical_observation', footprint: poly },
  ])
  const summary = summarizeFootprintRelations(rels)
  assert.equal(summary.dtm.total, 1)
  assert.equal(summary.dtm.inside, 1)
  assert.equal(summary.optical.total, 1)
  assert.equal(summary.optical.inside, 1)
  assert.equal(summary.unknown.total, 6)
  assert.equal(summary.unknown.inside, 6)

  // Unknown notes preserve distinction between unknown metadata and absent elevation data
  const missBothRel = rels.find((r) => r.itemId === 'MISS_BOTH')
  assert.equal(missBothRel?.productKind, 'unknown')
  assert.match(missBothRel?.note ?? '', /elevation capability is unknown/i)
})

test('P2-2 collection-only STAC references require GeoJSON point containment for matched status', () => {
  const jezRim = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-rim-carbonate')
  const insidePoly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.2, 18.45],
        [77.4, 18.45],
        [77.4, 18.65],
        [77.2, 18.65],
        [77.2, 18.45],
      ],
    ],
  }
  const outsidePoly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.5, 18.45],
        [77.7, 18.45],
        [77.7, 18.65],
        [77.5, 18.65],
        [77.5, 18.45],
      ],
    ],
  }

  const hitInside = matchTargetProductRefs(
    jezRim,
    [{ item_id: 'CTX_IN', collection: 'mro_ctx_controlled_usgs_dtms', footprint: insidePoly }],
    'success',
  )
  const colRowIn = hitInside.results.find((r) => r.ref.collection === 'mro_ctx_controlled_usgs_dtms')
  assert.equal(colRowIn?.state, 'matched')
  assert.equal(colRowIn?.containmentState, 'inside')

  const hitOutside = matchTargetProductRefs(
    jezRim,
    [{ item_id: 'CTX_OUT', collection: 'mro_ctx_controlled_usgs_dtms', footprint: outsidePoly }],
    'success',
  )
  const colRowOut = hitOutside.results.find((r) => r.ref.collection === 'mro_ctx_controlled_usgs_dtms')
  assert.equal(colRowOut?.state, 'unmatched')
  assert.equal(colRowOut?.containmentState, 'outside')
  assert.equal(hitOutside.matchedCount, 0)

  const hitUnknown = matchTargetProductRefs(
    jezRim,
    [{ item_id: 'CTX_NO_GEOM', collection: 'mro_ctx_controlled_usgs_dtms', footprint: null }],
    'success',
  )
  const colRowUnk = hitUnknown.results.find((r) => r.ref.collection === 'mro_ctx_controlled_usgs_dtms')
  assert.equal(colRowUnk?.state, 'partial')
  assert.equal(colRowUnk?.containmentState, 'unknown')
  assert.equal(hitUnknown.overallState, 'partial')

  const hitTrunc = matchTargetProductRefs(
    jezRim,
    [{ item_id: 'CTX_OUT', collection: 'mro_ctx_controlled_usgs_dtms', footprint: outsidePoly }],
    'partial',
  )
  const colRowTrunc = hitTrunc.results.find((r) => r.ref.collection === 'mro_ctx_controlled_usgs_dtms')
  assert.equal(colRowTrunc?.state, 'partial')
  assert.equal(colRowTrunc?.containmentState, 'outside')
})

test('P2-3 default target filters reset all 4 filter fields on region change', () => {
  assert.deepEqual(DEFAULT_TARGET_FILTERS, {
    query: '',
    targetCategory: 'all',
    evidenceCategory: 'all',
    observationFilter: 'all',
  })
})

test('P2-4 observedFacts never contain missing-CRISM or missing-spectral-cube platform-absence statements', () => {
  for (const target of ALL_TARGETS) {
    for (const fact of target.evidence.observedFacts) {
      assert.doesNotMatch(
        fact,
        /\bno\s+(crism|sulfate|mineralogical|spectral)\b.*ingested/i,
        `Platform-absence statement found in observedFacts of ${target.id}: ${fact}`,
      )
    }
  }
})

test('P3-2 duplicate item_id across different collections matches only the intended collection', () => {
  const target = MARS_REGIONS.jezero.scienceTargets.find((t) => t.id === 'jez-three-forks')
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.5, 18.4],
        [77.5, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }
  const wrongCollectionOnly = matchTargetProductRefs(
    target,
    [{ item_id: 'DTEEC_002387_1985_003798_1985_A01', collection: 'mro_ctx_controlled_usgs_dtms', footprint: poly }],
    'success',
  )
  const refRow = wrongCollectionOnly.results.find((r) => r.ref.itemId === 'DTEEC_002387_1985_003798_1985_A01')
  assert.equal(refRow?.state, 'unmatched')
  assert.equal(refRow?.matchedItem, null)

  const bothCollections = matchTargetProductRefs(
    target,
    [
      { item_id: 'DTEEC_002387_1985_003798_1985_A01', collection: 'mro_ctx_controlled_usgs_dtms', footprint: poly },
      { item_id: 'DTEEC_002387_1985_003798_1985_A01', collection: 'mro_hirise_socet_dtms', footprint: poly },
    ],
    'success',
  )
  const exactRow = bothCollections.results.find((r) => r.ref.itemId === 'DTEEC_002387_1985_003798_1985_A01')
  assert.equal(exactRow?.state, 'matched')
  assert.equal(exactRow?.matchedItem?.collection, 'mro_hirise_socet_dtms')
})

test('P3-3 buildTargetStacBbox validates non-finite and non-positive halfSpanLatDeg', () => {
  const target = { latDeg: 18.498, lonDeg: 77.402 }
  const expected = buildTargetStacBbox(target, DEFAULT_TARGET_STAC_HALF_SPAN_DEG)
  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -2]) {
    const res = buildTargetStacBbox(target, invalid)
    assert.deepEqual(res, expected, `Invalid halfSpanLatDeg=${invalid} should fall back to default`)
    assert.ok(res.bounds.every(Number.isFinite))
  }
})

test('P3-4 distanceToRouteMeters never exceeds nearestWaypoint.distanceMeters across vertex/leg/polar/antimeridian routes', () => {
  const single = computeDistanceToActiveRoute(
    { id: 't1', latDeg: 18.5, lonDeg: 77.4 },
    [{ label: 'Only', latDeg: 18.498, lonDeg: 77.402 }],
  )
  assert.equal(single?.nearestLegIndex, null)
  assert.equal(single?.distanceToRouteMeters, single?.nearestWaypoint.distanceMeters)

  const beyondStart = computeDistanceToActiveRoute(
    { id: 't2', latDeg: 18.4, lonDeg: 77.4 },
    [
      { label: 'A', latDeg: 18.5, lonDeg: 77.4 },
      { label: 'B', latDeg: 18.6, lonDeg: 77.4 },
    ],
  )
  assert.ok(beyondStart !== null)
  assert.ok(beyondStart.distanceToRouteMeters <= beyondStart.nearestWaypoint.distanceMeters)
  assert.equal(beyondStart.nearestLegIndex, null)

  const besideLeg = computeDistanceToActiveRoute(
    { id: 't3', latDeg: 0.05, lonDeg: 179.95 },
    [
      { label: 'West', latDeg: 0, lonDeg: 179.8 },
      { label: 'East', latDeg: 0, lonDeg: -179.8 },
    ],
  )
  assert.ok(besideLeg !== null)
  assert.ok(besideLeg.distanceToRouteMeters < besideLeg.nearestWaypoint.distanceMeters)
  assert.equal(besideLeg.nearestLegIndex, 1)

  const polar = computeDistanceToActiveRoute(
    { id: 't4', latDeg: -87.82, lonDeg: -112.1 },
    [
      { label: 'P1', latDeg: -87.9, lonDeg: -114.5 },
      { label: 'P2', latDeg: -87.875, lonDeg: -113.85 },
      { label: 'P3', latDeg: -87.86, lonDeg: -113.2 },
    ],
  )
  assert.ok(polar !== null)
  assert.ok(polar.distanceToRouteMeters <= polar.nearestWaypoint.distanceMeters)
})

test('correlation slot freshness isolates target and region switches', () => {
  const empty = createEmptySlot()
  assert.equal(isSlotFreshFor(empty, 'jez-three-forks', 'jezero'), false)

  const fresh = {
    status: 'success',
    data: { ok: true },
    error: null,
    targetId: 'jez-three-forks',
    regionId: 'jezero',
    requestSeq: 2,
    fetchedAt: '2026-12-24T00:00:00Z',
  }
  assert.equal(isSlotFreshFor(fresh, 'jez-three-forks', 'jezero'), true)
  assert.equal(isSlotFreshFor(fresh, 'jez-belva-scarp', 'jezero'), false)
  assert.equal(isSlotFreshFor(fresh, 'jez-three-forks', 'gale'), false)
  assert.equal(isSlotFreshFor({ ...fresh, status: 'stale' }, 'jez-three-forks', 'jezero'), false)
})

test('G4-A.3 fail-closed classifier separates thermal_mosaic from DTM and optical observations', () => {
  assert.equal(classifyStacProductKind({ product_kind: 'thermal_mosaic', has_dtm_asset: false }), 'thermal_mosaic')
  assert.equal(classifyStacProductKind({ product_kind: 'thermal_mosaic' }), 'thermal_mosaic')
  assert.deepEqual(toGlobeFootprintClassification({ product_kind: 'thermal_mosaic', has_dtm_asset: false }), {
    productKind: 'thermal_mosaic',
    isDtm: false,
  })
  // Conflicting metadata (thermal mosaic claiming DTM asset) must fail closed to unknown
  assert.equal(classifyStacProductKind({ product_kind: 'thermal_mosaic', has_dtm_asset: true }), 'unknown')
  assert.deepEqual(toGlobeFootprintClassification({ product_kind: 'thermal_mosaic', has_dtm_asset: true }), {
    productKind: 'unknown',
    isDtm: false,
  })

  // Existing EvidenceCategory count (9) preserved alongside 5-axis metadata labels
  assert.equal(Object.keys(EVIDENCE_CATEGORY_LABELS).length, 9)
  assert.equal(Object.keys(FRESHNESS_CLASS_LABELS).length, 6)
  assert.equal(Object.keys(SCIENTIFIC_ORIGIN_LABELS).length, 5)
  assert.equal(Object.keys(AVAILABILITY_STATUS_LABELS).length, 4)
  assert.equal(Object.keys(RETRIEVAL_STATE_LABELS).length, 4)
  assert.equal(Object.keys(LICENSE_VERIFICATION_LABELS).length, 4)
  assert.match(MARS24_LICENSE_DISCLOSURE, /Not stated/i)
  assert.match(MARS24_LICENSE_DISCLOSURE, /MIT/i)

  // M-1: evaluateTargetFootprintRelations & summarizeFootprintRelations treat thermal_mosaic explicitly
  const poly = {
    type: 'Polygon',
    coordinates: [
      [
        [77.3, 18.4],
        [77.6, 18.4],
        [77.6, 18.6],
        [77.3, 18.6],
        [77.3, 18.4],
      ],
    ],
  }
  const rels = evaluateTargetFootprintRelations({ latDeg: 18.5, lonDeg: 77.45 }, [
    { item_id: 'THEMIS_1', collection: 'mo_themis_controlled_mosaics', product_kind: 'thermal_mosaic', has_dtm_asset: false, footprint: poly, resolution_m: 100 },
    { item_id: 'CONFLICT_T', collection: 'mo_themis_controlled_mosaics', product_kind: 'thermal_mosaic', has_dtm_asset: true, footprint: poly, resolution_m: 100 },
    { item_id: 'DTM_1', collection: 'mro_hirise_socet_dtms', product_kind: 'dtm', has_dtm_asset: true, footprint: poly, resolution_m: 1.02 },
  ])
  assert.match(rels[0].note, /Thermal mosaic/i)
  assert.match(rels[0].note, /not quantitative surface temperature/i)
  assert.match(rels[0].note, /does not contain elevation data/i)
  const summary = summarizeFootprintRelations(rels)
  assert.equal(summary.thermal.total, 1)
  assert.equal(summary.thermal.inside, 1)
  assert.equal(summary.dtm.total, 1)
  assert.equal(summary.unknown.total, 1)
})

test('G4-A TargetDistanceOutcome blocks unknown and mixed verified/unknown coordinates', () => {
  const ocTarget = {
    id: 't-oc',
    latDeg: 18.4446,
    lonDeg: 77.4509,
    coordinate: createPlanetocentricCoord({ latDeg: 18.4446, lonDeg: 77.4509, sourceId: 't-oc' }),
  }
  const odWp = {
    label: 'WP-OD',
    latDeg: 18.6486,
    lonDeg: 77.4509,
    coordinate: createPlanetodeticCoord({ latDeg: 18.6486, lonDeg: 77.4509, sourceId: 'wp-od' }),
  }
  const unkTarget = {
    id: 't-unk',
    latDeg: 18.4446,
    lonDeg: 77.4509,
    coordinate: createUnknownCoord({ latDeg: 18.4446, lonDeg: 77.4509, sourceId: 't-unk' }),
  }
  const unkWp = {
    label: 'WP-UNK',
    latDeg: 18.498,
    lonDeg: 77.402,
    coordinate: createUnknownCoord({ latDeg: 18.498, lonDeg: 77.402, sourceId: 'wp-unk' }),
  }

  // Verified mixed (planetocentric target + planetodetic waypoint) succeeds
  const ok = computeTargetDistanceOutcome(ocTarget, [odWp])
  assert.equal(ok.status, 'ok')
  assert.equal(ok.distanceVerifiedConvention, true)
  assert.ok(ok.result.distanceToRouteMeters >= 0)

  // Unknown target blocked
  const blockedTarget = computeTargetDistanceOutcome(unkTarget, [odWp])
  assert.equal(blockedTarget.status, 'unavailable_unverified_convention')
  assert.equal(blockedTarget.reason, DISTANCE_UNAVAILABLE_UNVERIFIED_MSG)
  assert.equal(blockedTarget.result, null)

  // Mixed verified + unknown waypoint blocked (never computes partial nearest waypoint)
  const blockedMix = computeTargetDistanceOutcome(ocTarget, [odWp, unkWp])
  assert.equal(blockedMix.status, 'unavailable_unverified_convention')
  assert.equal(blockedMix.reason, DISTANCE_UNAVAILABLE_UNVERIFIED_MSG)

  // Coordinate-to-coordinate guard (unknown target, untagged target, untagged cursor, verified pair)
  assert.equal(computeCoordinateDistanceOutcome(ocTarget, unkTarget).status, 'unavailable_unverified_convention')
  assert.equal(computeCoordinateDistanceOutcome(ocTarget, { coordinate: null }).status, 'unavailable_unverified_convention')
  assert.equal(computeCoordinateDistanceOutcome({ coordinate: null }, ocTarget).status, 'unavailable_unverified_convention')
  assert.equal(computeCoordinateDistanceOutcome(ocTarget, null).status, 'unavailable_missing_coord')
  assert.equal(computeCoordinateDistanceOutcome(ocTarget, odWp).status, 'ok')
  // Untagged target/waypoint strictly blocked by computeTargetDistanceOutcome
  assert.equal(
    computeTargetDistanceOutcome({ id: 'untagged', latDeg: 18.4, lonDeg: 77.4 }, [{ label: 'W', latDeg: 18.5, lonDeg: 77.5 }]).status,
    'unavailable_unverified_convention',
  )
  assert.equal(
    computeTargetDistanceOutcome(ocTarget, [{ label: 'W', latDeg: 18.5, lonDeg: 77.5 }]).status,
    'unavailable_unverified_convention',
  )
})

test('H-3c formatRouteRelationshipHeader preserves tri-state route-link semantics', () => {
  const ocTarget = {
    id: 't-oc',
    latDeg: 18.4446,
    lonDeg: 77.4509,
    coordinate: createPlanetocentricCoord({ latDeg: 18.4446, lonDeg: 77.4509, sourceId: 't-oc' }),
  }
  const linkedWp = {
    label: 'WP-LINK',
    latDeg: 18.4446,
    lonDeg: 77.4509,
    targetId: 't-oc',
    coordinate: createPlanetocentricCoord({ latDeg: 18.4446, lonDeg: 77.4509, sourceId: 'wp-link' }),
  }
  const otherWp = {
    label: 'WP-OTHER',
    latDeg: 18.6486,
    lonDeg: 77.4509,
    coordinate: createPlanetodeticCoord({ latDeg: 18.6486, lonDeg: 77.4509, sourceId: 'wp-other' }),
  }
  const untaggedTarget = { id: 't-untagged', latDeg: 18.4446, lonDeg: 77.4509 }
  const unkTarget = {
    id: 't-unk',
    latDeg: 18.4446,
    lonDeg: 77.4509,
    coordinate: createUnknownCoord({ latDeg: 18.4446, lonDeg: 77.4509, sourceId: 't-unk' }),
  }

  assert.equal(formatRouteRelationshipHeader(computeTargetDistanceOutcome(ocTarget, [linkedWp])), 'Linked waypoint')
  assert.equal(formatRouteRelationshipHeader(computeTargetDistanceOutcome(ocTarget, [otherWp])), 'Reference target')
  assert.equal(formatRouteRelationshipHeader(computeTargetDistanceOutcome(ocTarget, [])), 'No active route')
  assert.equal(
    formatRouteRelationshipHeader(computeTargetDistanceOutcome(untaggedTarget, [otherWp])),
    'Route link unverified',
  )
  assert.equal(
    formatRouteRelationshipHeader(computeTargetDistanceOutcome(unkTarget, [otherWp])),
    'Route link unverified',
  )
  // F5: malformed, null, undefined, and unknown outcomes must fail closed to 'Route link unverified'
  assert.equal(formatRouteRelationshipHeader({ status: 'ok' }), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader({ status: 'ok', result: {} }), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader({ status: 'ok', result: { inActiveRoute: null } }), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader({ status: 'ok', result: { inActiveRoute: 'false' } }), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader({ status: 'unknown_variant' }), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader(null), 'Route link unverified')
  assert.equal(formatRouteRelationshipHeader(undefined), 'Route link unverified')
})
