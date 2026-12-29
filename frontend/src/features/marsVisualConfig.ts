import type { AnyMarsLayerId } from './marsBasemaps'

export type VisualTheme = 'dark' | 'light'
export type GlobeViewMode = 'overview' | 'map'
export type FlightKind = 'initial_reveal' | 'mode_transition' | 'region_focus'

/**
 * Physically inspired artistic scattering profile for CesiumJS SkyAtmosphere
 * around the Mars IAU 2000 ellipsoid (3,396,190 × 3,396,190 × 3,376,200 m).
 *
 * NOTE: Visualization approximation only — NOT live atmospheric dust or
 * weather telemetry.
 */
export type MarsAtmosphereProfile = {
  show: boolean
  lightIntensity: number
  rayleighCoefficient: [number, number, number]
  mieCoefficient: [number, number, number]
  rayleighScaleHeight: number
  mieScaleHeight: number
  mieAnisotropy: number
  hueShift: number
  saturationShift: number
  brightnessShift: number
  showGroundAtmosphere: boolean
  groundLightIntensity: number
}

/**
 * Artistic presentation lighting profile for Cesium DirectionalLight.
 * Intentionally separated from NASA GISS Mars24 / ephemeris solar geometry.
 */
export type MarsLightingProfile = {
  azimuthOffsetRad: number
  zOffset: number
  intensity: number
  colorRgb: [number, number, number]
  disclosure: string
}

export type ImageryVisualTuning = {
  brightness: number
  contrast: number
  gamma: number
  saturation: number
  fadeInOnShow: boolean
}

export const ARTISTIC_LIGHTING_DISCLOSURE =
  'Artistic orbital lighting (not real-time Mars solar telemetry)'

export const MARS_ATMOSPHERE_DISCLOSURE =
  'Illustrative limb scattering approximation (not live weather or dust telemetry)'

/**
 * Neutral warm Mars mid-tone used for Globe.baseColor instead of dark espresso
 * (#1e110d) to avoid dark premultiplied-alpha edge fringes at grazing limbs
 * while preserving natural directional lighting and night-side shading.
 */
export const MARS_GLOBE_BASE_COLOR = '#8f624f'

export const CAMERA_CHOREOGRAPHY = {
  initialRevealDistanceFactor: 1.18,
  initialRevealLonOffsetDeg: -14,
  initialRevealDurationSec: 1.35,
  modeTransitionDurationSec: 0.95,
  regionFocusDurationSec: 1.25,
  overviewMinZoomFactor: 0.22,
  mapMinZoomMeters: 1_500,
  layerFadeDurationMs: 320,
} as const

/**
 * Thin, dust-tinted CO2 limb scattering profiles tuned separately for
 * deep-space Dark Mode and mineral-ivory Light Mode backgrounds.
 */
export function getMarsAtmosphereProfile(
  theme: VisualTheme,
  mode: GlobeViewMode,
): MarsAtmosphereProfile {
  const isOverview = mode === 'overview'
  // NOTE: CesiumJS 1.130 SkyAtmosphereFS forces opaque outer alpha via
  // mix(color.b, 1.0, color.a) when the globe is opaque. With Mars's weak blue
  // Rayleigh scattering on a transparent WebGL canvas, that produces a visible
  // 2–3 px darker-than-space black rim ring around all 360° of the limb in
  // Dark Mode and a dark fringe in Light Mode. Keep the outer SkyAtmosphere
  // shell disabled in both themes and rely on clean ground-atmosphere
  // scattering with neutral brightnessShift (0.0) inside Mars's silhouette.
  if (theme === 'light') {
    return {
      show: false,
      lightIntensity: isOverview ? 9.5 : 7.0,
      rayleighCoefficient: [2.1e-5, 1.3e-5, 0.85e-5],
      mieCoefficient: [1.8e-5, 1.18e-5, 0.82e-5],
      rayleighScaleHeight: isOverview ? 10_000 : 8_800,
      mieScaleHeight: isOverview ? 3_800 : 3_200,
      mieAnisotropy: 0.72,
      hueShift: 0.0,
      saturationShift: -0.14,
      brightnessShift: 0.0,
      showGroundAtmosphere: true,
      groundLightIntensity: isOverview ? 4.0 : 2.5,
    }
  }

  return {
    show: false,
    lightIntensity: isOverview ? 14.0 : 10.5,
    rayleighCoefficient: [2.4e-5, 1.35e-5, 0.92e-5],
    mieCoefficient: [2.2e-5, 1.32e-5, 0.88e-5],
    rayleighScaleHeight: isOverview ? 11_800 : 9_600,
    mieScaleHeight: isOverview ? 4_800 : 3_600,
    mieAnisotropy: 0.78,
    hueShift: 0.0,
    saturationShift: -0.08,
    brightnessShift: 0.0,
    showGroundAtmosphere: true,
    groundLightIntensity: isOverview ? 5.5 : 3.5,
  }
}

