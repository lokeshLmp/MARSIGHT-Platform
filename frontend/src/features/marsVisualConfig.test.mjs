import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  ARTISTIC_LIGHTING_DISCLOSURE,
  CAMERA_CHOREOGRAPHY,
  MARS_ATMOSPHERE_DISCLOSURE,
  MARS_GLOBE_BASE_COLOR,
  computeSyncedPerspectiveFov,
  createFlightController,
  generateStarfieldPoints,
  getImageryVisualTuning,
  getMarsAtmosphereProfile,
  getMarsLightingProfile,
  lerpNumber,
  resolveFlightDuration,
  shouldRunCesiumRenderLoop,
  shouldShowStarfield,
} from './marsVisualConfig.ts'

test('Mars atmosphere profiles disable SkyAtmosphere rim bug and stay restrained across Dark and Light themes', () => {
  const modes = ['overview', 'map']
  const themes = ['dark', 'light']
  for (const theme of themes) {
    for (const mode of modes) {
      const p = getMarsAtmosphereProfile(theme, mode)
      assert.equal(p.show, false, `${theme}/${mode} outer SkyAtmosphere must stay off to prevent CesiumJS 1.130 black limb ring`)
      assert.equal(p.showGroundAtmosphere, true)
      assert.equal(p.brightnessShift, 0, `${theme}/${mode} brightnessShift must stay neutral (0) to avoid dark grazing limb`)
      assert.ok(p.lightIntensity > 0 && p.lightIntensity < 20, `${theme}/${mode} lightIntensity out of restrained range`)
      assert.ok(p.groundLightIntensity > 0 && p.groundLightIntensity <= 6, `${theme}/${mode} groundLightIntensity out of restrained range`)
      assert.ok(p.rayleighScaleHeight >= 5_000 && p.rayleighScaleHeight <= 15_000)
      assert.ok(p.mieScaleHeight >= 1_500 && p.mieScaleHeight <= 8_000)
      assert.ok(p.mieAnisotropy > -1 && p.mieAnisotropy < 1)
      for (const c of p.rayleighCoefficient) assert.ok(c > 0 && c < 1e-4)
      for (const c of p.mieCoefficient) assert.ok(c > 0 && c < 1e-4)
    }
  }
  assert.equal(MARS_GLOBE_BASE_COLOR, '#8f624f')
  // Light mode must be calmer than Dark mode against mineral ivory
  assert.ok(
    getMarsAtmosphereProfile('light', 'overview').lightIntensity <
      getMarsAtmosphereProfile('dark', 'overview').lightIntensity,
  )
  // Mars dust scattering emphasizes red over blue (unlike Earth default)
  const darkOv = getMarsAtmosphereProfile('dark', 'overview')
  assert.ok(darkOv.rayleighCoefficient[0] > darkOv.rayleighCoefficient[2])
  assert.match(MARS_ATMOSPHERE_DISCLOSURE.toLowerCase(), /not live weather/)
})

