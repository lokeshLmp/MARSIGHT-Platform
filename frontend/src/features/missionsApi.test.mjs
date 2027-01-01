import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  AVAILABILITY_LABELS,
  FRESHNESS_LABELS,
  OPERATIONAL_STATUS_LABELS,
  formatObservationTimestamps,
  formatRetrievalModeLabel,
  isSafeMissionUrl,
  pickSafeThumbnailUrl,
  fetchMissions,
  fetchMissionObservations,
} from './missionsApi.ts'

test('isSafeMissionUrl enforces HTTPS and strict NASA/PDS/USGS/ESA host allowlist', () => {
  assert.equal(isSafeMissionUrl('https://mars.nasa.gov/mars2020/'), true)
  assert.equal(isSafeMissionUrl('https://photojournal.jpl.nasa.gov/jpeg/PIA12345.jpg'), true)
  assert.equal(isSafeMissionUrl('https://pds-geosciences.wustl.edu/missions/mars2020/'), true)
  assert.equal(isSafeMissionUrl('https://www.esa.int/Science_Exploration/Space_Science/Mars_Express'), true)

  assert.equal(isSafeMissionUrl('http://mars.nasa.gov/mars2020/'), false)
  assert.equal(isSafeMissionUrl('javascript:alert(1)'), false)
  assert.equal(isSafeMissionUrl('https://evil.example.com/a.jpg'), false)
  assert.equal(isSafeMissionUrl('https://mars.nasa.gov.evil.example/a.jpg'), false)
  assert.equal(isSafeMissionUrl('https://user:pass@mars.nasa.gov/a.jpg'), false)
  assert.equal(isSafeMissionUrl('https://mars.nasa.gov:8443/a.jpg'), false)
  assert.equal(isSafeMissionUrl('https://mars.nasa.gov\\evil.example/a.jpg'), false)
  assert.equal(isSafeMissionUrl('https://mars.nasa.gov/a.jpg\r\nx'), false)
  assert.equal(isSafeMissionUrl(null), false)
  assert.equal(isSafeMissionUrl(''), false)
})

test('pickSafeThumbnailUrl skips unsafe URLs and prefers medium then small/large/full_res', () => {
  assert.equal(
    pickSafeThumbnailUrl({
      small: 'https://mars.nasa.gov/s.jpg',
      medium: 'http://mars.nasa.gov/insecure.jpg',
      large: 'https://evil.example.com/l.jpg',
      full_res: 'https://mars.nasa.gov/f.jpg',
    }),
    'https://mars.nasa.gov/s.jpg',
  )
  assert.equal(
    pickSafeThumbnailUrl({
      small: 'https://evil.example.com/s.jpg',
      medium: 'https://mars.nasa.gov/m.jpg',
      large: 'https://mars.nasa.gov/l.jpg',
      full_res: null,
    }),
    'https://mars.nasa.gov/m.jpg',
  )
  assert.equal(pickSafeThumbnailUrl(null), null)
})

test('formatObservationTimestamps never fabricates UTC on timezone-less acquisition strings', () => {
  const noTz = formatObservationTimestamps({
    observation_id: 'IMG_1',
    mission_id: 'mars2020-perseverance',
    title: 'Raw',
    caption: null,
    instrument_code: 'FRONT_HAZCAM_LEFT_A',
    instrument_filter: null,
    observation_category: 'engineering_camera',
    sol: 2082,
    acquisition_timestamp_raw: '2026-12-29T02:11:14.092',
    acquisition_timestamp_utc: null,
    mars_local_solar_time_raw: 'Sol-02082M15:40:08.647',
    publication_timestamp_utc: '2026-12-29T06:40:05Z',
    source_updated_at: null,
    sample_type: 'Full',
    site_id: '99',
    drive_id: '123',
    coordinates: null,
    coordinate_convention: null,
    coordinate_note: 'No coords',
    source_url: null,
    image_files: { small: null, medium: null, large: null, full_res: null },
    credit: 'NASA/JPL-Caltech',
    freshness: 'delayed',
    provenance_source: 'NASA/JPL',
    limitations: [],
  })
  assert.equal(noTz.acquisitionLabel, '2026-12-29T02:11:14.092 (timezone unspecified in feed)')
  assert.equal(noTz.marsSolTimeLabel, 'Sol-02082M15:40:08.647')
  assert.equal(noTz.receivedLabel, '2026-12-29T06:40:05Z')

  const withUtc = formatObservationTimestamps({
    ...{
      observation_id: 'IMG_2',
      mission_id: 'mars2020-perseverance',
      title: 'Raw',
      caption: null,
      instrument_code: null,
      instrument_filter: null,
      observation_category: 'unspecified',
      sol: null,
      acquisition_timestamp_raw: '2026-12-29T02:11:14Z',
      acquisition_timestamp_utc: '2026-12-29T02:11:14Z',
      mars_local_solar_time_raw: null,
      publication_timestamp_utc: null,
      source_updated_at: null,
      sample_type: null,
      site_id: null,
      drive_id: null,
      coordinates: null,
      coordinate_convention: null,
      coordinate_note: 'No coords',
      source_url: null,
      image_files: { small: null, medium: null, large: null, full_res: null },
      credit: null,
      freshness: 'delayed',
      provenance_source: 'NASA/JPL',
      limitations: [],
    },
  })
  assert.equal(withUtc.acquisitionLabel, '2026-12-29T02:11:14Z (UTC)')
  assert.equal(withUtc.marsSolTimeLabel, 'Not provided')
  assert.equal(withUtc.receivedLabel, 'Not provided')
})