/**
 * Overview uses a deeper raking terminator for natural planetary volume;
 * Map uses balanced survey illumination so craters and scientific overlays stay readable.
 */
export function getMarsLightingProfile(mode: GlobeViewMode): MarsLightingProfile {
  if (mode === 'overview') {
    return {
      azimuthOffsetRad: -1.02,
      zOffset: 0.22,
      intensity: 2.65,
      colorRgb: [1.0, 0.94, 0.875],
      disclosure: ARTISTIC_LIGHTING_DISCLOSURE,
    }
  }

  return {
    azimuthOffsetRad: -0.42,
    zOffset: 0.36,
    intensity: 2.35,
    colorRgb: [1.0, 0.97, 0.935],
    disclosure: ARTISTIC_LIGHTING_DISCLOSURE,
  }
}

/**
 * Subtle per-layer visual calibration preserving scientific color meaning.
 * Geologic interpretation overlays remain strictly neutral/ungraded.
 */
export function getImageryVisualTuning(
  layerId: AnyMarsLayerId,
  mode: GlobeViewMode,
): ImageryVisualTuning {
  if (layerId === 'sim3292_geology') {
    return { brightness: 1.0, contrast: 1.0, gamma: 1.0, saturation: 1.0, fadeInOnShow: false }
  }
  if (layerId === 'viking_vis') {
    return {
      brightness: mode === 'overview' ? 1.22 : 1.18,
      contrast: mode === 'overview' ? 1.1 : 1.06,
      gamma: 1.06,
      saturation: mode === 'overview' ? 1.06 : 1.02,
      fadeInOnShow: false,
    }
  }
  if (layerId === 'mola_shade' || layerId === 'mola_hrsc_blend') {
    return {
      brightness: 1.12,
      contrast: 1.08,
      gamma: 1.04,
      saturation: 1.04,
      fadeInOnShow: true,
    }
  }
  if (layerId === 'themis_day_ir' || layerId === 'themis_night_ir') {
    return {
      brightness: 1.14,
      contrast: 1.1,
      gamma: 1.03,
      saturation: 1.0,
      fadeInOnShow: true,
    }
  }
  if (layerId === 'ctx_global_caltech') {
    return {
      brightness: 1.12,
      contrast: 1.08,
      gamma: 1.04,
      saturation: 1.0,
      fadeInOnShow: true,
    }
  }
  // Bounded HiRISE / CTX landing-site orthomosaics
  return {
    brightness: 1.12,
    contrast: 1.06,
    gamma: 1.03,
    saturation: 1.0,
    fadeInOnShow: true,
  }
}

export function resolveFlightDuration(kind: FlightKind, reducedMotion: boolean): number {
  if (reducedMotion) return 0
  if (kind === 'initial_reveal') return CAMERA_CHOREOGRAPHY.initialRevealDurationSec
  if (kind === 'mode_transition') return CAMERA_CHOREOGRAPHY.modeTransitionDurationSec
  return CAMERA_CHOREOGRAPHY.regionFocusDurationSec
}

