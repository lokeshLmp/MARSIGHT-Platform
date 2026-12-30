import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildTerrainExplanationProfileInput,
  formatStacDataConfidenceLabel,
} from './missionState.ts'
import {
  classifyStacProductKind,
  toGlobeFootprintClassification,
} from './scienceTargetIntelligence.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('App gates STAC readiness labels strictly on stac_configured and preserves route GeoJSON footprints', () => {
  const app = read('../app/App.tsx')
  assert.match(app, /const stacReady = Boolean\(health\?\.datasets\?\.stac_configured\)/)
  assert.match(app, /stacReady \? 'STAC ready' : 'STAC unconfigured'/)
  assert.match(app, /connectivity\.phase === 'online' && stacReady/)
  assert.doesNotMatch(app, /has_dtm_asset\s*!==\s*false/)

  const routeFnStart = app.indexOf('const handleViewRouteOnGlobe =')
  const routeFnEnd = app.indexOf('const handleShowDatasetOnGlobe =', routeFnStart)
  assert.ok(routeFnStart > -1 && routeFnEnd > routeFnStart)
  const routeFn = app.slice(routeFnStart, routeFnEnd)
  assert.match(routeFn, /footprint: item\.footprint,/)
  assert.match(routeFn, /\.\.\.toGlobeFootprintClassification\(item\),/)
  assert.doesNotMatch(routeFn, /has_dtm_asset\s*!==\s*false/)

  const datasetFnStart = app.indexOf('const handleShowDatasetOnGlobe =')
  const datasetFnEnd = app.indexOf('setView(\'map\')', datasetFnStart)
  assert.ok(datasetFnStart > -1 && datasetFnEnd > datasetFnStart)
  const datasetFn = app.slice(datasetFnStart, datasetFnEnd)
  assert.match(datasetFn, /footprint: item\.footprint,/)
  assert.match(datasetFn, /\.\.\.toGlobeFootprintClassification\(item\),/)
  assert.doesNotMatch(datasetFn, /has_dtm_asset\s*!==\s*false/)

  // MarsIntelligencePanel publishFootprints & local helper must also fail closed
  const panel = read('./MarsIntelligencePanel.tsx')
  assert.doesNotMatch(panel, /has_dtm_asset\s*!==\s*false/)
  assert.match(panel, /function isDtmProduct\(item: DatasetItem\): boolean \{\s*return classifyStacProductKind\(item\) === 'dtm'/)
  const publishStart = panel.indexOf('const publishFootprints =')
  const publishEnd = panel.indexOf('onFootprintsDiscovered(fps)', publishStart)
  assert.ok(publishStart > -1 && publishEnd > publishStart)
  const publishFn = panel.slice(publishStart, publishEnd)
  assert.match(publishFn, /\.\.\.toGlobeFootprintClassification\(item\),/)
  assert.match(panel, /THERMAL MOSAIC FOOTPRINT \(NO DTM\)/)
  assert.match(panel, /UNCLASSIFIED STAC FOOTPRINT/)
  assert.match(panel, /productKind === 'dtm'[\s\S]*?'DTM'[\s\S]*?productKind === 'optical_observation'[\s\S]*?'Optical'[\s\S]*?productKind === 'thermal_mosaic'[\s\S]*?'Thermal mosaic'[\s\S]*?'Unknown'/)
})

