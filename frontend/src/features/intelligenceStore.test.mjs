import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MARS_REGIONS } from '../shared/marsRegions.ts'
import { MARS_BASEMAP_LAYERS } from './marsBasemaps.ts'
import {
  buildScientificContext,
  createNewConversation,
  formatResponseAsMarkdown,
  getSuggestedResearchQuestions,
  loadSavedConversations,
  MAX_SAVED_CONVERSATIONS,
  saveConversations,
  STORAGE_KEY,
  SUGGESTED_RESEARCH_QUESTIONS,
} from './intelligenceStore.ts'

test('suggested research questions include all core planetary science prompts', () => {
  assert.equal(SUGGESTED_RESEARCH_QUESTIONS.length, 5)
  assert.ok(SUGGESTED_RESEARCH_QUESTIONS.every((q) => !q.includes('Jezero')))
  assert.ok(SUGGESTED_RESEARCH_QUESTIONS.some((q) => q.includes('selected region')))
  assert.ok(SUGGESTED_RESEARCH_QUESTIONS.some((q) => q.includes('elevation profile')))
  assert.ok(SUGGESTED_RESEARCH_QUESTIONS.some((q) => q.includes('limitations')))
})

test('suggested research questions update across Jezero -> Gale -> South Polar -> Jezero and fallback safely', () => {
  const jezero = getSuggestedResearchQuestions(MARS_REGIONS.jezero)
  assert.equal(jezero.length, 5)
  assert.ok(jezero.every((q) => q.includes('Jezero Crater')))
  assert.ok(jezero.every((q) => !q.includes('Gale') && !q.includes('South Polar')))

  const gale = getSuggestedResearchQuestions(MARS_REGIONS.gale)
  assert.equal(gale.length, 5)
  assert.ok(gale.every((q) => q.includes('Gale Crater')))
  assert.ok(gale.every((q) => !q.includes('Jezero') && !q.includes('South Polar')))

  const southPolar = getSuggestedResearchQuestions(MARS_REGIONS['south-polar'])
  assert.equal(southPolar.length, 5)
  assert.ok(southPolar.every((q) => q.includes('South Polar Cap')))
  assert.ok(southPolar.every((q) => !q.includes('Jezero') && !q.includes('Gale')))

  const jezeroAgain = getSuggestedResearchQuestions(MARS_REGIONS.jezero)
  assert.deepEqual(jezeroAgain, jezero)

  const blankFallback = getSuggestedResearchQuestions({ id: 'jezero', shortName: '   ' })
  assert.deepEqual(blankFallback, [...SUGGESTED_RESEARCH_QUESTIONS])
  assert.deepEqual(getSuggestedResearchQuestions(null), [...SUGGESTED_RESEARCH_QUESTIONS])
})

test('conversation storage creates, persists, isolates, and caps conversations cleanly', () => {
  const memory = new Map()
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, val) => memory.set(key, val),
  }

  const initial = loadSavedConversations(storage)
  assert.equal(initial.length, 1)
  assert.equal(initial[0].messages.length, 0)

  const convList = Array.from({ length: MAX_SAVED_CONVERSATIONS + 4 }, (_, i) =>
    createNewConversation(`Session ${i + 1}`),
  )
  saveConversations(convList, storage)
  assert.ok(memory.has(STORAGE_KEY))

  const reloaded = loadSavedConversations(storage)
  assert.equal(reloaded.length, MAX_SAVED_CONVERSATIONS)
  assert.equal(reloaded[0].title, 'Session 1')
})

