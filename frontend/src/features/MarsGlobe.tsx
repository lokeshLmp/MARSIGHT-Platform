import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CallbackProperty,
  CameraEventType,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  DirectionalLight,
  DistanceDisplayCondition,
  DynamicAtmosphereLightingType,
  EasingFunction,
  Ellipsoid,
  Entity,
  GeographicTilingScheme,
  Globe,
  ImageryLayer,
  Math as CesiumMath,
  PerspectiveFrustum,
  PolygonHierarchy,
  PolylineDashMaterialProperty,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  SingleTileImageryProvider,
  SkyAtmosphere,
  UrlTemplateImageryProvider,
  Viewer,
} from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { apiUrl } from '../shared/apiClient'
import type { MarsRegionId, ScienceTarget } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { MarsightMark } from '../shared/ui/MarsightMark'
import {
  GEOLOGY_OVERLAY_LAYER,
  MARS_BASEMAP_LAYERS,
  SITE_HIGHRES_MOSAICS,
  getMarsLayerById,
  type AnyMarsLayerId,
  type GlobeFocusTarget,
  type GlobeFootprint,
  type GlobeRouteWaypoint,
  type MarsBasemapLayerId,
  type MarsLayerDefinition,
} from './marsBasemaps'
import {
  EXPLORATION_LEVEL_META,
  createLayerErrorTracker,
  extractFootprintRings,
  resolveExplorationLevel,
  resolveProgressiveLayerStack,
  type ExplorationLevelId,
  type ExplorationMode,
  type RegionalStyleId,
} from './marsExplorationLevels'
import {
  buildRouteCoverageOverlay,
  type RouteCoverageSpan,
  type RouteDtmTransitionMarker,
  type RouteGapMarker,
} from './routeCoverageGeometry'
import {
  ARTISTIC_LIGHTING_DISCLOSURE,
  CAMERA_CHOREOGRAPHY,
  MARS_ATMOSPHERE_DISCLOSURE,
  MARS_GLOBE_BASE_COLOR,
  computeSyncedPerspectiveFov,
  createFlightController,
  getImageryVisualTuning,
  getMarsAtmosphereProfile,
  getMarsLightingProfile,
  lerpNumber,
  resolveFlightDuration,
  shouldRunCesiumRenderLoop,
  type GlobeViewMode,
  type VisualTheme,
} from './marsVisualConfig'
import { resolveGlobeInteractionPolicy } from './overviewScrollConfig'
import type { RouteEvaluationResult } from './terrainApi'
import './mars-globe.css'

export {
  MARS_BASEMAP_LAYERS,
  type GlobeFocusTarget,
  type GlobeFootprint,
  type GlobeRouteWaypoint,
  type MarsBasemapLayerId,
}

export const MARS_ELLIPSOID = new Ellipsoid(3_396_190, 3_396_190, 3_376_200)
const DEFAULT_CAMERA_LON_DEG = 18
const DEFAULT_CAMERA_LAT_DEG = 8
const DEFAULT_CAMERA_HEIGHT_M = MARS_ELLIPSOID.maximumRadius * 1.32
const AUTO_ROTATE_RAD_PER_SEC = 0.085
const RESUME_ROTATION_DELAY_MS = 1600
const IMAGERY_TIMEOUT_MS = 18_000
const VIEWPORT_DEBOUNCE_MS = 450

const CANONICAL_LAYER_ORDER: AnyMarsLayerId[] = [
  'viking_vis',
  'mola_shade',
  'mola_hrsc_blend',
  'themis_day_ir',
  'themis_night_ir',
  'ctx_global_caltech',
  ...SITE_HIGHRES_MOSAICS.map((s) => s.id),
  GEOLOGY_OVERLAY_LAYER.id,
]

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const ROUTE_COLORS = {
  valid: '#4ec9a0',
  nodata: '#e6a94b',
  out_of_coverage: '#c96f80',
  unevaluated: '#d8916b',
  transition: '#7ce7ff',
} as const

// Non-color-only SVG marker icons (inline data URLs — zero network requests, zero deps)
const NODATA_DIAMOND_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">' +
      '<polygon points="11,2 20,11 11,20 2,11" fill="#14110b" stroke="#e6a94b" stroke-width="2.5"/>' +
      '<circle cx="11" cy="11" r="2.2" fill="#e6a94b"/></svg>',
  )

const OOB_RING_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">' +
      '<circle cx="11" cy="11" r="8" fill="#180e11" stroke="#c96f80" stroke-width="2.3"/>' +
      '<line x1="7.5" y1="7.5" x2="14.5" y2="14.5" stroke="#c96f80" stroke-width="2.1"/>' +
      '<line x1="14.5" y1="7.5" x2="7.5" y2="14.5" stroke="#c96f80" stroke-width="2.1"/></svg>',
  )

const DTM_TRANSITION_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">' +
      '<polygon points="13,2 24,13 13,24 2,13" fill="#0b161b" stroke="#7ce7ff" stroke-width="2.4"/>' +
      '<polygon points="13,7 19,13 13,19 7,13" fill="#7ce7ff"/></svg>',
  )

// Non-color-only SVG icons for curated science targets (P3-P0.3):
// observed = filled ringed circle, candidate = open diamond, selected = luminous outer halo
const OBSERVED_TARGET_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">' +
      '<circle cx="11" cy="11" r="7.5" fill="#0d1a16" stroke="#73c6a3" stroke-width="2.2"/>' +
      '<circle cx="11" cy="11" r="3.4" fill="#73c6a3"/></svg>',
  )

const OBSERVED_TARGET_SELECTED_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30">' +
      '<circle cx="15" cy="15" r="12.5" fill="rgba(115,198,163,0.18)" stroke="#d6f5e8" stroke-width="2"/>' +
      '<circle cx="15" cy="15" r="7.2" fill="#0d1a16" stroke="#73c6a3" stroke-width="2.4"/>' +
      '<circle cx="15" cy="15" r="3.3" fill="#d6f5e8"/></svg>',
  )

const CANDIDATE_TARGET_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">' +
      '<polygon points="11,3 19,11 11,19 3,11" fill="#1b140c" stroke="#e2a45b" stroke-width="2.2"/>' +
      '<circle cx="11" cy="11" r="1.8" fill="none" stroke="#e2a45b" stroke-width="1.6"/></svg>',
  )

const CANDIDATE_TARGET_SELECTED_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30">' +
      '<polygon points="15,2 28,15 15,28 2,15" fill="rgba(226,164,91,0.18)" stroke="#fae3c2" stroke-width="2"/>' +
      '<polygon points="15,7 23,15 15,23 7,15" fill="#1b140c" stroke="#e2a45b" stroke-width="2.3"/>' +
      '<circle cx="15" cy="15" r="2.2" fill="#fae3c2"/></svg>',
  )

type SelectedRouteInspect =
  | { kind: 'span'; data: RouteCoverageSpan }
  | { kind: 'gap'; data: RouteGapMarker }
  | { kind: 'transition'; data: RouteDtmTransitionMarker }

function formatPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Unavailable'
  return `${(value * 100).toFixed(1)}%`
}

function formatCoverageStateLabel(state: string): string {
  if (state === 'valid') return 'Valid sampled span'
  if (state === 'nodata') return 'NoData / unverified gap'
  if (state === 'out_of_coverage') return 'Out of DTM coverage'
  return 'Unevaluated baseline'
}

export type ViewportExploreEvent = {
  bounds: [number, number, number, number]
  center: MarsCoordinate
  altitudeKm: number
  level: ExplorationLevelId
}

export type ActiveCogOverlaySpec = {
  itemId: string
  collection: string
  previewUrl: string
  bounds: [number, number, number, number]
  mode: 'hillshade' | 'elevation_relief'
}

export type MarsLandmark = {
  id: string
  name: string
  subtitle: string
  latDeg: number
  lonDeg: number
  heightMeters: number
}

export type MarsGlobeProps = {
  mode: 'overview' | 'map'
  active: boolean
  theme?: VisualTheme
  basemapLayer?: MarsBasemapLayerId
  onBasemapLayerChange?: (layer: MarsBasemapLayerId) => void
  explorationMode?: ExplorationMode
  regionalStyle?: RegionalStyleId
  showGeologyOverlay?: boolean
  geologyAvailable?: boolean
  geologyAlpha?: number
  activeCogOverlay?: ActiveCogOverlaySpec | null
  cogOverlayAlpha?: number
  landmarks?: MarsLandmark[]
  scienceTargets?: ScienceTarget[]
  selectedScienceTargetId?: string | null
  footprints?: GlobeFootprint[]
  activeRegionId?: MarsRegionId | null
  routeWaypoints?: GlobeRouteWaypoint[]
  routeEvaluation?: RouteEvaluationResult | null
  routeEvaluationError?: string | null
  routeEvaluationRegionId?: MarsRegionId | null
  routeEvaluationWaypointKey?: string | null
  routeEvaluationDtmKey?: string | null
  activeDtmKey?: string | null
  focusTarget?: GlobeFocusTarget | null
  selectedCoordinate?: MarsCoordinate | null
  onCoordinateSelect?: (coord: MarsCoordinate) => void
  onCoordinateHover?: (coord: MarsCoordinate | null) => void
  onFootprintSelect?: (footprint: GlobeFootprint) => void
  onLandmarkSelect?: (landmark: MarsLandmark) => void
  onScienceTargetSelect?: (target: ScienceTarget) => void
  onViewportExplore?: (event: ViewportExploreEvent) => void
  onLayerStateChange?: (state: {
    level: ExplorationLevelId
    altitudeKm: number
    primaryLayer: MarsLayerDefinition
    notice: string | null
  }) => void
  onModeChange?: (mode: 'overview' | 'map') => void
}

function formatLat(latDeg: number): string {
  const dir = latDeg >= 0 ? 'N' : 'S'
  return `${Math.abs(latDeg).toFixed(2)}° ${dir}`
}

function formatLon(lonDeg: number): string {
  const wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180
  const dir = wrapped >= 0 ? 'E' : 'W'
  return `${Math.abs(wrapped).toFixed(2)}° ${dir}`
}

function extractViewportRectangle(viewer: Viewer): [number, number, number, number] | null {
  const carto = viewer.camera.positionCartographic
  const rect = viewer.camera.computeViewRectangle(MARS_ELLIPSOID)
  if (rect) {
    const west = CesiumMath.toDegrees(rect.west)
    const south = CesiumMath.toDegrees(rect.south)
    const east = CesiumMath.toDegrees(rect.east)
    const north = CesiumMath.toDegrees(rect.north)
    if ([west, south, east, north].every(Number.isFinite) && south < north) {
      return [west, south, east, north]
    }
  }
  if (!carto) return null
  const lat = CesiumMath.toDegrees(carto.latitude)
  const lon = CesiumMath.toDegrees(carto.longitude)
  const halfSpan = Math.max(0.25, Math.min(45, (carto.height / MARS_ELLIPSOID.maximumRadius) * 32))
  return [
    Math.max(-180, lon - halfSpan),
    Math.max(-90, lat - halfSpan),
    Math.min(180, lon + halfSpan),
    Math.min(90, lat + halfSpan),
  ]
}

