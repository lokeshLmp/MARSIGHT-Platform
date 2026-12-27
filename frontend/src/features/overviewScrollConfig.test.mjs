import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  OVERVIEW_CHAPTERS,
  OVERVIEW_SCROLL_LIMITS,
  computeClampedProgress,
  computeElementParallaxProgress,
  computeParallaxOffsetPx,
  resolveGlobeInteractionPolicy,
  resolveRevealStaggerMs,
  shouldEnableScrollParallax,
} from './overviewScrollConfig.ts'

test('globe interaction policy lets Overview scroll the page while preserving Map zoom', () => {
  const overview = resolveGlobeInteractionPolicy('overview')
  assert.equal(overview.interceptWheel, false)
  assert.equal(overview.enableCesiumZoom, false)
  assert.equal(overview.touchAction, 'pan-y')
  assert.equal(overview.overscrollBehavior, 'auto')
  assert.match(overview.interactionHint, /SCROLL PAGE/i)

  const map = resolveGlobeInteractionPolicy('map')
  assert.equal(map.interceptWheel, true)
  assert.equal(map.enableCesiumZoom, true)
  assert.equal(map.touchAction, 'none')
  assert.equal(map.overscrollBehavior, 'contain')
  assert.match(map.interactionHint, /SCROLL TO ZOOM/i)
})

test('scroll parallax disables strictly on reduced motion, coarse pointer, small screens, or hidden tabs', () => {
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: false,
      coarsePointer: false,
      viewportWidth: 1440,
      pageVisible: true,
    }),
    true,
  )
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: true,
      coarsePointer: false,
      viewportWidth: 1920,
      pageVisible: true,
    }),
    false,
  )
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: false,
      coarsePointer: true,
      viewportWidth: 1440,
      pageVisible: true,
    }),
    false,
  )
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: false,
      coarsePointer: false,
      viewportWidth: 1023,
      pageVisible: true,
    }),
    false,
  )
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: false,
      coarsePointer: false,
      viewportWidth: 1440,
      pageVisible: false,
    }),
    false,
  )
  assert.equal(
    shouldEnableScrollParallax({
      reducedMotion: false,
      coarsePointer: false,
      viewportWidth: Number.NaN,
      pageVisible: true,
    }),
    false,
  )
})

test('scroll progress and parallax offsets stay strictly clamped and zero when disabled', () => {
  assert.equal(computeClampedProgress(-50, 1000), 0)
  assert.equal(computeClampedProgress(0, 1000), 0)
  assert.equal(computeClampedProgress(500, 1000), 0.5)
  assert.equal(computeClampedProgress(1800, 1000), 1)
  assert.equal(computeClampedProgress(200, 0), 0)
  assert.equal(computeClampedProgress(Number.NaN, 1000), 0)

  assert.equal(computeElementParallaxProgress(250, 400, 900), 0)
  assert.ok(computeElementParallaxProgress(900, 400, 900) < 0)
  assert.ok(computeElementParallaxProgress(-600, 400, 900) > 0)
  assert.equal(computeElementParallaxProgress(5000, 400, 900), -1)
  assert.equal(computeElementParallaxProgress(-5000, 400, 900), 1)
  assert.equal(computeElementParallaxProgress(100, 200, 0), 0)

  assert.equal(computeParallaxOffsetPx(0.8, 18, false), 0)
  assert.equal(computeParallaxOffsetPx(Number.NaN, 18, true), 0)
  assert.equal(computeParallaxOffsetPx(2, 18, true), 18)
  assert.equal(computeParallaxOffsetPx(-2, 18, true), -18)
  assert.equal(computeParallaxOffsetPx(0.5, -18, true), -9)
})

test('reveal stagger is capped and drops to zero under reduced motion', () => {
  assert.equal(resolveRevealStaggerMs(0, false), 0)
  assert.equal(resolveRevealStaggerMs(2, false), OVERVIEW_SCROLL_LIMITS.defaultStaggerStepMs * 2)
  assert.equal(resolveRevealStaggerMs(12, false), OVERVIEW_SCROLL_LIMITS.defaultStaggerCapMs)
  assert.equal(resolveRevealStaggerMs(-3, false), 0)
  assert.equal(resolveRevealStaggerMs(3, true), 0)
})