export type FlightController = {
  begin: () => number
  cancel: () => number
  isCurrent: (token: number) => boolean
  currentToken: () => number
}

/**
 * Lightweight monotonic token tracker preventing overlapping or cancelled
 * camera transitions from completing stale callbacks or overriding manual input.
 */
export function createFlightController(): FlightController {
  let token = 0
  return {
    begin() {
      token += 1
      return token
    },
    cancel() {
      token += 1
      return token
    },
    isCurrent(candidate) {
      return candidate === token
    },
    currentToken() {
      return token
    },
  }
}

export type StarPoint = {
  xFrac: number
  yFrac: number
  radiusPx: number
  alpha: number
  tint: 'ivory' | 'cool' | 'amber'
}

export function shouldShowStarfield(theme: VisualTheme, active: boolean): boolean {
  return theme === 'dark' && active
}

/**
 * Deterministic PRNG (Mulberry32) so the subtle deep-space starfield stays
 * visually stable across renders and unit tests with zero flicker or Math.random churn.
 */
export function generateStarfieldPoints(seed = 20260730, count = 120): StarPoint[] {
  const safeCount = Math.max(0, Math.min(240, Math.floor(count)))
  let state = seed >>> 0
  const next = () => {
    state += 0x6d2b79f5
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const stars: StarPoint[] = []
  for (let i = 0; i < safeCount; i += 1) {
    const mag = next()
    // Power-law bias: most stars are quiet pinpoint background dots
    const radiusPx = 0.45 + Math.pow(mag, 3.2) * 1.15
    const alpha = 0.08 + Math.pow(mag, 2.2) * 0.42
    const tintRoll = next()
    const tint: StarPoint['tint'] = tintRoll > 0.78 ? 'cool' : tintRoll > 0.9 ? 'amber' : 'ivory'
    stars.push({
      xFrac: next(),
      yFrac: next(),
      radiusPx: Number(radiusPx.toFixed(3)),
      alpha: Number(alpha.toFixed(3)),
      tint,
    })
  }
  return stars
}

export function lerpNumber(current: number, target: number, factor: number): number {
  const clamped = Math.max(0, Math.min(1, factor))
  return current + (target - current) * clamped
}

export type CesiumRenderLifecycleState = {
  mounted: boolean
  active: boolean
  documentVisible: boolean
  inViewport: boolean
}

/**
 * Gates Cesium's default WebGL render loop so inactive views, hidden tabs,
 * and off-screen globe instances stop consuming GPU cycles while active
 * visible globes resume immediately.
 */
export function shouldRunCesiumRenderLoop(state: CesiumRenderLifecycleState): boolean {
  return state.mounted && state.active && state.documentVisible && state.inViewport
}

export const OVERVIEW_SHORTER_AXIS_FOV_RAD = (58 * Math.PI) / 180
export const MAX_PERSPECTIVE_FOV_RAD = (108 * Math.PI) / 180

/**
 * Computes Cesium PerspectiveFrustum.fov (which Cesium interprets as horizontal
 * FOV when width > height, and vertical FOV when height >= width) so the
 * shorter viewport axis preserves at least `targetShorterAxisFovRad` regardless
 * of aspect ratio — preventing polar clipping on short/wide mobile canvases.
 */
export function computeSyncedPerspectiveFov(
  width: number,
  height: number,
  targetShorterAxisFovRad = OVERVIEW_SHORTER_AXIS_FOV_RAD,
  maxFovRad = MAX_PERSPECTIVE_FOV_RAD,
): { aspectRatio: number; fov: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }
  const aspectRatio = width / height
  const longerFactor = Math.max(aspectRatio, 1 / aspectRatio)
  const fov = Math.min(maxFovRad, 2 * Math.atan(Math.tan(targetShorterAxisFovRad / 2) * longerFactor))
  return { aspectRatio, fov }
}
