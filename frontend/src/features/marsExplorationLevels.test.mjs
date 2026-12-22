import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  GEOLOGY_OVERLAY_LAYER,
  MARS_BASEMAP_LAYERS,
  SITE_HIGHRES_MOSAICS,
} from './marsBasemaps.ts'
import {
  boundsIntersect,
  createLayerErrorTracker,
  extractFootprintRings,
  findMatchingSiteMosaics,
  resolveExplorationLevel,
  resolveProgressiveLayerStack,
  splitAntimeridianBbox,
} from './marsExplorationLevels.ts'

test('registry enforces verified Viking maxLevel=7 and 512px Murray Lab CTX config', () => {
  assert.equal(MARS_BASEMAP_LAYERS.viking_vis.maxLevel, 7)
  assert.equal(MARS_BASEMAP_LAYERS.mola_hrsc_blend.maxLevel, 8)
  assert.equal(MARS_BASEMAP_LAYERS.themis_day_ir.maxLevel, 9)
  assert.deepEqual(MARS_BASEMAP_LAYERS.themis_day_ir.bounds, [-179.9999997, -65.0006576, 179.9998849, 65.0007535])
  assert.equal(MARS_BASEMAP_LAYERS.themis_night_ir.maxLevel, 9)
  assert.ok(MARS_BASEMAP_LAYERS.themis_night_ir.url.endsWith('.png'))
  assert.deepEqual(MARS_BASEMAP_LAYERS.themis_night_ir.bounds, [-179.9999997, -65.0006576, 179.9998849, 65.0007535])
  assert.match(MARS_BASEMAP_LAYERS.themis_night_ir.description.toLowerCase(), /not live temperature/)
  assert.equal(MARS_BASEMAP_LAYERS.ctx_global_caltech.tileWidth, 512)
  assert.equal(MARS_BASEMAP_LAYERS.ctx_global_caltech.tileHeight, 512)
  assert.equal(MARS_BASEMAP_LAYERS.ctx_global_caltech.maxLevel, 12)
  assert.equal(GEOLOGY_OVERLAY_LAYER.status, 'backend_relayed')
  for (const site of SITE_HIGHRES_MOSAICS) {
    assert.ok(Array.isArray(site.bounds) && site.bounds.length === 4, `${site.id} requires strict geographic bounds`)
    assert.ok(site.bounds[0] < site.bounds[2] && site.bounds[1] < site.bounds[3])
  }
})

test('exploration level transitions apply hysteresis against boundary oscillation', () => {
  // Enter downward thresholds
  assert.equal(resolveExplorationLevel(4400, 'L1'), 'L1')
  assert.equal(resolveExplorationLevel(1350, 'L1'), 'L2')
  assert.equal(resolveExplorationLevel(240, 'L2'), 'L3')
  assert.equal(resolveExplorationLevel(18, 'L3'), 'L4')

  // Stay inside deadbands when zooming back out slightly
  assert.equal(resolveExplorationLevel(1480, 'L2'), 'L2')
  assert.equal(resolveExplorationLevel(1551, 'L2'), 'L1')

  assert.equal(resolveExplorationLevel(275, 'L3'), 'L3')
  assert.equal(resolveExplorationLevel(286, 'L3'), 'L2')

  assert.equal(resolveExplorationLevel(23, 'L4'), 'L4')
  assert.equal(resolveExplorationLevel(25, 'L4'), 'L3')

  // Direct jump across multiple levels
  assert.equal(resolveExplorationLevel(10, 'L1'), 'L4')
})

test('bounded site mosaics only activate over their actual landing-site coverage', () => {
  const jezero = findMatchingSiteMosaics({ focusCoord: { latDeg: 18.45, lonDeg: 77.4 } })
  assert.deepEqual(
    jezero.map((m) => m.id).sort(),
    ['jez_ctx', 'jez_hirise'],
  )

  const emptyOlympus = findMatchingSiteMosaics({ focusCoord: { latDeg: 18.65, lonDeg: -133.8 } })
  assert.deepEqual(emptyOlympus, [])

  const polarStack = resolveProgressiveLayerStack({
    mode: 'map',
    explorationMode: 'auto',
    level: 'L2',
    manualBasemap: 'viking_vis',
    regionalStyle: 'thermal',
    showGeologyOverlay: false,
    geologyAvailable: false,
    focusCoord: { latDeg: -87.9, lonDeg: -114.5 },
  })
  assert.equal(polarStack.polarFallbackActive, true)
  assert.equal(polarStack.primaryLayer.id, 'mola_hrsc_blend')
  assert.ok(polarStack.notice?.includes('65°'))

  const polarNightStack = resolveProgressiveLayerStack({
    mode: 'map',
    explorationMode: 'manual',
    level: 'L2',
    manualBasemap: 'themis_night_ir',
    regionalStyle: 'thermal',
    showGeologyOverlay: false,
    geologyAvailable: false,
    focusCoord: { latDeg: -87.9, lonDeg: -114.5 },
  })
  assert.equal(polarNightStack.polarFallbackActive, true)
  assert.equal(polarNightStack.primaryLayer.id, 'viking_vis')
  assert.ok(polarNightStack.notice?.includes('THEMIS Night IR'))
})

