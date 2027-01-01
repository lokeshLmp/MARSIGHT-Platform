import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ARCHIVE_ACCESS_LABELS,
  ARCHIVE_CATEGORY_LABELS,
  ARCHIVE_EVIDENCE_LABELS,
  ARCHIVE_MILESTONE_LABELS,
  ARCHIVE_MISSION_STATUS_LABELS,
  ARCHIVE_RELIABILITY_LABELS,
  fetchArchiveDatasets,
  fetchArchiveInstruments,
  fetchArchiveMissions,
  formatArchiveRetrievalMode,
  isSafeArchiveUrl,
  searchArchiveMedia,
} from './archivesApi.ts'

test('isSafeArchiveUrl enforces strict HTTPS, port 443, and official archive allowlist', () => {
  assert.equal(isSafeArchiveUrl('https://pds.nasa.gov/'), true)
  assert.equal(isSafeArchiveUrl('https://pds-geosciences.wustl.edu/missions/mgs/mola.html'), true)
  assert.equal(isSafeArchiveUrl('https://psa.esa.int/psa/'), true)
  assert.equal(isSafeArchiveUrl('https://images-assets.nasa.gov/image/PIA00565/PIA00565~thumb.jpg'), true)
  assert.equal(isSafeArchiveUrl('https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms'), true)

  assert.equal(isSafeArchiveUrl('http://pds.nasa.gov/'), false)
  assert.equal(isSafeArchiveUrl('javascript:alert(1)'), false)
  assert.equal(isSafeArchiveUrl('https://evil.example.com/data'), false)
  assert.equal(isSafeArchiveUrl('https://pds.nasa.gov.evil.example/data'), false)
  assert.equal(isSafeArchiveUrl('https://user:pass@pds.nasa.gov/'), false)
  assert.equal(isSafeArchiveUrl('https://pds.nasa.gov:8443/'), false)
  assert.equal(isSafeArchiveUrl('https://pds.nasa.gov\\evil'), false)
  assert.equal(isSafeArchiveUrl('https://pds.nasa.gov/\r\nx'), false)
  assert.equal(isSafeArchiveUrl(null), false)
})

test('archive labels and retrieval modes never imply live spacecraft telemetry', () => {
  const labels = [
    ...Object.values(ARCHIVE_ACCESS_LABELS),
    ...Object.values(ARCHIVE_CATEGORY_LABELS),
    ...Object.values(ARCHIVE_EVIDENCE_LABELS),
    ...Object.values(ARCHIVE_MILESTONE_LABELS),
    ...Object.values(ARCHIVE_MISSION_STATUS_LABELS),
    ...Object.values(ARCHIVE_RELIABILITY_LABELS),
    formatArchiveRetrievalMode('live_fetch'),
    formatArchiveRetrievalMode('fresh_cache'),
    formatArchiveRetrievalMode('stale_fallback'),
  ]
  for (const label of labels) {
    assert.doesNotMatch(label, /\blive\b/i, `Label must not imply live feed: ${label}`)
  }
})

test('archive API helpers clamp pagination and encode query parameters cleanly', async () => {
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
    await fetchArchiveMissions({ q: ' Viking ', page: -2, pageSize: 100 })
    await fetchArchiveInstruments({ missionId: 'mro', archiveAvailable: true })
    await fetchArchiveDatasets({ productCategory: 'dtm_topography', sourceId: 'usgs_stac' })
    await searchArchiveMedia('Sojourner rover', { missionId: 'mars-pathfinder', pageSize: 99 })

    assert.match(calls[0], /\/api\/v1\/archives\/missions\?/)
    assert.match(calls[0], /page=0/)
    assert.match(calls[0], /page_size=48/)
    assert.match(calls[1], /\/api\/v1\/archives\/instruments\?mission_id=mro&archive_available=true/)
    assert.match(calls[2], /\/api\/v1\/archives\/datasets\?product_category=dtm_topography&source_id=usgs_stac/)
    assert.match(calls[3], /\/api\/v1\/archives\/media\?q=Sojourner\+rover&mission_id=mars-pathfinder&page=0&page_size=24/)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('MissionArchivesPanel, CSS tokens, and MarsIntelligenceWorkspace preserve security and a11y invariants', () => {
  const panelSrc = readFileSync(new URL('./MissionArchivesPanel.tsx', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('./mission-archives.css', import.meta.url), 'utf8')
  const wsSrc = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')

  assert.doesNotMatch(panelSrc, /dangerouslySetInnerHTML/)
  assert.match(panelSrc, /isSafeArchiveUrl\(/)
  assert.match(panelSrc, /rel="noopener noreferrer"/)
  assert.match(panelSrc, /referrerPolicy="no-referrer"/)
  assert.match(panelSrc, /onError=\{\(\) => setFailed\(true\)\}/)
  assert.match(panelSrc, /Secondary historical media only/)
  assert.doesNotMatch(panelSrc, /<button[\s\S]{0,200}role="listitem"/)

  assert.doesNotMatch(cssSrc, /--(ink|mars|cyan)\b/)

  assert.match(wsSrc, /MissionArchivesPanel/)
  assert.match(wsSrc, /id="ws-tab-archives"/)
  assert.match(wsSrc, /onOpenActiveMissions=\{\(\) => setWorkspaceTab\('missions'\)\}/)
  assert.match(wsSrc, /onOpenCatalogue=\{\(\) => onOpenView\('resources'\)\}/)
})
