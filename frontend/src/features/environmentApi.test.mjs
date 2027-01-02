import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ENV_ACCESS_LABELS,
  ENV_CLASSIFICATION_LABELS,
  ENV_DOMAIN_LABELS,
  ENV_FRESHNESS_LABELS,
  ENV_SOURCE_FEED_STATUS_LABELS,
  fetchEnvironmentObservations,
  fetchEnvironmentSynthesis,
  fetchRoverWeather,
  formatEnvCacheStatus,
  formatEnvMetric,
  formatEnvRetrievalMode,
  isSafeEnvironmentUrl,
} from './environmentApi.ts'

test('isSafeEnvironmentUrl enforces HTTPS, port 443, and strict host allowlist', () => {
  assert.equal(isSafeEnvironmentUrl('https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json'), true)
  assert.equal(isSafeEnvironmentUrl('https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html'), true)
  assert.equal(isSafeEnvironmentUrl('https://pds-ppi.igpp.ucla.edu/mission/MSL/MSL/RAD'), true)
  assert.equal(isSafeEnvironmentUrl('https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/MARS/mcs.html'), true)

  assert.equal(isSafeEnvironmentUrl('http://mars.nasa.gov/rss/api/'), false)
  assert.equal(isSafeEnvironmentUrl('javascript:alert(1)'), false)
  assert.equal(isSafeEnvironmentUrl('https://evil.example.com/a'), false)
  assert.equal(isSafeEnvironmentUrl('https://mars.nasa.gov:8443/a'), false)
  assert.equal(isSafeEnvironmentUrl('https://user:pass@mars.nasa.gov/a'), false)
  assert.equal(isSafeEnvironmentUrl('https://mars.nasa.gov\\evil'), false)
  assert.equal(isSafeEnvironmentUrl('https://mars.nasa.gov/\r\nx'), false)
  assert.equal(isSafeEnvironmentUrl(null), false)
})

test('environment labels and retrieval modes never imply live spacecraft telemetry', () => {
  const labels = [
    ...Object.values(ENV_DOMAIN_LABELS),
    ...Object.values(ENV_CLASSIFICATION_LABELS),
    ...Object.values(ENV_FRESHNESS_LABELS),
    ...Object.values(ENV_ACCESS_LABELS),
    ...Object.values(ENV_SOURCE_FEED_STATUS_LABELS),
    formatEnvRetrievalMode('direct_fetch'),
    formatEnvRetrievalMode('fresh_cache'),
    formatEnvRetrievalMode('stale_fallback'),
    formatEnvRetrievalMode('catalogue_only'),
    formatEnvCacheStatus('bypassed_direct_fetch'),
    formatEnvCacheStatus('fresh_local_cache'),
    formatEnvCacheStatus('stale_cache_fallback'),
    formatEnvCacheStatus('unavailable'),
  ]
  for (const label of labels) {
    assert.doesNotMatch(label, /\blive\b/i, `Label must not imply live telemetry: ${label}`)
  }
  assert.doesNotMatch(formatEnvRetrievalMode('fresh_cache'), /\bfresh\b/i)
  assert.doesNotMatch(formatEnvCacheStatus('fresh_local_cache'), /\bfresh\b/i)
  assert.equal(ENV_ACCESS_LABELS.verified_api, 'Reachable JSON endpoint')
})

test('formatEnvMetric handles null, undefined, and non-finite numbers honestly', () => {
  assert.equal(formatEnvMetric(null, 'Pa'), 'N/A')
  assert.equal(formatEnvMetric(undefined, 'Pa'), 'N/A')
  assert.equal(formatEnvMetric(Number.NaN, '°C'), 'N/A')
  assert.equal(formatEnvMetric(Number.POSITIVE_INFINITY, 'Pa'), 'N/A')
  assert.equal(formatEnvMetric(777, 'Pa'), '777 Pa')
})

test('environment API helpers clamp limits and encode parameters safely', async () => {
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
    await fetchEnvironmentObservations({ domain: 'radiation_space', page: -1, pageSize: 200 })
    await fetchRoverWeather('msl-curiosity', { limit: 500, offset: -5, solMin: 4990, solMax: null })
    await fetchEnvironmentSynthesis('weather_dust')

    assert.match(calls[0], /\/api\/v1\/environment\/intelligence\/observations\?domain=radiation_space&page=0&page_size=48/)
    assert.match(calls[1], /\/api\/v1\/environment\/intelligence\/rover-weather\/msl-curiosity\?limit=180&offset=0&sol_min=4990$/)
    assert.match(calls[2], /\/api\/v1\/environment\/intelligence\/synthesis\?domain=weather_dust$/)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('MarsEnvironmentPanel, CSS tokens, and workspace wiring preserve security and a11y invariants', () => {
  const panelSrc = readFileSync(new URL('./MarsEnvironmentPanel.tsx', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('./mars-environment.css', import.meta.url), 'utf8')
  const wsSrc = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')

  assert.doesNotMatch(panelSrc, /dangerouslySetInnerHTML/)
  assert.match(panelSrc, /isSafeEnvironmentUrl\(/)
  assert.match(panelSrc, /rel="noopener noreferrer"/)
  assert.match(panelSrc, /Stale upstream data/)
  assert.match(panelSrc, /Source disclaimer \(CAB \/ NASA\)/)
  assert.doesNotMatch(cssSrc, /--(ink|mars|cyan)\b/)

  assert.match(wsSrc, /MarsEnvironmentPanel/)
  assert.match(wsSrc, /id="ws-tab-environment"/)
  assert.match(wsSrc, /onOpenActiveMissions=\{\(\) => setWorkspaceTab\('missions'\)\}/)
  assert.match(wsSrc, /onOpenArchives=\{\(\) => setWorkspaceTab\('archives'\)\}/)
  assert.match(wsSrc, /onOpenCatalogue=\{\(\) => onOpenView\('resources'\)\}/)
})

test('MarsEnvironmentPanel separates all five freshness and provenance axes visibly', () => {
  const panelSrc = readFileSync(new URL('./MarsEnvironmentPanel.tsx', import.meta.url), 'utf8')

  assert.match(panelSrc, /Upstream observation freshness/)
  assert.match(panelSrc, /Local cache status/)
  assert.match(panelSrc, /Latest retrieval/)
  assert.match(panelSrc, /Source availability/)
  assert.match(panelSrc, /Temporal coverage/)
  assert.match(panelSrc, /weatherData\.retrieved_at_utc/)
  assert.match(panelSrc, /weatherData\.cache_age_seconds/)
  assert.match(panelSrc, /weatherData\.summary\?\.observation_age_days/)
  assert.match(panelSrc, /weatherData\.summary\.stale_threshold_days/)
  assert.match(panelSrc, /ENV_SOURCE_FEED_STATUS_LABELS\[src\.operational_or_archival\]/)
  assert.match(panelSrc, /Static catalogue vs\. runtime freshness:/)
  assert.match(panelSrc, /Snapshot \(/)
  assert.match(panelSrc, /Runtime check:/)
  assert.match(panelSrc, /runtimeWeatherBySource/)
  assert.equal(ENV_SOURCE_FEED_STATUS_LABELS.stale_public_feed, 'Stale at catalogue check')
  assert.doesNotMatch(panelSrc, />\s*LIVE\s*</i)
})