test('status, freshness, availability, and retrieval labels never claim LIVE telemetry', () => {
  const allLabels = [
    ...Object.values(OPERATIONAL_STATUS_LABELS),
    ...Object.values(FRESHNESS_LABELS),
    ...Object.values(AVAILABILITY_LABELS),
    formatRetrievalModeLabel('live_fetch'),
    formatRetrievalModeLabel('fresh_cache'),
    formatRetrievalModeLabel('stale_fallback'),
    formatRetrievalModeLabel('catalogue_only'),
  ]
  for (const label of allLabels) {
    assert.doesNotMatch(label, /\blive\b/i, `Label must not imply live feed: ${label}`)
  }
})

test('fetch helpers clamp pagination and omit unsafe/empty filter parameters', async () => {
  const calls = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    await fetchMissions({ operationalStatus: 'ended' })
    await fetchMissionObservations('mars2020-perseverance', {
      page: -3,
      pageSize: 99,
      solMin: 2070,
      solMax: null,
      instrument: '  MCZ_LEFT  ',
      category: '',
    })
    assert.match(calls[0], /\/api\/v1\/missions\?operational_status=ended$/)
    assert.match(calls[1], /\/api\/v1\/missions\/mars2020-perseverance\/observations\?/)
    assert.match(calls[1], /page=0/)
    assert.match(calls[1], /page_size=24/)
    assert.match(calls[1], /sol_min=2070/)
    assert.doesNotMatch(calls[1], /sol_max=/)
    assert.match(calls[1], /instrument=MCZ_LEFT/)
    assert.doesNotMatch(calls[1], /category=/)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('ActiveMissionsPanel and MarsIntelligenceWorkspace preserve security and wiring invariants', () => {
  const panelSrc = readFileSync(new URL('./ActiveMissionsPanel.tsx', import.meta.url), 'utf8')
  const wsSrc = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')

  assert.doesNotMatch(panelSrc, /dangerouslySetInnerHTML/)
  assert.match(panelSrc, /isSafeMissionUrl\(/)
  assert.match(panelSrc, /onError=\{\(\) => setFailed\(true\)\}/)
  assert.match(panelSrc, /referrerPolicy="no-referrer"/)
  assert.match(panelSrc, /selectedMission\?\.observation_feed_supported/)
  assert.match(panelSrc, /selectedMission\.status_source_url/)
  assert.match(panelSrc, /rel="noopener noreferrer"/)
  assert.match(panelSrc, /Official status verification source for \$\{selectedMission\.name\}/)
  assert.doesNotMatch(panelSrc, /<button[\s\S]{0,200}role="listitem"/)

  // All 6 mission status source URLs plus MRO supporting Photojournal link pass isSafeMissionUrl directly
  for (const statusUrl of [
    'https://science.nasa.gov/blogs/perseverance-mars-rover/2026/10/12/nasas-perseverance-sets-off-world-record-for-total-distance-driven/',
    'https://science.nasa.gov/blog/curiosity-blog-sols-5111-5124-rover-joyed-this-holiday-season-on-mars/',
    'https://science.nasa.gov/mission/mars-reconnaissance-orbiter/',
    'https://science.nasa.gov/photojournal/nasas-hirise-captures-perseverance-marking-a-milestone-on-mars/',
    'https://www.esa.int/articles/key-outcomes-of-the-353rd-esa-council-meeting',
    'https://science.nasa.gov/blogs/mars/2026/12/08/nasas-2001-mars-odyssey-ceases-operations-perseverance-returns-to-science/',
    'https://science.nasa.gov/mission/maven/',
  ]) {
    assert.equal(isSafeMissionUrl(statusUrl), true, `Expected safe status URL: ${statusUrl}`)
  }

  assert.match(wsSrc, /ActiveMissionsPanel/)
  assert.match(wsSrc, /role="tablist"/)
  assert.match(wsSrc, /e\.key === 'Home'/)
  assert.match(wsSrc, /e\.key === 'End'/)
  assert.match(wsSrc, /Active Mars Missions/)
  assert.match(wsSrc, /onOpenCatalogue=\{\(\) => onOpenView\('resources'\)\}/)
})
