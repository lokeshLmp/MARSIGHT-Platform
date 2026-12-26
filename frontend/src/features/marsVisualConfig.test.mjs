import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARTISTIC_LIGHTING_DISCLOSURE,
  CAMERA_CHOREOGRAPHY,
  MARS_ATMOSPHERE_DISCLOSURE,
  createFlightController,
  generateStarfieldPoints,
  getImageryVisualTuning,
  getMarsAtmosphereProfile,
  getMarsLightingProfile,
  lerpNumber,
  resolveFlightDuration,
  shouldShowStarfield,
} from './marsVisualConfig.ts'

test('Mars atmosphere profiles stay bounded and restrained across Dark and Light themes', () => {
  const modes = ['overview', 'map']
  const themes = ['dark', 'light']
  for (const theme of themes) {
    for (const mode of modes) {
      const p = getMarsAtmosphereProfile(theme, mode)
      assert.equal(p.show, theme === 'dark', `${theme}/${mode} outer SkyAtmosphere should only show in dark mode`)
      assert.equal(p.showGroundAtmosphere, true)
      assert.ok(p.lightIntensity > 0 && p.lightIntensity < 25, `${theme}/${mode} lightIntensity out of restrained range`)
      assert.ok(p.rayleighScaleHeight >= 5_000 && p.rayleighScaleHeight <= 15_000)
      assert.ok(p.mieScaleHeight >= 1_500 && p.mieScaleHeight <= 8_000)
      assert.ok(p.mieAnisotropy > -1 && p.mieAnisotropy < 1)
      assert.ok(p.brightnessShift < 0, 'Atmosphere brightness must remain subdued below default Earth haze')
      for (const c of p.rayleighCoefficient) assert.ok(c > 0 && c < 1e-4)
      for (const c of p.mieCoefficient) assert.ok(c > 0 && c < 1e-4)
    }
  }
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