test('scientific context builder summarizes window and profile without transmitting raw pixel arrays', () => {
  const ctx = buildScientificContext({
    selectedCoord: { latDeg: 18.4627, lonDeg: 77.5228 },
    explorationLevel: 'L4',
    cameraAltitudeKm: 12.4,
    activeLayer: MARS_BASEMAP_LAYERS.ctx_global_caltech,
    selectedItemId: 'DTEEC_048842_1985_048908_1985_U01',
    selectedCollection: 'mro_hirise_socet_dtms',
    terrainWindow: {
      product: {
        item_id: 'DTEEC_048842_1985_048908_1985_U01',
        collection: 'mro_hirise_socet_dtms',
        instrument: 'HiRISE',
        mission: 'MRO',
        producer: 'USGS',
        target: 'Mars',
        region: 'Jezero',
        resolution_m_per_pixel: 1,
        elevation_units: 'm',
        vertical_datum: 'Mars 2000',
      },
      raster: { width: 100, height: 100, band_count: 1, dtype: 'float32', crs_wkt: null, crs_linear_unit: 'metre', transform: [], resolution: [1, 1], nodata: -32767, bounds: [] },
      col_off: 0,
      row_off: 0,
      width: 2,
      height: 2,
      sun_azimuth_deg: 315,
      sun_altitude_deg: 45,
      spacing_m_used: 1.0,
      elevation: [[-2600, -2595], [null, -2590]],
      slope_degrees: [[2, 4], [null, 6]],
      aspect_degrees_clockwise_from_north: [[90, 90], [null, 90]],
      hillshade_0_255: [[150, 160], [null, 170]],
      slope_distribution: {
        valid_cells: 3,
        gentle_lt_5_deg: 2,
        moderate_5_to_15_deg: 1,
        steep_15_to_25_deg: 0,
        very_steep_gte_25_deg: 0,
        mean_slope_deg: 4.0,
        max_slope_deg: 6.0,
      },
      valid_pixels: 3,
      nodata_pixels: 1,
      algorithm: 'Horn 3x3',
      parameters: {},
      provenance: { sources: ['STAC'], method: 'COG', processed_at: '2026-12-16T00:00:00Z', nodata_treatment: 'excluded', limitations: [] },
    },
    waypoints: [{ label: 'WP-1', latDeg: 18.45, lonDeg: 77.51 }],
  })

  assert.equal(ctx.exploration_level, 'L4')
  assert.equal(ctx.selected_coord?.lat_deg, 18.4627)
  assert.equal(ctx.terrain_window?.elevation_min_m, -2600)
  assert.equal(ctx.terrain_window?.elevation_max_m, -2590)
  assert.equal(ctx.terrain_window?.mean_slope_deg, 4.0)
  assert.equal('elevation' in (ctx.terrain_window ?? {}), false)
  assert.equal(ctx.waypoints?.length, 1)
})

test('markdown response formatter includes source citations and verification notice', () => {
  const md = formatResponseAsMarkdown(
    {
      direct_answer: 'Jezero preserves deltaic sediments.',
      scientific_explanation: 'HiRISE DTMs constrain scarp slopes.',
      supporting_observations: ['DTEEC_048842_1985_048908_1985_U01 (1 m/px)'],
      relevant_measurements: ['Relief: 24.2 m'],
      data_provenance: ['USGS Astrogeology STAC'],
      limitations_and_uncertainty: ['Not a landing certification.'],
      suggested_next_investigation: ['Sample slope distribution.'],
    },
    [
      {
        dataset_id: 'mro_hirise_socet_dtms',
        source_organization: 'USGS Astrogeology',
        observation_id: 'DTEEC_048842_1985_048908_1985_U01',
        api_resource: '/datasets',
        source_url: 'https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/DTEEC_048842_1985_048908_1985_U01',
      },
    ],
    'Verify against cited records.',
  )
  assert.ok(md.includes('## Direct Answer'))
  assert.ok(md.includes('DTEEC_048842_1985_048908_1985_U01'))
  assert.ok(md.includes('https://stac.astrogeology.usgs.gov'))
})

test('MARSIGHT brand SVG favicon and Intelligence nav integration are wired correctly', () => {
  const svg = readFileSync(new URL('../../public/marsight-mark.svg', import.meta.url), 'utf8')
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  const appTsx = readFileSync(new URL('../app/App.tsx', import.meta.url), 'utf8')

  assert.ok(svg.includes('<svg') && svg.includes('#f27554') && svg.includes('<polygon'))
  assert.ok(html.includes('href="/marsight-mark.svg"') && html.includes('rel="icon"'))

  const plannerPos = appTsx.indexOf("{ id: 'planner'")
  const intelPos = appTsx.indexOf("{ id: 'intelligence'")
  const resPos = appTsx.indexOf("{ id: 'resources'")
  assert.ok(plannerPos > 0 && intelPos > plannerPos && resPos > intelPos)
})