test('overview chapters define unique, ordered narrative acts', () => {
  assert.equal(OVERVIEW_CHAPTERS.length, 6)
  const ids = new Set(OVERVIEW_CHAPTERS.map((c) => c.id))
  assert.equal(ids.size, OVERVIEW_CHAPTERS.length)
  OVERVIEW_CHAPTERS.forEach((chapter, idx) => {
    assert.equal(chapter.index, String(idx + 1).padStart(2, '0'))
    assert.ok(chapter.label.length > 0 && chapter.label.length <= 20)
  })
})

test('MarsGlobe separates Overview wheel pass-through from Map wheel zoom and Starfield avoids loops', () => {
  const mainSrc = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8')
  const globeSrc = readFileSync(new URL('./MarsGlobe.tsx', import.meta.url), 'utf8')
  const globeCss = readFileSync(new URL('./mars-globe.css', import.meta.url), 'utf8')
  const starfieldSrc = readFileSync(new URL('../shared/ui/SpaceStarfieldBackdrop.tsx', import.meta.url), 'utf8')

  // index.css must precede App so overview-cinematic.css overrides win ties cleanly
  assert.ok(mainSrc.indexOf("'./index.css'") > -1 && mainSrc.indexOf("'./index.css'") < mainSrc.indexOf("'./app/App'"))

  assert.match(globeSrc, /resolveGlobeInteractionPolicy/)
  assert.match(globeSrc, /enableZoom\s*=\s*.*enableCesiumZoom/)
  assert.match(globeSrc, /stopPropagation\(\)/)
  assert.doesNotMatch(globeSrc, /stage\.addEventListener\('wheel',\s*preventWheelScroll,\s*\{\s*passive:\s*false\s*\}\)/)

  assert.match(globeCss, /\.mars-globe\.mode-overview\s+\.globe-stage[\s\S]*?touch-action:\s*pan-y/)
  assert.match(globeCss, /\.mars-globe\.mode-overview\s+\.cesium-widget[\s\S]*?touch-action:\s*pan-y/)
  assert.match(globeCss, /\.mars-globe\.mode-map\s+\.globe-stage[\s\S]*?touch-action:\s*none/)

  // Overscanned draw height keeps scroll parallax seamless; single RAF only for resize coalescing
  assert.match(starfieldSrc, /STARFIELD_OVERSCAN_PX\s*=\s*24/)
  assert.doesNotMatch(starfieldSrc, /tick\s*=|setInterval/)

  // V1.3: Monotonic reveal order (no index % 4 out-of-order pop-in) + predecessor sweep
  const appSrc = readFileSync(new URL('../app/App.tsx', import.meta.url), 'utf8')
  const choreoSrc = readFileSync(new URL('../shared/ui/useScrollChoreography.ts', import.meta.url), 'utf8')
  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
  assert.doesNotMatch(appSrc, /data-reveal-delay=\{String\(index\s*%\s*4\)\}/)
  assert.match(appSrc, /data-reveal-delay=\{String\(index\)\}/)
  assert.match(choreoSrc, /for \(let i = 0; i <= maxIndex; i \+= 1\)/)
  assert.equal(OVERVIEW_SCROLL_LIMITS.revealThreshold, 0.01)

  // V1.4: Atomic theme swap prevents unreadable mid-transition contrast flashes
  assert.match(appSrc, /root\.classList\.add\('theme-switching'\)/)
  assert.match(appSrc, /root\.classList\.remove\('theme-switching'\)/)
  assert.match(indexCss, /html\.theme-switching[\s\S]*?transition-property:\s*none\s*!important/)
  assert.doesNotMatch(indexCss, /overflow-x:\s*clip;\s*transition:\s*background-color/)
})