test('classifyStacProductKind and globe footprint mapping fail closed on missing or conflicting metadata', () => {
  // Confirmed DTM
  assert.equal(classifyStacProductKind({ has_dtm_asset: true, product_kind: 'dtm' }), 'dtm')
  assert.deepEqual(toGlobeFootprintClassification({ has_dtm_asset: true, product_kind: 'dtm' }), {
    productKind: 'dtm',
    isDtm: true,
  })

  // Confirmed optical observation
  assert.equal(
    classifyStacProductKind({ product_kind: 'optical_observation', has_dtm_asset: false }),
    'optical_observation',
  )
  assert.deepEqual(
    toGlobeFootprintClassification({ product_kind: 'optical_observation', has_dtm_asset: false }),
    { productKind: 'optical_observation', isDtm: false },
  )

  // Missing product_kind -> unknown (never DTM)
  assert.equal(classifyStacProductKind({ has_dtm_asset: true }), 'unknown')
  assert.deepEqual(toGlobeFootprintClassification({ has_dtm_asset: true }), {
    productKind: 'unknown',
    isDtm: false,
  })

  // Missing has_dtm_asset -> unknown (never DTM)
  assert.equal(classifyStacProductKind({ product_kind: 'dtm' }), 'unknown')
  assert.deepEqual(toGlobeFootprintClassification({ product_kind: 'dtm' }), {
    productKind: 'unknown',
    isDtm: false,
  })

  // Conflicting metadata -> unknown (never DTM, never mislabeled optical)
  assert.equal(
    classifyStacProductKind({ has_dtm_asset: true, product_kind: 'optical_observation' }),
    'unknown',
  )
  assert.deepEqual(
    toGlobeFootprintClassification({ has_dtm_asset: true, product_kind: 'optical_observation' }),
    { productKind: 'unknown', isDtm: false },
  )
  assert.equal(
    classifyStacProductKind({ has_dtm_asset: false, product_kind: 'dtm' }),
    'unknown',
  )
  assert.deepEqual(
    toGlobeFootprintClassification({ has_dtm_asset: false, product_kind: 'dtm' }),
    { productKind: 'unknown', isDtm: false },
  )

  // Empty or unsupported metadata -> unknown (never DTM)
  assert.equal(classifyStacProductKind({}), 'unknown')
  assert.deepEqual(toGlobeFootprintClassification({}), { productKind: 'unknown', isDtm: false })
  assert.equal(classifyStacProductKind({ has_dtm_asset: true, product_kind: 'radar' }), 'unknown')
  assert.deepEqual(toGlobeFootprintClassification({ has_dtm_asset: true, product_kind: 'radar' }), {
    productKind: 'unknown',
    isDtm: false,
  })

  // MarsGlobe must not treat missing/unknown footprint flags as DTM or silently as optical
  const globe = read('./MarsGlobe.tsx')
  assert.doesNotMatch(globe, /fp\.isDtm\s*!==\s*false/)
  assert.match(globe, /const productKind = fp\.productKind \?\? \(fp\.isDtm === true \? 'dtm' : 'unknown'\)/)
  assert.match(globe, /const isOptical = productKind === 'optical_observation'/)
  assert.match(globe, /const isThermal = productKind === 'thermal_mosaic'/)
  assert.match(globe, /#8b95a5/)
  assert.match(globe, /#d29b4a/)
  assert.match(globe, /isDtm \? 0\.16 : isThermal \? 0\.1 : isOptical \? 0\.08 : 0\.06/)
})

test('SVG profile charts use theme tokens instead of hardcoded white gridlines', () => {
  const terrain = read('./TerrainExplorer.tsx')
  const planner = read('./MissionPlanner.tsx')
  assert.doesNotMatch(terrain, /stroke="rgba\(255,255,255,/)
  assert.doesNotMatch(planner, /stroke="rgba\(255,255,255,/)
  assert.match(terrain, /stroke="var\(--line\)"/)
  assert.match(terrain, /stroke="var\(--line-strong\)"/)
  assert.match(planner, /stroke="var\(--line\)"/)
  assert.match(planner, /stroke="var\(--line-strong\)"/)
})

test('TerrainExplorer uses activeTarget.itemId for AI explain and avoids fabricated 2 m spacing fallback', () => {
  const terrain = read('./TerrainExplorer.tsx')
  assert.match(terrain, /item_id:\s*activeTarget\.itemId/)
  assert.doesNotMatch(terrain, /item_id:\s*REGISTERED_PRODUCT_ID/)
  assert.doesNotMatch(terrain, /resolution\[0\]\s*\?\?\s*2\)/)
})

test('MissionPlanner STAC coverage summary distinguishes axis-aligned bbox from corridor and reports truncation', () => {
  const planner = read('./MissionPlanner.tsx')
  assert.match(planner, /axis-aligned route bounding box/)
  assert.match(planner, /Truncated STAC search/)
  assert.match(planner, /unavailable collection\(s\)/)
})

test('MarsGlobe restores overlays on retryToken, separates alpha updates from COG fetch, and avoids duplicate flyTo', () => {
  const globe = read('./MarsGlobe.tsx')
  assert.match(globe, /\[layerStack, geologyAlpha, mode, retryToken\]/)
  assert.match(globe, /\[activeCogOverlay, mode, retryToken\]/)
  assert.match(globe, /\[cogOverlayAlpha\]/)
  assert.match(globe, /\[mode, footprints, landmarks, scienceTargets, selectedScienceTargetId, selectedCoordinate, explorationLevel, retryToken\]/)
  assert.match(globe, /\[mode, routeOverlay, routeWaypoints, effectiveShowCoverage, retryToken\]/)
  assert.match(globe, /lastFocusSeqRef\.current === focusTarget\.seq/)
  assert.match(globe, /\[focusTarget, active, mode\]/)
})

test('Catalogue handoff passes bbox, fails closed on product classification, and accessibility attributes are wired cleanly', () => {
  const catalogue = read('./ResourceCatalogue.tsx')
  const panel = read('./MarsIntelligencePanel.tsx')
  assert.match(catalogue, /<button type="button" className="back-link"/)
  assert.match(catalogue, /bbox: item\.bbox/)
  assert.match(panel, /aria-label="Open in Data Catalogue"/)

  // ResourceCatalogue must use canonical classifyStacProductKind with zero fail-open expressions
  assert.match(catalogue, /import \{ classifyStacProductKind \} from '\.\/scienceTargetIntelligence'/)
  assert.doesNotMatch(catalogue, /has_dtm_asset\s*!==\s*false/)
  assert.doesNotMatch(catalogue, /product_kind\s*!==\s*'optical_observation'/)
  assert.match(catalogue, /async function showHeader\(item: DatasetItem\) \{\s*if \(classifyStacProductKind\(item\) !== 'dtm'\) return/)
  assert.match(catalogue, /const productKind = classifyStacProductKind\(item\)/)
  assert.match(catalogue, /const isDtm = productKind === 'dtm'/)
  assert.match(catalogue, /'DTM \(elevation\)'/)
  assert.match(catalogue, /'Optical image only \(no DTM\)'/)
  assert.match(catalogue, /'Unknown product type \(elevation unconfirmed\)'/)
  assert.match(catalogue, /\{isDtm && onAnalyzeCogInTerrain &&/)
  assert.match(catalogue, /\{isDtm && <button type="button" disabled=\{busy\} onClick=\{\(\) => showHeader\(item\)\}>Read DTM header<\/button>\}/)

  // Verify the same classification + action-gating logic across all 8 metadata cases
  const catalogueClassify = (item) => {
    const productKind = classifyStacProductKind(item)
    const isDtm = productKind === 'dtm'
    const label =
      productKind === 'dtm'
        ? 'DTM (elevation)'
        : productKind === 'optical_observation'
          ? 'Optical image only (no DTM)'
          : 'Unknown product type (elevation unconfirmed)'
    return { productKind, isDtm, label, canAnalyzeCog: isDtm, canReadHeader: isDtm }
  }

  assert.deepEqual(catalogueClassify({ has_dtm_asset: true, product_kind: 'dtm' }), {
    productKind: 'dtm',
    isDtm: true,
    label: 'DTM (elevation)',
    canAnalyzeCog: true,
    canReadHeader: true,
  })
  assert.deepEqual(catalogueClassify({ has_dtm_asset: false, product_kind: 'optical_observation' }), {
    productKind: 'optical_observation',
    isDtm: false,
    label: 'Optical image only (no DTM)',
    canAnalyzeCog: false,
    canReadHeader: false,
  })
  for (const unknownCase of [
    { has_dtm_asset: true },
    { product_kind: 'dtm' },
    { has_dtm_asset: false, product_kind: 'dtm' },
    { has_dtm_asset: true, product_kind: 'optical_observation' },
    {},
    { has_dtm_asset: true, product_kind: 'spectral_cube' },
  ]) {
    assert.deepEqual(catalogueClassify(unknownCase), {
      productKind: 'unknown',
      isDtm: false,
      label: 'Unknown product type (elevation unconfirmed)',
      canAnalyzeCog: false,
      canReadHeader: false,
    })
  }
})

test('Light Mode overrides, .sti-panel surface token, .science-target-card.is-selected, and legacy cleanup are intact', () => {
  const globeCss = read('./mars-globe.css')
  const plannerCss = read('./mission-planner.css')
  const indexCss = read('../index.css')
  const catalogueCss = read('./resource-catalogue.css')

  assert.match(globeCss, /:root\[data-theme="light"\] \.route-cov-status\.status-stale i/)
  assert.match(globeCss, /:root\[data-theme="light"\] \.route-cov-inspector/)
  assert.doesNotMatch(globeCss, /var\(--surface,/)
  assert.match(plannerCss, /\.science-target-card\.is-selected/)
  assert.match(plannerCss, /\.planner-page\s*\{[\s\S]*?overflow-x:\s*clip/)
  assert.doesNotMatch(indexCss, /\.reveal-ready\b/)
  assert.doesNotMatch(catalogueCss, /\.catalogue-pill\s*\{\s*font-size:\s*8px/)
})

test('formatStacDataConfidenceLabel distinguishes available, empty, unavailable, truncated, and partial STAC states', () => {
  const hiriseItem = { collection: 'mro_hirise_socet_dtms' }
  const ctxItem = { collection: 'mro_ctx_controlled_usgs_dtms' }
  const okHirise = { collection: 'mro_hirise_socet_dtms', status: 'ok', matched: 1, returned: 1 }
  const okCtx = { collection: 'mro_ctx_controlled_usgs_dtms', status: 'ok', matched: 1, returned: 1 }
  const emptyHirise = { collection: 'mro_hirise_socet_dtms', status: 'ok', matched: 0, returned: 0 }
  const emptyCtx = { collection: 'mro_ctx_controlled_usgs_dtms', status: 'ok', matched: 0, returned: 0 }
  const unavailHirise = { collection: 'mro_hirise_socet_dtms', status: 'unavailable', matched: null, returned: 0 }
  const unavailCtx = { collection: 'mro_ctx_controlled_usgs_dtms', status: 'unavailable', matched: null, returned: 0 }
  const truncHirise = { collection: 'mro_hirise_socet_dtms', status: 'ok', matched: 50, returned: 0 }

  assert.equal(formatStacDataConfidenceLabel(null), 'Unchecked')
  assert.equal(
    formatStacDataConfidenceLabel({ items: [hiriseItem], collections: [okHirise, okCtx] }),
    'High-res HiRISE metadata discovered',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [ctxItem], collections: [emptyHirise, okCtx] }),
    'Regional CTX metadata discovered only',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [emptyHirise, emptyCtx] }),
    'No HiRISE/CTX DTMs matched in queried bbox',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [unavailHirise, unavailCtx] }),
    'STAC collections unavailable (discovery not completed)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [emptyHirise, unavailCtx] }),
    'Incomplete STAC discovery (some collections unavailable)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [ctxItem], collections: [unavailHirise, okCtx] }),
    'Regional CTX metadata discovered (partial — source unavailable)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [hiriseItem], collections: [okHirise, unavailCtx] }),
    'HiRISE metadata discovered (partial — source unavailable)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [truncHirise, emptyCtx] }),
    'Incomplete STAC discovery (search truncated)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [truncHirise, unavailCtx] }),
    'Incomplete STAC discovery (unavailable & truncated)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [], collections: [] }),
    'STAC discovery incomplete (no collection status reported)',
  )
  assert.equal(
    formatStacDataConfidenceLabel({ items: [hiriseItem], collections: [truncHirise, okCtx] }),
    'HiRISE metadata discovered (truncated search)',
  )
})

test('buildTerrainExplanationProfileInput omits geo/missing/invalid profiles and preserves valid pixel coords', () => {
  const validCoords = { startCol: 960, startRow: 960, endCol: 1080, endRow: 1040 }

  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: false,
      profileSource: null,
      pixelCoords: validCoords,
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'geo',
      pixelCoords: validCoords,
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'geo',
      pixelCoords: null,
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'pixel',
      pixelCoords: null,
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'pixel',
      pixelCoords: { startCol: -1, startRow: 10, endCol: 20, endRow: 30 },
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'pixel',
      pixelCoords: { startCol: 10.5, startRow: 10, endCol: 20, endRow: 30 },
    }),
    undefined,
  )
  assert.equal(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'pixel',
      pixelCoords: { startCol: Number.NaN, startRow: 10, endCol: 20, endRow: 30 },
    }),
    undefined,
  )
  assert.deepEqual(
    buildTerrainExplanationProfileInput({
      hasProfile: true,
      profileSource: 'pixel',
      pixelCoords: validCoords,
    }),
    validCoords,
  )

  const terrain = read('./TerrainExplorer.tsx')
  assert.match(terrain, /buildTerrainExplanationProfileInput\(/)
  assert.match(terrain, /profile:\s*profilePayload/)
  assert.doesNotMatch(terrain, /Object\.values\(profilePixels\)\.map\(Number\)/)
})

test('Light Mode WCAG contrast overrides are applied for badges, route pill, and unevaluated indicator', () => {
  const globeCss = read('./mars-globe.css')
  assert.match(globeCss, /:root\[data-theme="light"\]\s+\.route-cov-status\.status-unevaluated\s+i\s*\{\s*background:\s*#a8542a/)
  assert.match(globeCss, /:root\[data-theme="light"\]\s+\.sti-badge\.is-observed,[\s\S]*?color:\s*var\(--green\)/)
  assert.match(globeCss, /:root\[data-theme="light"\]\s+\.sti-badge\.is-in-route,\s*:root\[data-theme="light"\]\s+\.target-pill\.in-route\s*\{\s*color:\s*#0a5c6e/)
})