test('shouldRunCesiumRenderLoop pauses inactive, hidden, unmounted, and off-screen globes', () => {
  assert.equal(
    shouldRunCesiumRenderLoop({ mounted: true, active: true, documentVisible: true, inViewport: true }),
    true,
  )
  assert.equal(
    shouldRunCesiumRenderLoop({ mounted: false, active: true, documentVisible: true, inViewport: true }),
    false,
  )
  assert.equal(
    shouldRunCesiumRenderLoop({ mounted: true, active: false, documentVisible: true, inViewport: true }),
    false,
  )
  assert.equal(
    shouldRunCesiumRenderLoop({ mounted: true, active: true, documentVisible: false, inViewport: true }),
    false,
  )
  assert.equal(
    shouldRunCesiumRenderLoop({ mounted: true, active: true, documentVisible: true, inViewport: false }),
    false,
  )

  const globeSrc = readFileSync(new URL('./MarsGlobe.tsx', import.meta.url), 'utf8')
  const globeCss = readFileSync(new URL('./mars-globe.css', import.meta.url), 'utf8')
  const overviewCss = readFileSync(new URL('./overview-cinematic.css', import.meta.url), 'utf8')
  assert.match(globeSrc, /MARS_GLOBE_BASE_COLOR/)
  assert.match(globeSrc, /premultipliedAlpha:\s*false/)
  assert.match(globeSrc, /Color\.fromBytes\(233,\s*226,\s*213,\s*0\)/)
  assert.doesNotMatch(globeCss, /\.globe-stage::after/)
  assert.doesNotMatch(overviewCss, /\.globe-stage-shell\.in-overview::before/)
  assert.match(globeSrc, /shouldRunCesiumRenderLoop\(/)
  assert.match(globeSrc, /activeViewer\.useDefaultRenderLoop\s*=\s*shouldRun/)
  assert.match(globeSrc, /visibilityObserver\?\.disconnect\(\)/)
  assert.match(globeSrc, /removeEventListener\('visibilitychange',\s*onVisibilityChange\)/)
  assert.match(globeSrc, /activeViewer\.scene\.requestRender\(\)/)
})

test('artistic lighting separates overview drama from map readability and carries honesty disclosure', () => {
  const ov = getMarsLightingProfile('overview')
  const map = getMarsLightingProfile('map')
  assert.ok(Math.abs(ov.azimuthOffsetRad) > Math.abs(map.azimuthOffsetRad))
  assert.equal(ov.disclosure, ARTISTIC_LIGHTING_DISCLOSURE)
  assert.equal(map.disclosure, ARTISTIC_LIGHTING_DISCLOSURE)
  assert.match(ARTISTIC_LIGHTING_DISCLOSURE.toLowerCase(), /not real-time mars solar telemetry/)
})

test('scientific geology overlay remains completely ungraded while basemaps calibrate cleanly', () => {
  const geo = getImageryVisualTuning('sim3292_geology', 'map')
  assert.equal(geo.brightness, 1.0)
  assert.equal(geo.contrast, 1.0)
  assert.equal(geo.gamma, 1.0)
  assert.equal(geo.saturation, 1.0)
  assert.equal(geo.fadeInOnShow, false)

  const vikingOv = getImageryVisualTuning('viking_vis', 'overview')
  assert.equal(vikingOv.fadeInOnShow, false)
  assert.ok(vikingOv.contrast >= 1.05 && vikingOv.contrast <= 1.15)

  const mola = getImageryVisualTuning('mola_shade', 'map')
  assert.equal(mola.fadeInOnShow, true)
})

test('flight durations obey reduced motion and flight controller cancels stale flights', () => {
  assert.equal(resolveFlightDuration('initial_reveal', true), 0)
  assert.equal(resolveFlightDuration('mode_transition', true), 0)
  assert.equal(resolveFlightDuration('region_focus', true), 0)
  assert.equal(resolveFlightDuration('initial_reveal', false), CAMERA_CHOREOGRAPHY.initialRevealDurationSec)
  assert.equal(resolveFlightDuration('mode_transition', false), CAMERA_CHOREOGRAPHY.modeTransitionDurationSec)
  assert.equal(resolveFlightDuration('region_focus', false), CAMERA_CHOREOGRAPHY.regionFocusDurationSec)

  const ctrl = createFlightController()
  const t1 = ctrl.begin()
  assert.equal(ctrl.isCurrent(t1), true)
  const t2 = ctrl.begin()
  assert.equal(ctrl.isCurrent(t1), false)
  assert.equal(ctrl.isCurrent(t2), true)
  ctrl.cancel()
  assert.equal(ctrl.isCurrent(t2), false)
})

test('starfield is deterministic, restrained, capped, and strictly disabled in Light Mode', () => {
  assert.equal(shouldShowStarfield('light', true), false)
  assert.equal(shouldShowStarfield('dark', false), false)
  assert.equal(shouldShowStarfield('dark', true), true)

  const a = generateStarfieldPoints(42, 80)
  const b = generateStarfieldPoints(42, 80)
  assert.deepEqual(a, b)
  assert.equal(a.length, 80)
  assert.equal(generateStarfieldPoints(42, 9999).length, 240)
  for (const s of a) {
    assert.ok(s.xFrac >= 0 && s.xFrac <= 1)
    assert.ok(s.yFrac >= 0 && s.yFrac <= 1)
    assert.ok(s.alpha > 0 && s.alpha <= 0.55)
    assert.ok(s.radiusPx >= 0.45 && s.radiusPx <= 1.65)
  }
})

test('lerpNumber clamps blend factor safely', () => {
  assert.equal(lerpNumber(0, 10, 0.5), 5)
  assert.equal(lerpNumber(2, 10, -1), 2)
  assert.equal(lerpNumber(2, 10, 2), 10)
})

test('computeSyncedPerspectiveFov prevents polar clipping across desktop, tablet, and mobile viewports', () => {
  // Default Overview distance ratio d / R_eq = 2.32 => Mars angular radius = asin(1/2.32)
  const marsHalfAngleRad = Math.asin(1 / 2.32)
  const cases = [
    ['1920x1080', 550, 530],
    ['1440x900', 480, 520],
    ['1280x800', 420, 515],
    ['768x1024', 440, 400],
    ['820x1180', 440, 400],
    ['520x900', 440, 276],
    ['430x932', 391, 267],
    ['390x844', 351, 242],
    ['375x812', 336, 232],
    ['360x800', 321, 223],
  ]
  for (const [label, w, h] of cases) {
    const res = computeSyncedPerspectiveFov(w, h)
    assert.ok(res, `${label} should return valid frustum parameters`)
    const fovy = res.aspectRatio >= 1 ? 2 * Math.atan(Math.tan(res.fov / 2) / res.aspectRatio) : res.fov
    const fovx = res.aspectRatio >= 1 ? res.fov : 2 * Math.atan(Math.tan(res.fov / 2) * res.aspectRatio)
    const fillY = Math.tan(marsHalfAngleRad) / Math.tan(fovy / 2)
    const fillX = Math.tan(marsHalfAngleRad) / Math.tan(fovx / 2)
    assert.ok(fillY < 0.9, `${label} fillY=${(fillY * 100).toFixed(1)}% leaves insufficient polar margin`)
    assert.ok(fillX < 0.9, `${label} fillX=${(fillX * 100).toFixed(1)}% leaves insufficient limb margin`)
  }
  assert.equal(computeSyncedPerspectiveFov(0, 242), null)
  assert.equal(computeSyncedPerspectiveFov(351, 0), null)

  // Regression guards for lifecycle sync, listener cleanup, and unique banner landmark
  const globeSrc = readFileSync(new URL('./MarsGlobe.tsx', import.meta.url), 'utf8')
  assert.match(globeSrc, /frustum\.aspectRatio\s*=\s*synced\.aspectRatio/)
  assert.match(globeSrc, /removeEventListener\('resize',\s*onWindowResize\)/)
  assert.match(globeSrc, /removeEventListener\('orientationchange',\s*onWindowResize\)/)
  assert.match(globeSrc, /isStageNearViewport/)
  const intelSrc = readFileSync(new URL('./MarsIntelligenceWorkspace.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(intelSrc, /<header\s+className="intel-ws-header"/)
})