function buildProvider(def: MarsLayerDefinition): UrlTemplateImageryProvider {
  const resolvedUrl = def.url.startsWith('/api/') ? apiUrl(def.url) : def.url
  const rectangle = def.bounds
    ? Rectangle.fromDegrees(def.bounds[0], def.bounds[1], def.bounds[2], def.bounds[3])
    : undefined
  return new UrlTemplateImageryProvider({
    url: resolvedUrl,
    tilingScheme: new GeographicTilingScheme({
      ellipsoid: MARS_ELLIPSOID,
      numberOfLevelZeroTilesX: def.numberOfLevelZeroTilesX,
      numberOfLevelZeroTilesY: def.numberOfLevelZeroTilesY,
    }),
    tileWidth: def.tileWidth,
    tileHeight: def.tileHeight,
    maximumLevel: def.maxLevel,
    rectangle,
    credit: def.credit,
  })
}

function applyMarsAtmosphere(viewer: Viewer, theme: VisualTheme, mode: GlobeViewMode): void {
  if (viewer.isDestroyed()) return
  const profile = getMarsAtmosphereProfile(theme, mode)
  const scene = viewer.scene
  const sky = scene.skyAtmosphere
  if (sky) {
    sky.show = profile.show
    sky.atmosphereLightIntensity = profile.lightIntensity
    Cartesian3.fromElements(
      profile.rayleighCoefficient[0],
      profile.rayleighCoefficient[1],
      profile.rayleighCoefficient[2],
      sky.atmosphereRayleighCoefficient,
    )
    Cartesian3.fromElements(
      profile.mieCoefficient[0],
      profile.mieCoefficient[1],
      profile.mieCoefficient[2],
      sky.atmosphereMieCoefficient,
    )
    sky.atmosphereRayleighScaleHeight = profile.rayleighScaleHeight
    sky.atmosphereMieScaleHeight = profile.mieScaleHeight
    sky.atmosphereMieAnisotropy = profile.mieAnisotropy
    sky.hueShift = profile.hueShift
    sky.saturationShift = profile.saturationShift
    sky.brightnessShift = profile.brightnessShift
  }

  const globe = scene.globe
  if (globe) {
    globe.showGroundAtmosphere = profile.showGroundAtmosphere
    globe.dynamicAtmosphereLighting = true
    globe.dynamicAtmosphereLightingFromSun = false
    globe.atmosphereLightIntensity = profile.groundLightIntensity
    Cartesian3.fromElements(
      profile.rayleighCoefficient[0],
      profile.rayleighCoefficient[1],
      profile.rayleighCoefficient[2],
      globe.atmosphereRayleighCoefficient,
    )
    Cartesian3.fromElements(
      profile.mieCoefficient[0],
      profile.mieCoefficient[1],
      profile.mieCoefficient[2],
      globe.atmosphereMieCoefficient,
    )
    globe.atmosphereRayleighScaleHeight = profile.rayleighScaleHeight
    globe.atmosphereMieScaleHeight = profile.mieScaleHeight
    globe.atmosphereMieAnisotropy = profile.mieAnisotropy
    globe.atmosphereHueShift = profile.hueShift
    globe.atmosphereSaturationShift = profile.saturationShift
    globe.atmosphereBrightnessShift = profile.brightnessShift
  }

  if (scene.atmosphere) {
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SCENE_LIGHT
    scene.atmosphere.lightIntensity = profile.groundLightIntensity
  }

  // With WebGL premultipliedAlpha: false (straight alpha), (233, 226, 213, 0)
  // is 100% transparent per the WebGL spec while matching Light Mode's --bg
  // (#e9e2d5) so MSAA silhouette samples never form a 1 px dark hairline fringe.
  // Dark Mode clears to Color.TRANSPARENT (0, 0, 0, 0).
  scene.backgroundColor =
    theme === 'light'
      ? Color.fromBytes(233, 226, 213, 0)
      : Color.TRANSPARENT
}