test('L3 stack layers Jezero HiRISE above Jezero CTX above Global CTX above Viking', () => {
  const stack = resolveProgressiveLayerStack({
    mode: 'map',
    explorationMode: 'auto',
    level: 'L3',
    manualBasemap: 'viking_vis',
    regionalStyle: 'optical',
    showGeologyOverlay: false,
    geologyAvailable: false,
    focusCoord: { latDeg: 18.45, lonDeg: 77.4 },
  })
  assert.deepEqual(stack.orderedLayerIds, ['viking_vis', 'themis_day_ir', 'ctx_global_caltech', 'jez_ctx', 'jez_hirise'])
  assert.equal(stack.primaryLayer.id, 'jez_hirise')
  assert.equal(stack.primaryLayer.nativeResolutionM, 0.25)

  // Manual override suppresses automatic L3 CTX unless explicitly chosen
  const manualViking = resolveProgressiveLayerStack({
    mode: 'map',
    explorationMode: 'manual',
    level: 'L3',
    manualBasemap: 'viking_vis',
    regionalStyle: 'optical',
    showGeologyOverlay: true,
    geologyAvailable: true,
    focusCoord: { latDeg: 18.45, lonDeg: 77.4 },
  })
  assert.deepEqual(manualViking.orderedLayerIds, ['viking_vis', 'sim3292_geology'])
})

test('antimeridian splitting and bbox intersection handle wrap-around safely', () => {
  assert.equal(boundsIntersect([77.1, 18.2, 77.6, 18.6], [77.2, 18.3, 77.5, 18.5]), true)
  assert.equal(boundsIntersect([10, 10, 20, 20], [30, 10, 40, 20]), false)
  assert.deepEqual(splitAntimeridianBbox(170, -10, -170, 10), [
    [170, -10, 180, 10],
    [-180, -10, -170, 10],
  ])
  assert.deepEqual(splitAntimeridianBbox(77, 18, 78, 19), [[77, 18, 78, 19]])
})

test('extractFootprintRings preserves MultiPolygon geometries and antimeridian crossings', () => {
  const multi = {
    type: 'MultiPolygon',
    coordinates: [
      [[[10, 1], [12, 1], [12, 3], [10, 3], [10, 1]]],
      [[[20, 4], [22, 4], [22, 6], [20, 6], [20, 4]]],
    ],
  }
  const multiRings = extractFootprintRings(multi, [10, 1, 22, 6])
  assert.equal(multiRings.length, 2)
  assert.equal(multiRings[0].centerLon, 11)
  assert.equal(multiRings[1].centerLat, 5)

  // Antimeridian GeoJSON Polygon keeps continuous longitude across +180 -> +182
  const antiPoly = {
    type: 'Polygon',
    coordinates: [[[179, -2], [-178, -2], [-178, 2], [179, 2], [179, -2]]],
  }
  const antiRings = extractFootprintRings(antiPoly, [179, -2, -178, 2])
  assert.equal(antiRings.length, 1)
  assert.equal(antiRings[0].flatDegreesHeights[3], 182)

  // Fallback antimeridian bbox splits into East & West halves rather than being dropped
  const splitBoxes = extractFootprintRings(null, [175, -5, -175, 5])
  assert.equal(splitBoxes.length, 2)
  assert.equal(splitBoxes[0].flatDegreesHeights[0], 175)
  assert.equal(splitBoxes[1].flatDegreesHeights[0], -180)

  // Degenerate bbox returns empty
  assert.deepEqual(extractFootprintRings(null, [10, 5, 10, 10]), [])
  assert.deepEqual(extractFootprintRings(null, [10, 10, 20, 5]), [])
})

test('layer error tracker keeps listeners alive across transitions until explicit disposal', () => {
  let detached = 0
  const tracker = createLayerErrorTracker(3)
  tracker.attach('themis_day_ir', () => {
    detached += 1
  })
  assert.equal(tracker.recordError('themis_day_ir'), false)
  assert.equal(tracker.recordError('themis_day_ir'), false)
  assert.equal(tracker.recordError('themis_day_ir'), true)
  assert.equal(tracker.isSuppressed('themis_day_ir'), true)
  assert.equal(detached, 0)

  tracker.disposeLayer('themis_day_ir')
  assert.equal(detached, 1)
  assert.equal(tracker.isSuppressed('themis_day_ir'), false)
  assert.equal(tracker.size(), 0)
})

test('MarsGlobe disables default Cesium widgets and omits camera control buttons', () => {
  const src = readFileSync(new URL('./MarsGlobe.tsx', import.meta.url), 'utf8')
  for (const disabled of [
    'animation: false',
    'timeline: false',
    'homeButton: false',
    'navigationHelpButton: false',
    'sceneModePicker: false',
    'baseLayerPicker: false',
    'fullscreenButton: false',
    'geocoder: false',
  ]) {
    assert.ok(src.includes(disabled), `Expected MarsGlobe.tsx to configure ${disabled}`)
  }
  for (const removed of [
    'Pause planetary rotation',
    'Resume planetary rotation',
    'aria-label="Zoom in"',
    'aria-label="Zoom out"',
    'aria-label="Reset Mars view"',
  ]) {
    assert.equal(src.includes(removed), false, `Removed globe control must not return: ${removed}`)
  }
  // Empty container must never render in Map mode
  assert.match(src, /mode === 'overview' && \(onBasemapLayerChange \|\| onModeChange\) && \(\s*<div className="globe-controls"/)
  // Scientific layer pills & Expand navigation stay preserved in Overview
  assert.ok(src.includes('globe-layer-pills'))
  assert.ok(src.includes('globe-expand-btn'))
})
