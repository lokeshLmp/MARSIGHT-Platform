import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  buildTerrainExplanationProfileInput,
  formatStacDataConfidenceLabel,
} from './missionState.ts'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

test('App gates STAC readiness labels strictly on stac_configured and preserves route GeoJSON footprints', () => {
  const app = read('../app/App.tsx')
  assert.match(app, /const stacReady = Boolean\(health\?\.datasets\?\.stac_configured\)/)
  assert.match(app, /stacReady \? 'STAC ready' : 'STAC unconfigured'/)
  assert.match(app, /connectivity\.phase === 'online' && stacReady/)
  assert.match(app, /footprint: item\.footprint,[\s\S]*?isDtm: item\.has_dtm_asset !== false && item\.product_kind !== 'optical_observation'/)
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

test('Catalogue handoff passes bbox and accessibility attributes are wired cleanly', () => {
  const catalogue = read('./ResourceCatalogue.tsx')
  const panel = read('./MarsIntelligencePanel.tsx')
  assert.match(catalogue, /<button type="button" className="back-link"/)
  assert.match(catalogue, /bbox: item\.bbox/)
  assert.match(panel, /aria-label="Open in Data Catalogue"/)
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