export function MarsGlobe({
  mode,
  active,
  theme = 'dark',
  basemapLayer = 'viking_vis',
  onBasemapLayerChange,
  explorationMode = 'auto',
  regionalStyle = 'optical',
  showGeologyOverlay = false,
  geologyAvailable = false,
  geologyAlpha = 0.42,
  activeCogOverlay = null,
  cogOverlayAlpha = 0.85,
  landmarks = [],
  scienceTargets = [],
  selectedScienceTargetId = null,
  footprints = [],
  activeRegionId = null,
  routeWaypoints = [],
  routeEvaluation = null,
  routeEvaluationError = null,
  routeEvaluationRegionId = null,
  routeEvaluationWaypointKey = null,
  routeEvaluationDtmKey = null,
  activeDtmKey = null,
  focusTarget = null,
  selectedCoordinate = null,
  onCoordinateSelect,
  onCoordinateHover,
  onFootprintSelect,
  onLandmarkSelect,
  onScienceTargetSelect,
  onViewportExplore,
  onLayerStateChange,
  onModeChange,
}: MarsGlobeProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  const layerMapRef = useRef<Map<AnyMarsLayerId, ImageryLayer>>(new Map())
  const layerErrorTrackerRef = useRef(createLayerErrorTracker(4))
  const cogOverlayLayerRef = useRef<{ key: string; layer: ImageryLayer } | null>(null)
  const cogOverlayAlphaRef = useRef(cogOverlayAlpha)
  cogOverlayAlphaRef.current = cogOverlayAlpha
  const lastFocusSeqRef = useRef<number | null>(null)
  const layerFadeRafsRef = useRef<Map<AnyMarsLayerId, number>>(new Map())
  const flightControllerRef = useRef(createFlightController())
  const hasPerformedRevealRef = useRef(false)
  const userInteractedBeforeRevealRef = useRef(false)
  const themeRef = useRef<VisualTheme>(theme)
  themeRef.current = theme
  const overlayEntitiesRef = useRef<Entity[]>([])
  const routeEntitiesRef = useRef<Entity[]>([])
  const hoveredFootprintIdRef = useRef<string | null>(null)
  const [coverageToggle, setCoverageToggle] = useState<boolean | null>(null)
  const [legendExpanded, setLegendExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth > 560 : true,
  )
  const [selectedRouteInspect, setSelectedRouteInspect] = useState<SelectedRouteInspect | null>(null)
  const activeRef = useRef(active)
  const modeRef = useRef(mode)
  const wasInMapRef = useRef(mode === 'map')
  const focusTargetRef = useRef(focusTarget)
  focusTargetRef.current = focusTarget
  const onSelectRef = useRef(onCoordinateSelect)
  const onHoverRef = useRef(onCoordinateHover)
  const onFootprintSelectRef = useRef(onFootprintSelect)
  const onLandmarkSelectRef = useRef(onLandmarkSelect)
  const onScienceTargetSelectRef = useRef(onScienceTargetSelect)
  const onViewportExploreRef = useRef(onViewportExplore)
  const onLayerStateChangeRef = useRef(onLayerStateChange)

  const lastSyncedSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 })

  const syncCameraFrustum = useCallback((viewer: Viewer) => {
    if (viewer.isDestroyed()) return
    const width = viewer.canvas.clientWidth
    const height = viewer.canvas.clientHeight
    const frustum = viewer.camera.frustum
    if (!(frustum instanceof PerspectiveFrustum)) return
    const synced = computeSyncedPerspectiveFov(width, height)
    if (!synced) return
    frustum.aspectRatio = synced.aspectRatio
    frustum.fov = synced.fov
    lastSyncedSizeRef.current.w = width
    lastSyncedSizeRef.current.h = height
  }, [])

  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [errorReason, setErrorReason] = useState<string | null>(null)
  const [layerWarning, setLayerWarning] = useState<string | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const [hoverCoord, setHoverCoord] = useState<MarsCoordinate | null>(null)
  const [cameraAltitudeKm, setCameraAltitudeKm] = useState<number>(Math.round(DEFAULT_CAMERA_HEIGHT_M / 1000))
  const [explorationLevel, setExplorationLevel] = useState<ExplorationLevelId>('L1')
  const levelRef = useRef<ExplorationLevelId>('L1')
  const [viewportBounds, setViewportBounds] = useState<[number, number, number, number] | null>(null)
  const [viewportCenter, setViewportCenter] = useState<MarsCoordinate | null>(null)

  useEffect(() => {
    activeRef.current = active
    modeRef.current = mode
  }, [active, mode])

  useEffect(() => {
    onSelectRef.current = onCoordinateSelect
    onHoverRef.current = onCoordinateHover
    onFootprintSelectRef.current = onFootprintSelect
    onLandmarkSelectRef.current = onLandmarkSelect
    onScienceTargetSelectRef.current = onScienceTargetSelect
    onViewportExploreRef.current = onViewportExplore
    onLayerStateChangeRef.current = onLayerStateChange
  }, [onCoordinateSelect, onCoordinateHover, onFootprintSelect, onLandmarkSelect, onScienceTargetSelect, onViewportExplore, onLayerStateChange])

  const layerStack = useMemo(
    () =>
      resolveProgressiveLayerStack({
        mode,
        explorationMode,
        level: explorationLevel,
        manualBasemap: basemapLayer,
        regionalStyle,
        showGeologyOverlay,
        geologyAvailable,
        viewportBounds,
        focusCoord: selectedCoordinate ?? viewportCenter,
      }),
    [
      mode,
      explorationMode,
      explorationLevel,
      basemapLayer,
      regionalStyle,
      showGeologyOverlay,
      geologyAvailable,
      viewportBounds,
      selectedCoordinate,
      viewportCenter,
    ],
  )

  useEffect(() => {
    onLayerStateChangeRef.current?.({
      level: explorationLevel,
      altitudeKm: cameraAltitudeKm,
      primaryLayer: layerStack.primaryLayer,
      notice: layerWarning ?? layerStack.notice,
    })
  }, [explorationLevel, cameraAltitudeKm, layerStack, layerWarning])

  // Update Mars atmosphere scattering smoothly when Dark/Light theme or view mode changes
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    applyMarsAtmosphere(viewer, theme, mode)
  }, [theme, mode])

  // Update zoom limits and smooth camera choreography when switching between Overview and Mars Map
  useEffect(() => {
    const viewer = viewerRef.current
    if (!active) return
    if (viewer && !viewer.isDestroyed()) {
      const controller = viewer.scene.screenSpaceCameraController
      const policy = resolveGlobeInteractionPolicy(mode)
      controller.enableZoom = policy.enableCesiumZoom
      controller.zoomEventTypes = policy.enableCesiumZoom
        ? [CameraEventType.RIGHT_DRAG, CameraEventType.WHEEL, CameraEventType.PINCH]
        : []
      controller.minimumZoomDistance =
        mode === 'map'
          ? CAMERA_CHOREOGRAPHY.mapMinZoomMeters
          : MARS_ELLIPSOID.maximumRadius * CAMERA_CHOREOGRAPHY.overviewMinZoomFactor

      if (mode === 'overview' && wasInMapRef.current) {
        wasInMapRef.current = false
        levelRef.current = 'L1'
        setExplorationLevel('L1')
        viewer.resize()
        syncCameraFrustum(viewer)
        const duration = resolveFlightDuration('mode_transition', reducedMotion())
        viewer.camera.cancelFlight()
        const flightToken = flightControllerRef.current.begin()
        if (duration === 0) {
          viewer.camera.setView({
            destination: Cartesian3.fromDegrees(
              DEFAULT_CAMERA_LON_DEG,
              DEFAULT_CAMERA_LAT_DEG,
              DEFAULT_CAMERA_HEIGHT_M,
              MARS_ELLIPSOID,
            ),
            orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
          })
        } else {
          viewer.camera.flyTo({
            destination: Cartesian3.fromDegrees(
              DEFAULT_CAMERA_LON_DEG,
              DEFAULT_CAMERA_LAT_DEG,
              DEFAULT_CAMERA_HEIGHT_M,
              MARS_ELLIPSOID,
            ),
            orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
            duration,
            easingFunction: EasingFunction.CUBIC_IN_OUT,
            complete: () => {
              if (!flightControllerRef.current.isCurrent(flightToken)) return
            },
          })
        }
      } else if (mode === 'map') {
        const shouldFlyToTarget = !wasInMapRef.current && focusTargetRef.current
        wasInMapRef.current = true
        if (shouldFlyToTarget && focusTargetRef.current) {
          lastFocusSeqRef.current = focusTargetRef.current.seq
          const duration = resolveFlightDuration('region_focus', reducedMotion())
          viewer.camera.cancelFlight()
          const flightToken = flightControllerRef.current.begin()
          viewer.camera.flyTo({
            destination: Cartesian3.fromDegrees(
              focusTargetRef.current.lonDeg,
              focusTargetRef.current.latDeg,
              focusTargetRef.current.heightMeters ?? MARS_ELLIPSOID.maximumRadius * 0.95,
              MARS_ELLIPSOID,
            ),
            orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
            duration,
            easingFunction: EasingFunction.CUBIC_OUT,
            complete: () => {
              if (!flightControllerRef.current.isCurrent(flightToken)) return
            },
          })
        }
      }
      const raf = window.requestAnimationFrame(() => {
        if (!viewer.isDestroyed()) {
          viewer.resize()
          syncCameraFrustum(viewer)
          ;(viewer as Viewer & { __marsightSyncLoop?: () => void }).__marsightSyncLoop?.()
        }
      })
      return () => window.cancelAnimationFrame(raf)
    }
    return undefined
  }, [mode, active, syncCameraFrustum])

  // Sync Cesium default render loop promptly when active view toggles
  useEffect(() => {
    const viewer = viewerRef.current as (Viewer & { __marsightSyncLoop?: () => void }) | null
    if (!viewer || viewer.isDestroyed()) return
    viewer.__marsightSyncLoop?.()
  }, [active, mode])

  // Explicit mode-aware wheel handling:
  // - Overview: capture & stopPropagation() WITHOUT preventDefault() so Cesium's
  //   ScreenSpaceEventHandler never blocks native document scrolling.
  // - Map: intercept wheel on the stage when active/healthy so zooming Mars does
  //   not scroll the page; allow scrolling past the fallback error overlay.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const policy = resolveGlobeInteractionPolicy(mode)
    if (!policy.interceptWheel) {
      const passWheelToPage = (event: WheelEvent) => {
        event.stopPropagation()
      }
      stage.addEventListener('wheel', passWheelToPage, { capture: true, passive: true })
      return () => stage.removeEventListener('wheel', passWheelToPage, { capture: true })
    }
    if (status === 'fallback') return undefined
    const trapWheelForMapZoom = (event: WheelEvent) => {
      event.preventDefault()
    }
    stage.addEventListener('wheel', trapWheelForMapZoom, { passive: false })
    return () => stage.removeEventListener('wheel', trapWheelForMapZoom)
  }, [mode, status])

  // Initialize single persistent CesiumJS Viewer with Mars ellipsoid and global Viking base layer
  useEffect(() => {
    const container = hostRef.current
    if (!container) return

    let viewer: Viewer | undefined
    let handler: ScreenSpaceEventHandler | undefined
    let frameTime = performance.now()
    let markedReady = false
    let interacting = false
    let resumeTimer: number | undefined
    let fallbackTimer: number | undefined
    let viewportDebounceTimer: number | undefined
    let tileErrorCount = 0
    let disposed = false
    const layerErrorUnsubscribers: Array<() => void> = []

    const lightDirection = new Cartesian3()
    const lightPositionScratch = new Cartesian3()
    const cameraScratch = new Cartesian3()

    const resetTimeout = () => {
      if (fallbackTimer) window.clearTimeout(fallbackTimer)
      fallbackTimer = window.setTimeout(() => {
        if (!disposed && !markedReady) {
          setErrorReason('Mars Trek imagery is taking longer than expected to respond.')
          setStatus('fallback')
        }
      }, IMAGERY_TIMEOUT_MS)
    }

    try {
      const isCoarsePointer =
        typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
      const marsGlobe = new Globe(MARS_ELLIPSOID)
      marsGlobe.baseColor = Color.fromCssColorString(MARS_GLOBE_BASE_COLOR)
      marsGlobe.enableLighting = true
      marsGlobe.dynamicAtmosphereLighting = true
      marsGlobe.dynamicAtmosphereLightingFromSun = false
      marsGlobe.showGroundAtmosphere = true
      marsGlobe.preloadAncestors = true
      marsGlobe.preloadSiblings = true
      marsGlobe.maximumScreenSpaceError = isCoarsePointer ? 2.0 : 1.5

      const marsAtmosphere = new SkyAtmosphere(MARS_ELLIPSOID)
      marsAtmosphere.perFragmentAtmosphere = !isCoarsePointer

      viewer = new Viewer(container, {
        animation: false,
        baseLayer: false,
        baseLayerPicker: false,
        ellipsoid: MARS_ELLIPSOID,
        fullscreenButton: false,
        geocoder: false,
        globe: marsGlobe,
        homeButton: false,
        infoBox: false,
        msaaSamples: isCoarsePointer ? 2 : 4,
        navigationHelpButton: false,
        requestRenderMode: false,
        scene3DOnly: true,
        sceneModePicker: false,
        selectionIndicator: false,
        skyAtmosphere: marsAtmosphere,
        skyBox: false,
        timeline: false,
        useBrowserRecommendedResolution: false,
        contextOptions: { webgl: { alpha: true, antialias: true, premultipliedAlpha: false } },
      })

      const activeViewer = viewer
      viewerRef.current = activeViewer
      activeViewer.resolutionScale = Math.min(window.devicePixelRatio || 1, isCoarsePointer ? 1.5 : 2)
      activeViewer.camera.constrainedAxis = Cartesian3.UNIT_Z
      applyMarsAtmosphere(activeViewer, themeRef.current, modeRef.current)

      const initialLighting = getMarsLightingProfile(modeRef.current)
      let currentAzimuthOffset = initialLighting.azimuthOffsetRad
      let currentZOffset = initialLighting.zOffset
      let currentIntensity = initialLighting.intensity
      let currentLightR = initialLighting.colorRgb[0]
      let currentLightG = initialLighting.colorRgb[1]
      let currentLightB = initialLighting.colorRgb[2]

      const directionalLight = new DirectionalLight({
        direction: Cartesian3.normalize(new Cartesian3(-0.6, -0.7, 0.34), new Cartesian3()),
        color: new Color(currentLightR, currentLightG, currentLightB, 1.0),
        intensity: currentIntensity,
      })
      activeViewer.scene.light = directionalLight

      const controller = activeViewer.scene.screenSpaceCameraController
      const initialPolicy = resolveGlobeInteractionPolicy(modeRef.current)
      controller.enableZoom = initialPolicy.enableCesiumZoom
      controller.zoomEventTypes = initialPolicy.enableCesiumZoom
        ? [CameraEventType.RIGHT_DRAG, CameraEventType.WHEEL, CameraEventType.PINCH]
        : []
      controller.minimumZoomDistance =
        modeRef.current === 'map'
          ? CAMERA_CHOREOGRAPHY.mapMinZoomMeters
          : MARS_ELLIPSOID.maximumRadius * CAMERA_CHOREOGRAPHY.overviewMinZoomFactor
      controller.maximumZoomDistance = MARS_ELLIPSOID.maximumRadius * 5.2
      controller.enableTilt = true
      controller.enableLook = false

      const baseProvider = buildProvider(MARS_BASEMAP_LAYERS.viking_vis)
      const unsubBaseErr = baseProvider.errorEvent.addEventListener(() => {
        tileErrorCount += 1
        if (!disposed && !markedReady && tileErrorCount >= 3) {
          setErrorReason('Mars Trek Viking VIS imagery tiles could not be loaded.')
          setStatus('fallback')
        }
      })
      layerErrorUnsubscribers.push(unsubBaseErr)

      const baseTuning = getImageryVisualTuning('viking_vis', modeRef.current)
      const baseLayer = activeViewer.imageryLayers.addImageryProvider(baseProvider)
      baseLayer.brightness = baseTuning.brightness
      baseLayer.contrast = baseTuning.contrast
      baseLayer.gamma = baseTuning.gamma
      baseLayer.saturation = baseTuning.saturation
      layerMapRef.current.clear()
      layerMapRef.current.set('viking_vis', baseLayer)

      const shouldAnimateReveal =
        !hasPerformedRevealRef.current && modeRef.current === 'overview' && !reducedMotion()

      activeViewer.camera.setView({
        destination: Cartesian3.fromDegrees(
          shouldAnimateReveal
            ? DEFAULT_CAMERA_LON_DEG + CAMERA_CHOREOGRAPHY.initialRevealLonOffsetDeg
            : DEFAULT_CAMERA_LON_DEG,
          DEFAULT_CAMERA_LAT_DEG,
          shouldAnimateReveal
            ? DEFAULT_CAMERA_HEIGHT_M * CAMERA_CHOREOGRAPHY.initialRevealDistanceFactor
            : DEFAULT_CAMERA_HEIGHT_M,
          MARS_ELLIPSOID,
        ),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      })
      syncCameraFrustum(activeViewer)

      let resizeObserver: ResizeObserver | undefined
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!activeViewer.isDestroyed() && activeRef.current) {
            activeViewer.resize()
            syncCameraFrustum(activeViewer)
          }
        })
        resizeObserver.observe(container)
      }
      const onWindowResize = () => {
        if (!disposed && !activeViewer.isDestroyed() && activeRef.current) {
          activeViewer.resize()
          syncCameraFrustum(activeViewer)
        }
      }
      window.addEventListener('resize', onWindowResize, { passive: true })
      window.addEventListener('orientationchange', onWindowResize, { passive: true })

      resetTimeout()

      let sawTileRequests = false
      const removeTileProgress = activeViewer.scene.globe.tileLoadProgressEvent.addEventListener((pending) => {
        if (pending > 0) sawTileRequests = true
        if (!disposed && !markedReady && pending === 0 && (sawTileRequests || activeViewer.scene.globe.tilesLoaded)) {
          markedReady = true
          if (fallbackTimer) window.clearTimeout(fallbackTimer)
          setErrorReason(null)
          setStatus('ready')
          if (
            !hasPerformedRevealRef.current &&
            !userInteractedBeforeRevealRef.current &&
            modeRef.current === 'overview'
          ) {
            hasPerformedRevealRef.current = true
            const revealDuration = resolveFlightDuration('initial_reveal', reducedMotion())
            if (revealDuration > 0 && !activeViewer.isDestroyed()) {
              const token = flightControllerRef.current.begin()
              activeViewer.camera.flyTo({
                destination: Cartesian3.fromDegrees(
                  DEFAULT_CAMERA_LON_DEG,
                  DEFAULT_CAMERA_LAT_DEG,
                  DEFAULT_CAMERA_HEIGHT_M,
                  MARS_ELLIPSOID,
                ),
                orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
                duration: revealDuration,
                easingFunction: EasingFunction.CUBIC_OUT,
                complete: () => {
                  if (!flightControllerRef.current.isCurrent(token)) return
                },
              })
            }
          }
        }
      })

      const pauseTemporarily = () => {
        interacting = true
        userInteractedBeforeRevealRef.current = true
        hasPerformedRevealRef.current = true
        flightControllerRef.current.cancel()
        if (!activeViewer.isDestroyed()) activeViewer.camera.cancelFlight()
        if (resumeTimer) window.clearTimeout(resumeTimer)
      }

      const scheduleResume = () => {
        if (resumeTimer) window.clearTimeout(resumeTimer)
        resumeTimer = window.setTimeout(() => {
          interacting = false
        }, RESUME_ROTATION_DELAY_MS)
      }

      const canvas = activeViewer.canvas
      const onContextLost = (event: Event) => {
        event.preventDefault()
        if (!disposed) {
          setErrorReason('WebGL graphics context was interrupted. Click retry to restore the 3D Mars globe.')
          setStatus('fallback')
        }
      }
      let inViewport = true
      const isStageNearViewport = () => {
        const el = stageRef.current ?? container
        if (!el || typeof el.getBoundingClientRect !== 'function') return true
        const rect = el.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) return false
        const vh = window.innerHeight || document.documentElement.clientHeight || 0
        return rect.bottom >= -180 && rect.top <= vh + 180
      }
      const syncRenderLoop = () => {
        if (disposed || activeViewer.isDestroyed()) return
        if (activeRef.current && isStageNearViewport()) {
          inViewport = true
        }
        const shouldRun = shouldRunCesiumRenderLoop({
          mounted: !disposed,
          active: activeRef.current,
          documentVisible: document.visibilityState === 'visible',
          inViewport,
        })
        if (activeViewer.useDefaultRenderLoop !== shouldRun) {
          activeViewer.useDefaultRenderLoop = shouldRun
          if (shouldRun) {
            frameTime = performance.now()
            activeViewer.resize()
            syncCameraFrustum(activeViewer)
            activeViewer.scene.requestRender()
          }
        }
      }

      let visibilityObserver: IntersectionObserver | undefined
      if (typeof IntersectionObserver !== 'undefined') {
        visibilityObserver = new IntersectionObserver(
          (entries) => {
            const entry = entries[0]
            if (!entry) return
            inViewport = entry.isIntersecting
            syncRenderLoop()
          },
          { threshold: 0, rootMargin: '180px 0px 180px 0px' },
        )
        visibilityObserver.observe(stageRef.current ?? container)
      }

      const onVisibilityChange = () => syncRenderLoop()
      document.addEventListener('visibilitychange', onVisibilityChange)
      syncRenderLoop()

      // Store loop sync on the viewer instance hook via a lightweight ref callback
      ;(activeViewer as Viewer & { __marsightSyncLoop?: () => void }).__marsightSyncLoop = syncRenderLoop

      const onContextRestored = () => {
        if (!disposed) {
          setErrorReason(null)
          setStatus('ready')
          syncRenderLoop()
        }
      }
      const onPointerDown = () => pauseTemporarily()
      const onPointerUp = () => scheduleResume()
      const onWheel = () => {
        if (!resolveGlobeInteractionPolicy(modeRef.current).interceptWheel) return
        pauseTemporarily()
        scheduleResume()
      }
      canvas.addEventListener('webglcontextlost', onContextLost, false)
      canvas.addEventListener('webglcontextrestored', onContextRestored, false)
      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('wheel', onWheel, { passive: true })
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)

      // Hover & click picking: prioritize route evidence over underlying footprints/targets via drillPick
      const findPickedProps = (pos: Cartesian2) => {
        const hits = activeViewer.scene.drillPick(pos, 16) as Array<{
          id?: Entity & { properties?: Record<string, { getValue?: () => unknown }> }
        }>
        let transition: RouteDtmTransitionMarker | undefined
        let gap: RouteGapMarker | undefined
        let span: RouteCoverageSpan | undefined
        let target: ScienceTarget | undefined
        let landmark: MarsLandmark | undefined
        let footprint: GlobeFootprint | undefined
        for (const hit of hits) {
          const props = hit?.id?.properties
          if (!props) continue
          if (!transition) transition = props.marsightDtmTransition?.getValue?.() as RouteDtmTransitionMarker | undefined
          if (!gap) gap = props.marsightRouteGap?.getValue?.() as RouteGapMarker | undefined
          if (!span) span = props.marsightRouteSpan?.getValue?.() as RouteCoverageSpan | undefined
          if (!target) target = props.marsightScienceTarget?.getValue?.() as ScienceTarget | undefined
          if (!landmark) landmark = props.marsightLandmark?.getValue?.() as MarsLandmark | undefined
          if (!footprint) footprint = props.marsightFootprint?.getValue?.() as GlobeFootprint | undefined
        }
        return { transition, gap, span, target, landmark, footprint }
      }

      handler = new ScreenSpaceEventHandler(canvas)
      handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
        if (!activeRef.current || activeViewer.isDestroyed()) return
        // Lightweight single-hit pick on hover; drillPick is reserved for LEFT_CLICK.
        const pickedObj = activeViewer.scene.pick(movement.endPosition) as
          | { id?: Entity & { properties?: Record<string, { getValue?: () => unknown }> } }
          | undefined
        const hoverProps = pickedObj?.id?.properties
        const pickedFp = hoverProps?.marsightFootprint?.getValue?.() as GlobeFootprint | undefined
        const hasInteractive = Boolean(
          pickedFp ||
            hoverProps?.marsightLandmark?.getValue?.() ||
            hoverProps?.marsightScienceTarget?.getValue?.() ||
            hoverProps?.marsightRouteSpan?.getValue?.() ||
            hoverProps?.marsightRouteGap?.getValue?.() ||
            hoverProps?.marsightDtmTransition?.getValue?.(),
        )
        hoveredFootprintIdRef.current = pickedFp ? pickedFp.id : null
        canvas.style.cursor = hasInteractive ? 'pointer' : ''

        const picked = activeViewer.camera.pickEllipsoid(movement.endPosition, MARS_ELLIPSOID, cameraScratch)
        if (picked) {
          const carto = Cartographic.fromCartesian(picked, MARS_ELLIPSOID)
          const coord: MarsCoordinate = {
            latDeg: CesiumMath.toDegrees(carto.latitude),
            lonDeg: CesiumMath.toDegrees(carto.longitude),
          }
          setHoverCoord(coord)
          onHoverRef.current?.(coord)
        } else {
          setHoverCoord(null)
          onHoverRef.current?.(null)
        }
      }, ScreenSpaceEventType.MOUSE_MOVE)

      handler.setInputAction((click: { position: Cartesian2 }) => {
        if (!activeRef.current || activeViewer.isDestroyed()) return
        const found = findPickedProps(click.position)
        if (found.transition) {
          setSelectedRouteInspect({ kind: 'transition', data: found.transition })
          return
        }
        if (found.gap) {
          setSelectedRouteInspect({ kind: 'gap', data: found.gap })
          return
        }
        if (found.span) {
          setSelectedRouteInspect({ kind: 'span', data: found.span })
          return
        }
        if (found.target) {
          onScienceTargetSelectRef.current?.(found.target)
          return
        }
        if (found.landmark) {
          onLandmarkSelectRef.current?.(found.landmark)
          return
        }
        if (found.footprint) {
          onFootprintSelectRef.current?.(found.footprint)
          return
        }
        const picked = activeViewer.camera.pickEllipsoid(click.position, MARS_ELLIPSOID, cameraScratch)
        if (picked) {
          const carto = Cartographic.fromCartesian(picked, MARS_ELLIPSOID)
          onSelectRef.current?.({
            latDeg: CesiumMath.toDegrees(carto.latitude),
            lonDeg: CesiumMath.toDegrees(carto.longitude),
          })
        }
      }, ScreenSpaceEventType.LEFT_CLICK)

      // Debounced camera moveEnd listener for progressive viewport bounds & STAC discovery
      const removeMoveEnd = activeViewer.camera.moveEnd.addEventListener(() => {
        if (disposed || !activeRef.current || modeRef.current !== 'map') return
        if (viewportDebounceTimer) window.clearTimeout(viewportDebounceTimer)
        viewportDebounceTimer = window.setTimeout(() => {
          if (disposed || activeViewer.isDestroyed() || modeRef.current !== 'map') return
          const carto = activeViewer.camera.positionCartographic
          if (!carto) return
          const altKm = Math.max(0, Math.round(carto.height / 1000))
          const nextLevel = resolveExplorationLevel(altKm, levelRef.current)
          if (nextLevel !== levelRef.current) {
            levelRef.current = nextLevel
            setExplorationLevel(nextLevel)
          }
          setCameraAltitudeKm(altKm)
          const center: MarsCoordinate = {
            latDeg: CesiumMath.toDegrees(carto.latitude),
            lonDeg: CesiumMath.toDegrees(carto.longitude),
          }
          const bounds = extractViewportRectangle(activeViewer)
          if (bounds) {
            setViewportBounds(bounds)
            setViewportCenter(center)
            onViewportExploreRef.current?.({ bounds, center, altitudeKm: altKm, level: nextLevel })
          }
        }, VIEWPORT_DEBOUNCE_MS)
      })

      let lastAltUpdate = 0
      const removePreRender = activeViewer.scene.preRender.addEventListener(() => {
        const now = performance.now()
        const seconds = Math.min((now - frameTime) / 1000, 0.05)
        frameTime = now

        if (!activeRef.current || document.visibilityState === 'hidden') return

        // Guard against stale frustum FOV after hidden→visible return or rapid viewport resize
        const cw = activeViewer.canvas.clientWidth
        const ch = activeViewer.canvas.clientHeight
        if (cw > 0 && ch > 0 && (cw !== lastSyncedSizeRef.current.w || ch !== lastSyncedSizeRef.current.h)) {
          activeViewer.resize()
          syncCameraFrustum(activeViewer)
        }

        // Auto-rotate smoothly only in Overview (L1) or when user hasn't zoomed into Map details
        const allowAutoSpin = modeRef.current === 'overview' || levelRef.current === 'L1'
        if (allowAutoSpin && !interacting && !reducedMotion()) {
          activeViewer.camera.rotateRight(seconds * AUTO_ROTATE_RAD_PER_SEC)
        }

        // Smoothly interpolate artistic presentation lighting between Overview (3/4 terminator) and Map (balanced survey)
        const targetLighting = getMarsLightingProfile(modeRef.current)
        const blendFactor = reducedMotion() ? 1 : Math.min(1, seconds * 4.5)
        currentAzimuthOffset = lerpNumber(currentAzimuthOffset, targetLighting.azimuthOffsetRad, blendFactor)
        currentZOffset = lerpNumber(currentZOffset, targetLighting.zOffset, blendFactor)
        currentIntensity = lerpNumber(currentIntensity, targetLighting.intensity, blendFactor)
        currentLightR = lerpNumber(currentLightR, targetLighting.colorRgb[0], blendFactor)
        currentLightG = lerpNumber(currentLightG, targetLighting.colorRgb[1], blendFactor)
        currentLightB = lerpNumber(currentLightB, targetLighting.colorRgb[2], blendFactor)

        const camPos = activeViewer.camera.positionWC
        Cartesian3.normalize(camPos, lightPositionScratch)
        const cosA = Math.cos(currentAzimuthOffset)
        const sinA = Math.sin(currentAzimuthOffset)
        const sx = lightPositionScratch.x * cosA - lightPositionScratch.y * sinA
        const sy = lightPositionScratch.x * sinA + lightPositionScratch.y * cosA
        const sz = lightPositionScratch.z + currentZOffset
        Cartesian3.fromElements(-sx, -sy, -sz, lightDirection)
        Cartesian3.normalize(lightDirection, lightDirection)
        directionalLight.direction = lightDirection
        directionalLight.intensity = currentIntensity
        directionalLight.color.red = currentLightR
        directionalLight.color.green = currentLightG
        directionalLight.color.blue = currentLightB

        if (now - lastAltUpdate > 250) {
          lastAltUpdate = now
          const carto = activeViewer.camera.positionCartographic
          if (carto) {
            const km = Math.max(0, Math.round(carto.height / 1000))
            setCameraAltitudeKm(km)
            if (modeRef.current === 'map') {
              const nextLevel = resolveExplorationLevel(km, levelRef.current)
              if (nextLevel !== levelRef.current) {
                levelRef.current = nextLevel
                setExplorationLevel(nextLevel)
              }
            }
          }
        }
      })

      return () => {
        disposed = true
        activeViewer.useDefaultRenderLoop = false
        delete (activeViewer as Viewer & { __marsightSyncLoop?: () => void }).__marsightSyncLoop
        visibilityObserver?.disconnect()
        document.removeEventListener('visibilitychange', onVisibilityChange)
        window.removeEventListener('resize', onWindowResize)
        window.removeEventListener('orientationchange', onWindowResize)
        resizeObserver?.disconnect()
        removeTileProgress()
        removeMoveEnd()
        removePreRender()
        for (const unsub of layerErrorUnsubscribers) unsub()
        canvas.removeEventListener('webglcontextlost', onContextLost)
        canvas.removeEventListener('webglcontextrestored', onContextRestored)
        canvas.removeEventListener('pointerdown', onPointerDown)
        canvas.removeEventListener('wheel', onWheel)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
        for (const raf of layerFadeRafsRef.current.values()) window.cancelAnimationFrame(raf)
        layerFadeRafsRef.current.clear()
        flightControllerRef.current.cancel()
        if (resumeTimer) window.clearTimeout(resumeTimer)
        if (fallbackTimer) window.clearTimeout(fallbackTimer)
        if (viewportDebounceTimer) window.clearTimeout(viewportDebounceTimer)
        if (handler && !handler.isDestroyed()) handler.destroy()
        viewerRef.current = null
        layerErrorTrackerRef.current.resetAll()
        layerMapRef.current.clear()
        cogOverlayLayerRef.current = null
        if (!activeViewer.isDestroyed()) activeViewer.destroy()
      }
    } catch {
      setErrorReason('WebGL planetary rendering could not be initialized in this browser.')
      setStatus('fallback')
      return undefined
    }
  }, [retryToken, syncCameraFrustum])

  // Synchronize Cesium ImageryLayer stack without tearing down base globe
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    const map = layerMapRef.current
    const errorTracker = layerErrorTrackerRef.current
    const activeIds = new Set<AnyMarsLayerId>(layerStack.orderedLayerIds)

    for (const id of CANONICAL_LAYER_ORDER) {
      const shouldShow = activeIds.has(id)
      const def = getMarsLayerById(id)
      let layer = map.get(id)

      if (!layer && shouldShow) {
        const provider = buildProvider(def)
        if (id !== 'viking_vis') {
          const unsub = provider.errorEvent.addEventListener(() => {
            if (!viewer.isDestroyed() && errorTracker.recordError(id)) {
              const current = map.get(id)
              if (current) current.show = false
              setLayerWarning(`${def.shortLabel} tiles unavailable right now; displaying lower layer.`)
            }
          })
          errorTracker.attach(id, unsub)
        }
        const tuning = getImageryVisualTuning(id, mode)
        layer = viewer.imageryLayers.addImageryProvider(provider)
        layer.brightness = tuning.brightness
        layer.contrast = tuning.contrast
        layer.gamma = tuning.gamma
        layer.saturation = tuning.saturation
        map.set(id, layer)
      }

      if (layer) {
        const tuning = getImageryVisualTuning(id, mode)
        layer.brightness = tuning.brightness
        layer.contrast = tuning.contrast
        layer.gamma = tuning.gamma
        layer.saturation = tuning.saturation

        const wasVisible = layer.show
        const willBeVisible = shouldShow && !errorTracker.isSuppressed(id)
        const targetAlpha =
          id === GEOLOGY_OVERLAY_LAYER.id ? Math.max(0.1, Math.min(1, geologyAlpha)) : (def.defaultAlpha ?? 1.0)

        const pendingRaf = layerFadeRafsRef.current.get(id)
        if (pendingRaf) {
          window.cancelAnimationFrame(pendingRaf)
          layerFadeRafsRef.current.delete(id)
        }

        layer.show = willBeVisible
        if (willBeVisible && !wasVisible && tuning.fadeInOnShow && !reducedMotion()) {
          const startTime = performance.now()
          const durationMs = CAMERA_CHOREOGRAPHY.layerFadeDurationMs
          const fadeLayer = layer
          fadeLayer.alpha = 0
          const stepFade = (now: number) => {
            if (viewer.isDestroyed() || !fadeLayer.show) {
              layerFadeRafsRef.current.delete(id)
              return
            }
            const progress = Math.min(1, (now - startTime) / durationMs)
            // Ease-out cubic ramp for crisp, non-muddy basemap transitions
            const eased = 1 - Math.pow(1 - progress, 3)
            fadeLayer.alpha = targetAlpha * eased
            if (progress < 1) {
              layerFadeRafsRef.current.set(id, window.requestAnimationFrame(stepFade))
            } else {
              layerFadeRafsRef.current.delete(id)
            }
          }
          layerFadeRafsRef.current.set(id, window.requestAnimationFrame(stepFade))
        } else {
          layer.alpha = targetAlpha
        }
      }
    }

    // Enforce canonical bottom-to-top ordering for active layers
    const activeOrdered = CANONICAL_LAYER_ORDER.filter((id) => map.has(id))
    for (let i = 0; i < activeOrdered.length; i += 1) {
      const layer = map.get(activeOrdered[i])
      if (layer) viewer.imageryLayers.raiseToTop(layer)
    }

    // Keep optional COG hillshade overlay strictly above imagery layers
    if (cogOverlayLayerRef.current) {
      viewer.imageryLayers.raiseToTop(cogOverlayLayerRef.current.layer)
    }

    // Dispose unused bounded site layers beyond cache limit to protect WebGL texture memory
    const siteLayers = SITE_HIGHRES_MOSAICS.map((s) => s.id).filter((id) => map.has(id) && !activeIds.has(id))
    while (siteLayers.length > 3) {
      const oldestId = siteLayers.shift()!
      const staleLayer = map.get(oldestId)
      errorTracker.disposeLayer(oldestId)
      if (staleLayer) {
        viewer.imageryLayers.remove(staleLayer, true)
        map.delete(oldestId)
      }
    }

    if (!layerStack.orderedLayerIds.some((id) => errorTracker.isSuppressed(id))) {
      setLayerWarning(null)
    }
  }, [layerStack, geologyAlpha, mode, retryToken])

  // Manage optional bounded COG preview overlay (SingleTileImageryProvider)
  // Alpha updates run in a dedicated effect below so slider ticks never refetch.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    const desiredKey = activeCogOverlay
      ? `${activeCogOverlay.collection}:${activeCogOverlay.itemId}:${activeCogOverlay.mode}`
      : null

    if (cogOverlayLayerRef.current && cogOverlayLayerRef.current.key !== desiredKey) {
      viewer.imageryLayers.remove(cogOverlayLayerRef.current.layer, true)
      cogOverlayLayerRef.current = null
    }

    if (mode !== 'map' || !activeCogOverlay || !desiredKey) {
      if (cogOverlayLayerRef.current) {
        cogOverlayLayerRef.current.layer.show = false
      }
      return
    }

    if (!cogOverlayLayerRef.current) {
      const controller = new AbortController()
      let objectUrl: string | null = null
      let cancelled = false

      const attachOverlay = async () => {
        try {
          const response = await fetch(activeCogOverlay.previewUrl, { signal: controller.signal })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const rawBounds = response.headers.get('X-Marsight-Bounds')
          const parsedBounds = rawBounds
            ? rawBounds.split(',').map((v) => Number(v.trim()))
            : null
          const [west, south, east, north] =
            parsedBounds && parsedBounds.length === 4 && parsedBounds.every(Number.isFinite) && parsedBounds[0] < parsedBounds[2] && parsedBounds[1] < parsedBounds[3]
              ? parsedBounds
              : activeCogOverlay.bounds

          const blob = await response.blob()
          if (cancelled || viewer.isDestroyed()) return
          objectUrl = URL.createObjectURL(blob)
          const provider = await SingleTileImageryProvider.fromUrl(objectUrl, {
            rectangle: Rectangle.fromDegrees(west, south, east, north),
            ellipsoid: MARS_ELLIPSOID,
            credit: `USGS COG ${activeCogOverlay.mode}: ${activeCogOverlay.itemId}`,
          })
          if (cancelled || viewer.isDestroyed()) {
            URL.revokeObjectURL(objectUrl)
            return
          }
          const layer = viewer.imageryLayers.addImageryProvider(provider)
          layer.alpha = Math.max(0.1, Math.min(1, cogOverlayAlphaRef.current))
          cogOverlayLayerRef.current = { key: desiredKey, layer }
          viewer.imageryLayers.raiseToTop(layer)
        } catch {
          if (objectUrl) URL.revokeObjectURL(objectUrl)
          if (!cancelled && !controller.signal.aborted) {
            setLayerWarning(`COG preview image for ${activeCogOverlay.itemId} could not be draped.`)
          }
        }
      }

      void attachOverlay()
      return () => {
        cancelled = true
        controller.abort()
        if (objectUrl) URL.revokeObjectURL(objectUrl)
      }
    } else {
      cogOverlayLayerRef.current.layer.show = true
      cogOverlayLayerRef.current.layer.alpha = Math.max(0.1, Math.min(1, cogOverlayAlphaRef.current))
      viewer.imageryLayers.raiseToTop(cogOverlayLayerRef.current.layer)
    }
    return undefined
  }, [activeCogOverlay, mode, retryToken])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !cogOverlayLayerRef.current) return
    cogOverlayLayerRef.current.layer.alpha = Math.max(0.1, Math.min(1, cogOverlayAlpha))
  }, [cogOverlayAlpha])

  // Render STAC dataset footprints, curated landmarks, waypoints, and selected coordinate in Mars Map mode
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of overlayEntitiesRef.current) {
      viewer.entities.remove(entity)
    }
    overlayEntitiesRef.current = []

    if (mode !== 'map') return

    // Curated Mars landmarks with distance-based decluttering
    for (const lm of landmarks) {
      const lmEntity = viewer.entities.add({
        name: lm.name,
        position: Cartesian3.fromDegrees(lm.lonDeg, lm.latDeg, 6000, MARS_ELLIPSOID),
        properties: { marsightLandmark: lm },
        point: {
          pixelSize: 6,
          color: Color.fromCssColorString('#f5d5a7'),
          outlineColor: Color.fromCssColorString('#0b0d13'),
          outlineWidth: 1.5,
          distanceDisplayCondition: new DistanceDisplayCondition(260_000, 2_800_000),
        },
        label: {
          text: lm.name,
          font: '11px Inter, sans-serif',
          fillColor: Color.fromCssColorString('#f7efe6'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0d1017').withAlpha(0.75),
          pixelOffset: new Cartesian2(0, -24),
          distanceDisplayCondition: new DistanceDisplayCondition(260_000, 2_600_000),
        },
      })
      overlayEntitiesRef.current.push(lmEntity)
    }

    for (const fp of footprints) {
      const rings = extractFootprintRings(fp.footprint, fp.bbox, 2200)
      if (rings.length === 0) continue
      const isSelected = Boolean(fp.selected)
      const productKind = fp.productKind ?? (fp.isDtm === true ? 'dtm' : 'unknown')
      const isDtm = productKind === 'dtm'
      const isOptical = productKind === 'optical_observation'
      const isThermal = productKind === 'thermal_mosaic'
      const isHirise = fp.collection.includes('hirise')
      const baseColor = isSelected
        ? Color.fromCssColorString('#ffae70')
        : isDtm
          ? isHirise
            ? Color.fromCssColorString('#f27554')
            : Color.fromCssColorString('#74a9c8')
          : isOptical
            ? Color.fromCssColorString('#a58fd8')
            : isThermal
              ? Color.fromCssColorString('#d29b4a')
              : Color.fromCssColorString('#8b95a5')

      for (const ring of rings) {
        const ringPositions = Cartesian3.fromDegreesArrayHeights(ring.flatDegreesHeights, MARS_ELLIPSOID)
        if (ringPositions.length < 4) continue
        const polyEntity = viewer.entities.add({
          name: fp.label,
          properties: { marsightFootprint: fp },
          polygon: {
            hierarchy: new PolygonHierarchy(ringPositions.slice(0, ringPositions.length - 1)),
            material: baseColor.withAlpha(isSelected ? 0.34 : isDtm ? 0.16 : isThermal ? 0.1 : isOptical ? 0.08 : 0.06),
            perPositionHeight: true,
          },
          polyline: {
            positions: ringPositions,
            width: new CallbackProperty(
              () => (hoveredFootprintIdRef.current === fp.id ? 3.2 : isSelected ? 2.6 : 1.5),
              false,
            ),
            material: baseColor,
          },
        })
        overlayEntitiesRef.current.push(polyEntity)
      }

      const centerPoint = viewer.entities.add({
        properties: { marsightFootprint: fp },
        position: Cartesian3.fromDegrees(rings[0].centerLon, rings[0].centerLat, 3500, MARS_ELLIPSOID),
        point: {
          pixelSize: isSelected ? 8 : 6,
          color: baseColor,
          outlineColor: Color.fromCssColorString('#0b0d13'),
          outlineWidth: 1.5,
        },
      })
      overlayEntitiesRef.current.push(centerPoint)
    }

    for (const target of scienceTargets) {
      const isObserved = target.observationStatus === 'observed_in_dtm_or_mosaic'
      const isSelected = target.id === selectedScienceTargetId
      const prefix = isObserved ? '●' : '◇'
      const icon = isObserved
        ? isSelected
          ? OBSERVED_TARGET_SELECTED_ICON
          : OBSERVED_TARGET_ICON
        : isSelected
          ? CANDIDATE_TARGET_SELECTED_ICON
          : CANDIDATE_TARGET_ICON
      const targetEntity = viewer.entities.add({
        name: target.name,
        position: Cartesian3.fromDegrees(target.lonDeg, target.latDeg, isSelected ? 5200 : 4800, MARS_ELLIPSOID),
        properties: { marsightScienceTarget: target },
        billboard: {
          image: icon,
          width: isSelected ? 28 : 20,
          height: isSelected ? 28 : 20,
          disableDepthTestDistance: isSelected ? 2_000_000 : 900_000,
          distanceDisplayCondition: new DistanceDisplayCondition(0, isSelected ? 4_000_000 : 1_400_000),
        },
        label: {
          text: `${prefix} ${target.name.split('/')[0].trim()}`,
          font: isSelected ? 'bold 11.5px Inter, sans-serif' : '10.5px Inter, sans-serif',
          fillColor: Color.fromCssColorString(isObserved ? '#d6f5e8' : '#fae3c2'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString(isSelected ? '#122126' : '#0b0d13').withAlpha(isSelected ? 0.94 : 0.8),
          pixelOffset: new Cartesian2(0, isSelected ? -26 : 19),
          eyeOffset: new Cartesian3(0, 0, isSelected ? -5_000 : 0),
          disableDepthTestDistance: isSelected ? Number.POSITIVE_INFINITY : undefined,
          // Declutter close-zoom labels: keep selected label prominent; show unselected labels only at very close zoom
          distanceDisplayCondition: new DistanceDisplayCondition(0, isSelected ? 1_600_000 : 28_000),
        },
      })
      overlayEntitiesRef.current.push(targetEntity)
    }

    if (selectedCoordinate) {
      const marker = viewer.entities.add({
        position: Cartesian3.fromDegrees(selectedCoordinate.lonDeg, selectedCoordinate.latDeg, 5000, MARS_ELLIPSOID),
        point: {
          pixelSize: 10,
          color: Color.fromCssColorString('#f27554'),
          outlineColor: Color.WHITE,
          outlineWidth: 2,
        },
      })
      overlayEntitiesRef.current.push(marker)

      const d = explorationLevel === 'L4' ? 0.08 : explorationLevel === 'L3' ? 0.22 : 0.65
      const ringPositions = Cartesian3.fromDegreesArrayHeights(
        [
          selectedCoordinate.lonDeg - d, selectedCoordinate.latDeg - d, 1200,
          selectedCoordinate.lonDeg + d, selectedCoordinate.latDeg - d, 1200,
          selectedCoordinate.lonDeg + d, selectedCoordinate.latDeg + d, 1200,
          selectedCoordinate.lonDeg - d, selectedCoordinate.latDeg + d, 1200,
        ],
        MARS_ELLIPSOID,
      )
      const areaEntity = viewer.entities.add({
        polygon: {
          hierarchy: new PolygonHierarchy(ringPositions),
          material: Color.fromCssColorString('#f27554').withAlpha(0.11),
          outline: true,
          outlineColor: Color.fromCssColorString('#f27554').withAlpha(0.75),
        },
      })
      overlayEntitiesRef.current.push(areaEntity)
    }
  }, [mode, footprints, landmarks, scienceTargets, selectedScienceTargetId, selectedCoordinate, explorationLevel, retryToken])

  // Pure, deterministic P3-P0.2 route coverage overlay model
  const routeOverlay = useMemo(
    () =>
      buildRouteCoverageOverlay({
        waypoints: routeWaypoints,
        routeEvaluation,
        routeEvaluationError,
        activeRegionId,
        routeEvaluationRegionId,
        routeEvaluationWaypointKey,
        routeEvaluationDtmKey,
        activeDtmKey,
      }),
    [
      routeWaypoints,
      routeEvaluation,
      routeEvaluationError,
      activeRegionId,
      routeEvaluationRegionId,
      routeEvaluationWaypointKey,
      routeEvaluationDtmKey,
      activeDtmKey,
    ],
  )

  const routeEvalStamp = routeEvaluation?.processed_at ?? null
  useEffect(() => {
    setCoverageToggle(null)
    setSelectedRouteInspect(null)
  }, [routeOverlay.status, routeEvalStamp, activeRegionId])

  const effectiveShowCoverage = coverageToggle ?? routeOverlay.status === 'evaluated'

  useEffect(() => {
    if (!effectiveShowCoverage || mode !== 'map') {
      setSelectedRouteInspect(null)
    }
  }, [effectiveShowCoverage, mode])

  // Dedicated routeEntitiesRef lifecycle: updating route evidence or toggling overlay
  // never destroys/recreates landmarks, footprints, science targets, or the Cesium Viewer.
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of routeEntitiesRef.current) {
      viewer.entities.remove(entity)
    }
    routeEntitiesRef.current = []

    if (mode !== 'map' || routeOverlay.status === 'empty') return

    const drawCoverage = effectiveShowCoverage && routeOverlay.status === 'evaluated'

    if (drawCoverage) {
      for (const span of routeOverlay.spans) {
        if (span.coordinates.length < 2) continue
        const heightM =
          span.state === 'out_of_coverage' ? 3750 : span.state === 'nodata' ? 3700 : 3600
        const positions = span.coordinates.map((pt) =>
          Cartesian3.fromDegrees(pt.lonDeg, pt.latDeg, heightM, MARS_ELLIPSOID),
        )
        const material =
          span.state === 'valid'
            ? Color.fromCssColorString(ROUTE_COLORS.valid)
            : span.state === 'nodata'
              ? new PolylineDashMaterialProperty({
                  color: Color.fromCssColorString(ROUTE_COLORS.nodata),
                  dashLength: 14,
                  dashPattern: 0x0ff0,
                })
              : span.state === 'out_of_coverage'
                ? new PolylineDashMaterialProperty({
                    color: Color.fromCssColorString(ROUTE_COLORS.out_of_coverage),
                    dashLength: 8,
                    dashPattern: 0x0f0f,
                  })
                : Color.fromCssColorString(ROUTE_COLORS.unevaluated)

        const spanEntity = viewer.entities.add({
          name: formatCoverageStateLabel(span.state),
          properties: { marsightRouteSpan: span },
          polyline: {
            positions,
            width: span.state === 'out_of_coverage' ? 3.5 : 4,
            material,
            clampToGround: false,
          },
        })
        routeEntitiesRef.current.push(spanEntity)
      }

      for (const gap of routeOverlay.gapMarkers) {
        const gapEntity = viewer.entities.add({
          name: gap.state === 'nodata' ? 'NoData sample gap' : 'Out-of-coverage sample gap',
          position: Cartesian3.fromDegrees(gap.lonDeg, gap.latDeg, 4200, MARS_ELLIPSOID),
          properties: { marsightRouteGap: gap },
          billboard: {
            image: gap.state === 'nodata' ? NODATA_DIAMOND_ICON : OOB_RING_ICON,
            width: 18,
            height: 18,
            disableDepthTestDistance: 1_200_000,
          },
        })
        routeEntitiesRef.current.push(gapEntity)
      }

      for (const tr of routeOverlay.transitionMarkers) {
        const trEntity = viewer.entities.add({
          name: `DTM Transition (Leg ${tr.betweenLegs[0]} → ${tr.betweenLegs[1]})`,
          position: Cartesian3.fromDegrees(tr.lonDeg, tr.latDeg, 4700, MARS_ELLIPSOID),
          properties: { marsightDtmTransition: tr },
          billboard: {
            image: DTM_TRANSITION_ICON,
            width: 22,
            height: 22,
            disableDepthTestDistance: 1_500_000,
          },
          label: {
            text: '⇄ DTM',
            font: 'bold 10px Inter, sans-serif',
            fillColor: Color.fromCssColorString('#d9f8ff'),
            showBackground: true,
            backgroundColor: Color.fromCssColorString('#0a151b').withAlpha(0.86),
            pixelOffset: new Cartesian2(0, 18),
            distanceDisplayCondition: new DistanceDisplayCondition(0, 1_800_000),
          },
        })
        routeEntitiesRef.current.push(trEntity)
      }
    } else if (routeWaypoints.length > 1) {
      // Neutral baseline (unevaluated, stale, error, or coverage toggle OFF).
      // Split across antimeridian to prevent equatorial chord artifacts.
      const isStaleOrError = routeOverlay.status === 'stale' || routeOverlay.status === 'error'
      let chunk: Cartesian3[] = []
      const flushBaseline = () => {
        if (chunk.length < 2) {
          chunk = []
          return
        }
        const baselineEntity = viewer.entities.add({
          polyline: {
            positions: chunk,
            width: 2.6,
            material: isStaleOrError
              ? new PolylineDashMaterialProperty({
                  color: Color.fromCssColorString(ROUTE_COLORS.unevaluated),
                  dashLength: 10,
                  dashPattern: 0x0ff0,
                })
              : Color.fromCssColorString(ROUTE_COLORS.unevaluated),
            clampToGround: false,
          },
        })
        routeEntitiesRef.current.push(baselineEntity)
        chunk = []
      }
      routeWaypoints.forEach((wp, idx) => {
        if (idx > 0 && Math.abs(wp.lonDeg - routeWaypoints[idx - 1].lonDeg) > 180) {
          flushBaseline()
        }
        chunk.push(Cartesian3.fromDegrees(wp.lonDeg, wp.latDeg, 3500, MARS_ELLIPSOID))
      })
      flushBaseline()
    }

    routeWaypoints.forEach((wp, index) => {
      const pointEntity = viewer.entities.add({
        position: Cartesian3.fromDegrees(wp.lonDeg, wp.latDeg, 4500, MARS_ELLIPSOID),
        point: {
          pixelSize: 8.5,
          color: Color.fromCssColorString('#f6b289'),
          outlineColor: Color.fromCssColorString('#141110'),
          outlineWidth: 2,
        },
        label: wp.label
          ? {
              text: `WP${index + 1}`,
              font: '11px Inter, sans-serif',
              fillColor: Color.fromCssColorString('#f2f0ec'),
              showBackground: true,
              backgroundColor: Color.fromCssColorString('#111317').withAlpha(0.8),
              pixelOffset: new Cartesian2(0, 22),
              distanceDisplayCondition: new DistanceDisplayCondition(0, 3_200_000),
            }
          : undefined,
      })
      routeEntitiesRef.current.push(pointEntity)
    })

    return () => {
      if (!viewer.isDestroyed()) {
        for (const entity of routeEntitiesRef.current) {
          viewer.entities.remove(entity)
        }
        routeEntitiesRef.current = []
      }
    }
  }, [mode, routeOverlay, routeWaypoints, effectiveShowCoverage, retryToken])

  // Fly camera to focusTarget when triggered with stale-flight cancellation
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !focusTarget || !active || mode !== 'map') return
    if (lastFocusSeqRef.current === focusTarget.seq) return
    lastFocusSeqRef.current = focusTarget.seq
    hasPerformedRevealRef.current = true
    viewer.camera.cancelFlight()
    const flightToken = flightControllerRef.current.begin()
    const duration = resolveFlightDuration('region_focus', reducedMotion())
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(
        focusTarget.lonDeg,
        focusTarget.latDeg,
        focusTarget.heightMeters ?? MARS_ELLIPSOID.maximumRadius * 0.95,
        MARS_ELLIPSOID,
      ),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      duration,
      easingFunction: EasingFunction.CUBIC_IN_OUT,
      complete: () => {
        if (!flightControllerRef.current.isCurrent(flightToken)) return
      },
    })
  }, [focusTarget, active, mode])

  const retryImagery = useCallback(() => {
    setErrorReason(null)
    setLayerWarning(null)
    setStatus('loading')
    setRetryToken((n) => n + 1)
  }, [])

  const activeLayerMeta = layerStack.primaryLayer
  const levelMeta = EXPLORATION_LEVEL_META[explorationLevel]
  const activeNotice = layerWarning ?? layerStack.notice

  return (
    <section
      className={`mars-globe mode-${mode} ${active ? 'is-active' : 'is-hidden'}`}
      aria-label="Interactive 3D Mars globe"
      aria-hidden={!active}
    >
      <div className="globe-heading">
        <span className="eyebrow">
          MARS · IAU 2000 ELLIPSOID{mode === 'map' ? ` · ${levelMeta.shortLabel}` : ''}
        </span>
        <span className={`globe-status ${status}`}>
          <i aria-hidden="true" />
          {status === 'ready'
            ? `${activeLayerMeta.shortLabel.toUpperCase()} · ${activeLayerMeta.resolutionLabel}`
            : status === 'fallback'
              ? 'IMAGERY UNAVAILABLE'
              : 'INITIALIZING PLANETARY VISUALIZATION'}
        </span>
      </div>

      <div className="globe-hud-bar">
        <div className="globe-hud-top-left" aria-live="polite">
          {mode === 'map' && (
            <span className="hud-level-badge" title={levelMeta.summary}>
              {explorationLevel} · {explorationMode === 'auto' ? 'AUTO' : 'MANUAL'}
            </span>
          )}
          <span>
            {hoverCoord
              ? `CURSOR ${formatLat(hoverCoord.latDeg)} · ${formatLon(hoverCoord.lonDeg)}`
              : `ORBIT ${cameraAltitudeKm.toLocaleString()} KM`}
          </span>
          {mode === 'map' && (
            <span className="hud-layer-gsd">
              {activeLayerMeta.shortLabel} ({activeLayerMeta.resolutionLabel})
            </span>
          )}
        </div>

        {mode === 'overview' && (onBasemapLayerChange || onModeChange) && (
          <div className="globe-controls" role="toolbar" aria-label="Mars globe layer controls">
            {onBasemapLayerChange && (
              <div className="globe-layer-pills" role="group" aria-label="Basemap layer">
                {(['viking_vis', 'mola_shade'] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={`globe-layer-pill ${basemapLayer === id ? 'selected' : ''}`}
                    aria-pressed={basemapLayer === id}
                    onClick={() => onBasemapLayerChange(id)}
                    title={MARS_BASEMAP_LAYERS[id].description}
                  >
                    {MARS_BASEMAP_LAYERS[id].shortLabel}
                  </button>
                ))}
              </div>
            )}
            {onModeChange && (
              <button
                type="button"
                className="globe-expand-btn"
                onClick={() => onModeChange('map')}
                title="Open full Mars Intelligence Map"
              >
                Expand ↗
              </button>
            )}
          </div>
        )}
      </div>

      {mode === 'map' && activeNotice && (
        <p className="globe-layer-notice" role="status">
          {activeNotice}
        </p>
      )}

      {mode === 'map' && routeOverlay.status !== 'empty' && (
        <div className="route-cov-shell" aria-label="Route coverage overlay controls and legend">
          <div className="route-cov-bar">
            <span className={`route-cov-status status-${routeOverlay.status}`}>
              <i aria-hidden="true" />
              {routeOverlay.status === 'evaluated'
                ? `COVERAGE: ${formatPct(routeOverlay.summary.sampledValidFraction)} sampled valid`
                : routeOverlay.status === 'stale'
                  ? 'STALE EVALUATION'
                  : routeOverlay.status === 'error'
                    ? 'EVALUATION FAILED'
                    : 'UNEVALUATED ROUTE'}
            </span>

            <div className="route-cov-actions">
              <button
                type="button"
                className={`route-cov-toggle ${effectiveShowCoverage ? 'active' : ''}`}
                aria-pressed={effectiveShowCoverage}
                disabled={routeOverlay.status !== 'evaluated'}
                onClick={() => setCoverageToggle((prev) => !(prev ?? routeOverlay.status === 'evaluated'))}
              >
                Overlay: {effectiveShowCoverage ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                className="route-cov-legend-btn"
                aria-expanded={legendExpanded}
                onClick={() => setLegendExpanded((v) => !v)}
              >
                Legend {legendExpanded ? '▾' : '▸'}
              </button>
            </div>
          </div>

          {legendExpanded && (
            <div className="route-cov-body">
              <p className="route-cov-msg">{routeOverlay.summary.statusMessage}</p>

              <ul className="route-cov-swatches" aria-label="Line and marker key">
                <li>
                  <span className="rc-swatch rc-valid" aria-hidden="true" />
                  Valid sampled span
                </li>
                <li>
                  <span className="rc-swatch rc-nodata" aria-hidden="true" />
                  NoData / unverified (◇)
                </li>
                <li>
                  <span className="rc-swatch rc-oob" aria-hidden="true" />
                  Out of coverage (⊗)
                </li>
                <li>
                  <span className="rc-swatch rc-neutral" aria-hidden="true" />
                  Unevaluated / stale
                </li>
                <li>
                  <span className="rc-swatch rc-dtm" aria-hidden="true" />
                  DTM transition (◈)
                </li>
              </ul>

              {routeOverlay.status === 'evaluated' && (
                <div className="route-cov-stats">
                  <span>
                    <strong>Sampled valid pixels:</strong> {routeOverlay.summary.validSamples}/
                    {routeOverlay.summary.requestedSamples} ({formatPct(routeOverlay.summary.sampledValidFraction)}) ·
                    NoData {routeOverlay.summary.nodataSamples} · OOB {routeOverlay.summary.outOfCoverageSamples}
                  </span>
                  {routeOverlay.summary.perLegFootprintFractions.length > 0 && (
                    <span>
                      <strong>STAC footprint overlap (≠ valid pixels):</strong>{' '}
                      {routeOverlay.summary.perLegFootprintFractions
                        .map(
                          (pair) =>
                            `Leg ${pair.legIndex}: ${formatPct(pair.footprintFraction)} footprint vs ${formatPct(pair.sampledValidFraction)} valid`,
                        )
                        .join(' · ')}
                    </span>
                  )}
                  <span>
                    <strong>DTMs used ({routeOverlay.summary.distinctDtmIds.length}):</strong>{' '}
                    {routeOverlay.summary.distinctDtmIds.length > 0
                      ? routeOverlay.summary.distinctDtmIds.join(', ')
                      : 'None'}
                    {routeOverlay.summary.transitionCount > 0
                      ? ` · ${routeOverlay.summary.transitionCount} transition(s)`
                      : ''}
                    {routeOverlay.summary.routeTotalsComparable === false ? ' · Non-comparable cross-DTM totals' : ''}
                  </span>
                  {routeOverlay.summary.stacTruncatedCollections.length > 0 && (
                    <span className="route-cov-warn">
                      STAC search truncated (incomplete candidate list):{' '}
                      {routeOverlay.summary.stacTruncatedCollections.join(', ')}.
                    </span>
                  )}
                  {routeOverlay.summary.dtmCapSkippedCandidates.length > 0 && (
                    <span className="route-cov-warn">
                      2-COG route cap skipped: {routeOverlay.summary.dtmCapSkippedCandidates.join(', ')}.
                    </span>
                  )}
                </div>
              )}

              {routeOverlay.status === 'evaluated' &&
                effectiveShowCoverage &&
                (routeOverlay.transitionMarkers.length > 0 || routeOverlay.gapMarkers.length > 0) && (
                  <div className="route-cov-chips" role="group" aria-label="Quick inspect route markers">
                    {routeOverlay.transitionMarkers.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        className="route-cov-chip chip-dtm"
                        onClick={() => setSelectedRouteInspect({ kind: 'transition', data: tr })}
                      >
                        ◈ Inspect DTM Leg {tr.betweenLegs[0]}→{tr.betweenLegs[1]}
                      </button>
                    ))}
                    {routeOverlay.gapMarkers.slice(0, 6).map((gap) => (
                      <button
                        key={gap.id}
                        type="button"
                        className={`route-cov-chip chip-${gap.state === 'nodata' ? 'nodata' : 'oob'}`}
                        onClick={() => setSelectedRouteInspect({ kind: 'gap', data: gap })}
                      >
                        {gap.state === 'nodata' ? '◇' : '⊗'} Inspect {gap.state === 'nodata' ? 'NoData' : 'OOB'} Leg{' '}
                        {gap.legIndex} ({gap.distanceM.toFixed(0)} m)
                      </button>
                    ))}
                    {routeOverlay.gapMarkers.length > 6 && (
                      <span className="route-cov-chip-more" role="note">
                        +{routeOverlay.gapMarkers.length - 6} more gap marker(s) on globe
                      </span>
                    )}
                  </div>
                )}

              <p className="route-cov-caveat">
                Sampled centreline only (not continuous corridor verification). Missing evidence is not proof of safe
                terrain. Click any route span, gap marker, or DTM transition marker to inspect provenance.
              </p>
            </div>
          )}

          {selectedRouteInspect && (
            <div className="route-cov-inspector" role="region" aria-label="Selected route evidence details">
              <div className="route-cov-inspector-head">
                <strong>
                  {selectedRouteInspect.kind === 'transition'
                    ? `DTM Transition · Leg ${selectedRouteInspect.data.betweenLegs[0]} → ${selectedRouteInspect.data.betweenLegs[1]}`
                    : selectedRouteInspect.kind === 'gap'
                      ? `${selectedRouteInspect.data.state === 'nodata' ? 'NoData Sample Gap' : 'Out-of-Coverage Sample Gap'} · Leg ${selectedRouteInspect.data.legIndex}`
                      : `${formatCoverageStateLabel(selectedRouteInspect.data.state)}${
                          selectedRouteInspect.data.legIndex != null ? ` · Leg ${selectedRouteInspect.data.legIndex}` : ''
                        }`}
                </strong>
                <button
                  type="button"
                  className="route-cov-close"
                  aria-label="Dismiss route evidence inspector"
                  onClick={() => setSelectedRouteInspect(null)}
                >
                  ×
                </button>
              </div>

              {selectedRouteInspect.kind === 'transition' ? (
                <dl className="route-cov-dl">
                  <div>
                    <dt>Boundary Waypoint</dt>
                    <dd>
                      {selectedRouteInspect.data.waypointLabel} ({formatLat(selectedRouteInspect.data.latDeg)},{' '}
                      {formatLon(selectedRouteInspect.data.lonDeg)})
                    </dd>
                  </div>
                  <div>
                    <dt>From DTM (Leg {selectedRouteInspect.data.betweenLegs[0]})</dt>
                    <dd>
                      {selectedRouteInspect.data.fromItemId ?? 'None (no intersecting DTM)'}
                      {selectedRouteInspect.data.fromCollection ? ` · ${selectedRouteInspect.data.fromCollection}` : ''}
                      {selectedRouteInspect.data.fromResolutionM != null
                        ? ` · ~${selectedRouteInspect.data.fromResolutionM} m`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>To DTM (Leg {selectedRouteInspect.data.betweenLegs[1]})</dt>
                    <dd>
                      {selectedRouteInspect.data.toItemId ?? 'None (no intersecting DTM)'}
                      {selectedRouteInspect.data.toCollection ? ` · ${selectedRouteInspect.data.toCollection}` : ''}
                      {selectedRouteInspect.data.toResolutionM != null
                        ? ` · ~${selectedRouteInspect.data.toResolutionM} m`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Vertical References</dt>
                    <dd>
                      From: {selectedRouteInspect.data.fromVerticalReference ?? 'Unavailable'} | To:{' '}
                      {selectedRouteInspect.data.toVerticalReference ?? 'Unavailable'}
                    </dd>
                  </div>
                  <div>
                    <dt>Note</dt>
                    <dd>{selectedRouteInspect.data.note}</dd>
                  </div>
                </dl>
              ) : (
                <dl className="route-cov-dl">
                  <div>
                    <dt>Segment / Leg</dt>
                    <dd>
                      {selectedRouteInspect.data.fromLabel ?? '—'} → {selectedRouteInspect.data.toLabel ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Samples &amp; Spacing</dt>
                    <dd>
                      {selectedRouteInspect.kind === 'gap'
                        ? `${selectedRouteInspect.data.isolated ? 'Isolated 1-sample gap' : 'Unconnected gap'} at ${selectedRouteInspect.data.distanceM.toFixed(0)} m`
                        : `${selectedRouteInspect.data.sampleCount} samples (${selectedRouteInspect.data.intervalCount} interval(s))`}
                      {selectedRouteInspect.data.approxSampleSpacingM != null
                        ? ` · ~${selectedRouteInspect.data.approxSampleSpacingM} m spacing`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>DTM Product</dt>
                    <dd>
                      {selectedRouteInspect.data.dtmItemId ?? 'None (out of coverage / unavailable)'}
                      {selectedRouteInspect.data.dtmCollection ? ` · ${selectedRouteInspect.data.dtmCollection}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Posting &amp; Overview</dt>
                    <dd>
                      {selectedRouteInspect.data.dtmResolutionM != null
                        ? `~${selectedRouteInspect.data.dtmResolutionM} m`
                        : 'Unavailable'}
                      {selectedRouteInspect.data.overviewFactorUsed != null
                        ? ` (${selectedRouteInspect.data.overviewFactorUsed}× overview)`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Vertical Reference</dt>
                    <dd>{selectedRouteInspect.data.verticalReference ?? 'Unavailable'}</dd>
                  </div>
                  <div>
                    <dt>Leg Sample Counts</dt>
                    <dd>
                      Valid {selectedRouteInspect.data.legValidSamples ?? '—'} /{' '}
                      {selectedRouteInspect.data.legRequestedSamples ?? '—'} · NoData{' '}
                      {selectedRouteInspect.data.legNodataSamples ?? '—'} · OOB{' '}
                      {selectedRouteInspect.data.legOobSamples ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>STAC Footprint vs Valid</dt>
                    <dd>
                      Footprint {formatPct(selectedRouteInspect.data.footprintIntersectionFraction)} · Valid pixels{' '}
                      {selectedRouteInspect.data.legRequestedSamples
                        ? formatPct(
                            (selectedRouteInspect.data.legValidSamples ?? 0) /
                              selectedRouteInspect.data.legRequestedSamples,
                          )
                        : 'Unavailable'}
                    </dd>
                  </div>
                  {selectedRouteInspect.data.uncertaintyNotes.length > 0 && (
                    <div>
                      <dt>Limitations</dt>
                      <dd>{selectedRouteInspect.data.uncertaintyNotes.join(' ')}</dd>
                    </div>
                  )}
                </dl>
              )}

              <p className="route-cov-caveat">
                GSD does not establish resolving power. Sampled centreline evidence does not certify route safety.
              </p>
            </div>
          )}
        </div>
      )}

      <div ref={stageRef} className={`globe-stage ${status === 'fallback' ? 'fallback' : ''}`}>
        <div
          className={`cesium-host ${status === 'ready' ? 'is-ready' : ''}`}
          ref={hostRef}
          role="img"
          aria-label="Interactive 3D Mars globe rendered with CesiumJS using the Mars 2000 ellipsoid and progressive NASA/USGS orbital mosaics."
        />

        {status === 'loading' && (
          <div className="globe-loading-overlay" role="status" aria-live="polite">
            <MarsightMark size={40} className="globe-loading-emblem" />
            <div className="globe-spinner" aria-hidden="true" />
            <strong>INITIALIZING PLANETARY VISUALIZATION</strong>
            <span>Streaming Mars Trek Viking VIS global mosaic…</span>
          </div>
        )}

        {status === 'fallback' && (
          <div className="globe-fallback-overlay" role="alert">
            <strong>MARS IMAGERY UNAVAILABLE</strong>
            <p>{errorReason || 'Mars Trek tiles could not be loaded right now.'}</p>
            <button type="button" className="globe-retry-btn" onClick={retryImagery}>
              Retry connection
            </button>
          </div>
        )}
      </div>

      <div className="globe-meta-row">
        <p className="globe-credit">
          {activeLayerMeta.credit} · <span>{activeLayerMeta.dataTypeLabel}</span> ·{' '}
          <a href={activeLayerMeta.sourceUrl} target="_blank" rel="noreferrer">
            Source ↗
          </a>
          {' · '}Ellipsoid 3,396.19 × 3,376.20 km
          <span className="globe-visual-note" title={`${ARTISTIC_LIGHTING_DISCLOSURE}. ${MARS_ATMOSPHERE_DISCLOSURE}.`}>
            {' · '}Illustrative atmosphere &amp; lighting
          </span>
        </p>
        <div className="globe-instructions" aria-hidden="true">
          {resolveGlobeInteractionPolicy(mode)
            .interactionHint.split(' · ')
            .map((part, idx) => (
              <span key={part}>
                {idx > 0 && <em className="globe-instr-sep">·</em>}
                {part}
              </span>
            ))}
        </div>
      </div>
    </section>
  )
}
