import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CallbackProperty,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  DirectionalLight,
  DistanceDisplayCondition,
  Ellipsoid,
  Entity,
  GeographicTilingScheme,
  Globe,
  ImageryLayer,
  Math as CesiumMath,
  PerspectiveFrustum,
  PolygonHierarchy,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  SingleTileImageryProvider,
  UrlTemplateImageryProvider,
  Viewer,
} from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { apiUrl } from '../shared/apiClient'
import type { ScienceTarget } from '../shared/marsRegions'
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
const TARGET_SHORTER_AXIS_FOV_RAD = CesiumMath.toRadians(54)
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
  footprints?: GlobeFootprint[]
  routeWaypoints?: GlobeRouteWaypoint[]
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

export function MarsGlobe({
  mode,
  active,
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
  footprints = [],
  routeWaypoints = [],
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
  const overlayEntitiesRef = useRef<Entity[]>([])
  const hoveredFootprintIdRef = useRef<string | null>(null)
  const activeRef = useRef(active)
  const modeRef = useRef(mode)
  const wasInMapRef = useRef(mode === 'map')
  const focusTargetRef = useRef(focusTarget)
  focusTargetRef.current = focusTarget
  const userPausedRef = useRef(false)
  const onSelectRef = useRef(onCoordinateSelect)
  const onHoverRef = useRef(onCoordinateHover)
  const onFootprintSelectRef = useRef(onFootprintSelect)
  const onLandmarkSelectRef = useRef(onLandmarkSelect)
  const onScienceTargetSelectRef = useRef(onScienceTargetSelect)
  const onViewportExploreRef = useRef(onViewportExplore)
  const onLayerStateChangeRef = useRef(onLayerStateChange)

  const syncCameraFrustum = useCallback((viewer: Viewer) => {
    if (viewer.isDestroyed()) return
    const width = viewer.canvas.clientWidth
    const height = viewer.canvas.clientHeight
    const frustum = viewer.camera.frustum
    if (!width || !height || !(frustum instanceof PerspectiveFrustum)) return
    const aspect = width / height
    const longerFactor = Math.max(aspect, 1 / aspect)
    frustum.fov = Math.min(
      CesiumMath.toRadians(92),
      2 * Math.atan(Math.tan(TARGET_SHORTER_AXIS_FOV_RAD / 2) * longerFactor),
    )
  }, [])

  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [errorReason, setErrorReason] = useState<string | null>(null)
  const [layerWarning, setLayerWarning] = useState<string | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const [autoRotate, setAutoRotate] = useState(() => !reducedMotion())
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
    userPausedRef.current = !autoRotate
  }, [autoRotate])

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

  // Update zoom limits and framing when switching between Overview and Mars Map
  useEffect(() => {
    const viewer = viewerRef.current
    if (!active) return
    if (viewer && !viewer.isDestroyed()) {
      const controller = viewer.scene.screenSpaceCameraController
      controller.minimumZoomDistance =
        mode === 'map' ? 1_500 : MARS_ELLIPSOID.maximumRadius * 0.22

      if (mode === 'overview' && wasInMapRef.current) {
        wasInMapRef.current = false
        levelRef.current = 'L1'
        setExplorationLevel('L1')
        viewer.camera.setView({
          destination: Cartesian3.fromDegrees(
            DEFAULT_CAMERA_LON_DEG,
            DEFAULT_CAMERA_LAT_DEG,
            DEFAULT_CAMERA_HEIGHT_M,
            MARS_ELLIPSOID,
          ),
          orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
        })
      } else if (mode === 'map') {
        const shouldFlyToTarget = !wasInMapRef.current && focusTargetRef.current
        wasInMapRef.current = true
        if (shouldFlyToTarget && focusTargetRef.current) {
          viewer.camera.flyTo({
            destination: Cartesian3.fromDegrees(
              focusTargetRef.current.lonDeg,
              focusTargetRef.current.latDeg,
              focusTargetRef.current.heightMeters ?? MARS_ELLIPSOID.maximumRadius * 0.95,
              MARS_ELLIPSOID,
            ),
            orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
            duration: reducedMotion() ? 0 : 1.0,
          })
        }
      }
      const raf = window.requestAnimationFrame(() => {
        if (!viewer.isDestroyed()) {
          viewer.resize()
          syncCameraFrustum(viewer)
        }
      })
      return () => window.cancelAnimationFrame(raf)
    }
    return undefined
  }, [mode, active, syncCameraFrustum])

  // Prevent page scrolling when scrolling directly over the globe stage
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const preventWheelScroll = (event: WheelEvent) => {
      event.preventDefault()
    }
    stage.addEventListener('wheel', preventWheelScroll, { passive: false })
    return () => stage.removeEventListener('wheel', preventWheelScroll)
  }, [])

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
      const marsGlobe = new Globe(MARS_ELLIPSOID)
      marsGlobe.baseColor = Color.fromCssColorString('#23130f')
      marsGlobe.enableLighting = true
      marsGlobe.dynamicAtmosphereLighting = false
      marsGlobe.showGroundAtmosphere = false
      marsGlobe.preloadAncestors = true
      marsGlobe.preloadSiblings = true
      marsGlobe.maximumScreenSpaceError = 1.5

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
        msaaSamples: 4,
        navigationHelpButton: false,
        requestRenderMode: false,
        scene3DOnly: true,
        sceneModePicker: false,
        selectionIndicator: false,
        skyAtmosphere: false,
        skyBox: false,
        timeline: false,
        useBrowserRecommendedResolution: false,
        contextOptions: { webgl: { alpha: true, antialias: true } },
      })

      const activeViewer = viewer
      viewerRef.current = activeViewer
      activeViewer.resolutionScale = Math.min(window.devicePixelRatio || 1, 2)
      activeViewer.scene.backgroundColor = Color.TRANSPARENT
      activeViewer.camera.constrainedAxis = Cartesian3.UNIT_Z

      const directionalLight = new DirectionalLight({
        direction: Cartesian3.normalize(new Cartesian3(-0.6, -0.7, 0.38), new Cartesian3()),
        color: new Color(1.0, 0.96, 0.92, 1.0),
        intensity: 2.35,
      })
      activeViewer.scene.light = directionalLight

      const controller = activeViewer.scene.screenSpaceCameraController
      controller.minimumZoomDistance =
        modeRef.current === 'map' ? 1_500 : MARS_ELLIPSOID.maximumRadius * 0.22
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

      const baseLayer = activeViewer.imageryLayers.addImageryProvider(baseProvider)
      baseLayer.brightness = 1.24
      baseLayer.contrast = 1.06
      baseLayer.gamma = 1.08
      layerMapRef.current.clear()
      layerMapRef.current.set('viking_vis', baseLayer)

      activeViewer.camera.setView({
        destination: Cartesian3.fromDegrees(
          DEFAULT_CAMERA_LON_DEG,
          DEFAULT_CAMERA_LAT_DEG,
          DEFAULT_CAMERA_HEIGHT_M,
          MARS_ELLIPSOID,
        ),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      })
      syncCameraFrustum(activeViewer)

      let resizeObserver: ResizeObserver | undefined
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!activeViewer.isDestroyed()) {
            activeViewer.resize()
            syncCameraFrustum(activeViewer)
          }
        })
        resizeObserver.observe(container)
      }

      resetTimeout()

      let sawTileRequests = false
      const removeTileProgress = activeViewer.scene.globe.tileLoadProgressEvent.addEventListener((pending) => {
        if (pending > 0) sawTileRequests = true
        if (!disposed && !markedReady && pending === 0 && (sawTileRequests || activeViewer.scene.globe.tilesLoaded)) {
          markedReady = true
          if (fallbackTimer) window.clearTimeout(fallbackTimer)
          setErrorReason(null)
          setStatus('ready')
        }
      })

      const pauseTemporarily = () => {
        interacting = true
        if (resumeTimer) window.clearTimeout(resumeTimer)
      }

      const scheduleResume = () => {
        if (resumeTimer) window.clearTimeout(resumeTimer)
        resumeTimer = window.setTimeout(() => {
          interacting = false
        }, RESUME_ROTATION_DELAY_MS)
      }

      const canvas = activeViewer.canvas
      const onPointerDown = () => pauseTemporarily()
      const onPointerUp = () => scheduleResume()
      const onWheel = () => {
        pauseTemporarily()
        scheduleResume()
      }
      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('wheel', onWheel, { passive: true })
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)

      // Hover & click picking: footprints / landmarks first, then ellipsoid surface coordinates
      handler = new ScreenSpaceEventHandler(canvas)
      handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
        if (!activeRef.current || activeViewer.isDestroyed()) return
        const pickedObj = activeViewer.scene.pick(movement.endPosition) as
          | { id?: Entity & { properties?: Record<string, { getValue?: () => unknown }> } }
          | undefined
        const pickedFp = pickedObj?.id?.properties?.marsightFootprint?.getValue?.() as GlobeFootprint | undefined
        const pickedLm = pickedObj?.id?.properties?.marsightLandmark?.getValue?.() as MarsLandmark | undefined
        const pickedTarget = pickedObj?.id?.properties?.marsightScienceTarget?.getValue?.() as ScienceTarget | undefined
        hoveredFootprintIdRef.current = pickedFp ? pickedFp.id : null
        canvas.style.cursor = pickedFp || pickedLm || pickedTarget ? 'pointer' : ''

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
        const pickedObj = activeViewer.scene.pick(click.position) as
          | { id?: Entity & { properties?: Record<string, unknown> } }
          | undefined
        const entity = pickedObj?.id
        if (entity && entity.properties) {
          const fpProp = entity.properties.marsightFootprint?.getValue?.() as GlobeFootprint | undefined
          if (fpProp) {
            onFootprintSelectRef.current?.(fpProp)
            return
          }
          const lmProp = entity.properties.marsightLandmark?.getValue?.() as MarsLandmark | undefined
          if (lmProp) {
            onLandmarkSelectRef.current?.(lmProp)
            return
          }
          const targetProp = entity.properties.marsightScienceTarget?.getValue?.() as ScienceTarget | undefined
          if (targetProp) {
            onScienceTargetSelectRef.current?.(targetProp)
            return
          }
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

        if (!activeRef.current) return

        // Auto-rotate smoothly only in Overview (L1) or when user hasn't zoomed into Map details
        const allowAutoSpin = modeRef.current === 'overview' || levelRef.current === 'L1'
        if (allowAutoSpin && !interacting && !userPausedRef.current && !reducedMotion()) {
          activeViewer.camera.rotateRight(seconds * AUTO_ROTATE_RAD_PER_SEC)
        }

        const camPos = activeViewer.camera.positionWC
        Cartesian3.normalize(camPos, lightPositionScratch)
        const angle = -0.52
        const cosA = Math.cos(angle)
        const sinA = Math.sin(angle)
        const sx = lightPositionScratch.x * cosA - lightPositionScratch.y * sinA
        const sy = lightPositionScratch.x * sinA + lightPositionScratch.y * cosA
        const sz = lightPositionScratch.z + 0.34
        Cartesian3.fromElements(-sx, -sy, -sz, lightDirection)
        Cartesian3.normalize(lightDirection, lightDirection)
        directionalLight.direction = lightDirection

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
        resizeObserver?.disconnect()
        removeTileProgress()
        removeMoveEnd()
        removePreRender()
        for (const unsub of layerErrorUnsubscribers) unsub()
        canvas.removeEventListener('pointerdown', onPointerDown)
        canvas.removeEventListener('wheel', onWheel)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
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
        layer = viewer.imageryLayers.addImageryProvider(provider)
        layer.brightness = id === 'mola_shade' || id === 'mola_hrsc_blend' ? 1.12 : 1.18
        layer.contrast = id === 'mola_shade' || id === 'mola_hrsc_blend' ? 1.04 : 1.06
        layer.gamma = 1.05
        map.set(id, layer)
      }

      if (layer) {
        layer.show = shouldShow && !errorTracker.isSuppressed(id)
        layer.alpha = id === GEOLOGY_OVERLAY_LAYER.id ? Math.max(0.1, Math.min(1, geologyAlpha)) : (def.defaultAlpha ?? 1.0)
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
  }, [layerStack, geologyAlpha])

  // Manage optional bounded COG preview overlay (SingleTileImageryProvider)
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
          layer.alpha = Math.max(0.1, Math.min(1, cogOverlayAlpha))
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
      cogOverlayLayerRef.current.layer.alpha = Math.max(0.1, Math.min(1, cogOverlayAlpha))
      viewer.imageryLayers.raiseToTop(cogOverlayLayerRef.current.layer)
    }
    return undefined
  }, [activeCogOverlay, mode, cogOverlayAlpha])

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
          distanceDisplayCondition: new DistanceDisplayCondition(80_000, 2_800_000),
        },
        label: {
          text: lm.name,
          font: '11px Inter, sans-serif',
          fillColor: Color.fromCssColorString('#f7efe6'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0d1017').withAlpha(0.75),
          pixelOffset: new Cartesian2(0, -14),
          distanceDisplayCondition: new DistanceDisplayCondition(80_000, 2_600_000),
        },
      })
      overlayEntitiesRef.current.push(lmEntity)
    }

    for (const fp of footprints) {
      const rings = extractFootprintRings(fp.footprint, fp.bbox, 2200)
      if (rings.length === 0) continue
      const isSelected = Boolean(fp.selected)
      const isDtm = fp.isDtm !== false
      const isHirise = fp.collection.includes('hirise')
      const baseColor = isSelected
        ? Color.fromCssColorString('#ffae70')
        : !isDtm
          ? Color.fromCssColorString('#a58fd8')
          : isHirise
            ? Color.fromCssColorString('#f27554')
            : Color.fromCssColorString('#74a9c8')

      for (const ring of rings) {
        const ringPositions = Cartesian3.fromDegreesArrayHeights(ring.flatDegreesHeights, MARS_ELLIPSOID)
        if (ringPositions.length < 4) continue
        const polyEntity = viewer.entities.add({
          name: fp.label,
          properties: { marsightFootprint: fp },
          polygon: {
            hierarchy: new PolygonHierarchy(ringPositions.slice(0, ringPositions.length - 1)),
            material: baseColor.withAlpha(isSelected ? 0.34 : isDtm ? 0.16 : 0.08),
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

    if (routeWaypoints.length > 0) {
      const positions = routeWaypoints.map((wp) =>
        Cartesian3.fromDegrees(wp.lonDeg, wp.latDeg, 3500, MARS_ELLIPSOID),
      )
      if (positions.length > 1) {
        const lineEntity = viewer.entities.add({
          polyline: {
            positions,
            width: 3,
            material: Color.fromCssColorString('#f27554'),
            clampToGround: false,
          },
        })
        overlayEntitiesRef.current.push(lineEntity)
      }
      routeWaypoints.forEach((wp, index) => {
        const pointEntity = viewer.entities.add({
          position: Cartesian3.fromDegrees(wp.lonDeg, wp.latDeg, 4500, MARS_ELLIPSOID),
          point: {
            pixelSize: 9,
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
                pixelOffset: new Cartesian2(0, -16),
                distanceDisplayCondition: new DistanceDisplayCondition(0, 3_200_000),
              }
            : undefined,
        })
        overlayEntitiesRef.current.push(pointEntity)
      })
    }

    for (const target of scienceTargets) {
      const isObserved = target.observationStatus === 'observed_in_dtm_or_mosaic'
      const targetColor = Color.fromCssColorString(isObserved ? '#73c6a3' : '#e2a45b')
      const targetEntity = viewer.entities.add({
        name: target.name,
        position: Cartesian3.fromDegrees(target.lonDeg, target.latDeg, 4800, MARS_ELLIPSOID),
        properties: { marsightScienceTarget: target },
        point: {
          pixelSize: 8,
          color: targetColor,
          outlineColor: Color.fromCssColorString('#080a0f'),
          outlineWidth: 1.75,
          distanceDisplayCondition: new DistanceDisplayCondition(0, 1_400_000),
        },
        label: {
          text: target.name.split('/')[0].trim(),
          font: '11px Inter, sans-serif',
          fillColor: Color.fromCssColorString(isObserved ? '#d6f5e8' : '#fae3c2'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0b0d13').withAlpha(0.84),
          pixelOffset: new Cartesian2(0, -15),
          distanceDisplayCondition: new DistanceDisplayCondition(0, 750_000),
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
  }, [mode, footprints, landmarks, scienceTargets, routeWaypoints, selectedCoordinate, explorationLevel])

  // Fly camera to focusTarget when triggered
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed() || !focusTarget) return
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(
        focusTarget.lonDeg,
        focusTarget.latDeg,
        focusTarget.heightMeters ?? MARS_ELLIPSOID.maximumRadius * 0.95,
        MARS_ELLIPSOID,
      ),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      duration: reducedMotion() ? 0 : 1.35,
    })
  }, [focusTarget])

  const zoomBy = useCallback(
    (factor: number) => {
      const viewer = viewerRef.current
      if (!viewer || viewer.isDestroyed()) return
      const minHeight = mode === 'map' ? 1_500 : MARS_ELLIPSOID.maximumRadius * 0.22
      const currentHeight = viewer.camera.positionCartographic?.height ?? DEFAULT_CAMERA_HEIGHT_M
      const step = currentHeight * factor
      if (factor > 0) {
        const safeStep = Math.max(0, Math.min(step, currentHeight - minHeight))
        if (safeStep > 0) viewer.camera.zoomIn(safeStep)
      } else {
        viewer.camera.zoomOut(Math.abs(step))
      }
    },
    [mode],
  )

  const resetView = useCallback(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    levelRef.current = 'L1'
    setExplorationLevel('L1')
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(
        DEFAULT_CAMERA_LON_DEG,
        DEFAULT_CAMERA_LAT_DEG,
        DEFAULT_CAMERA_HEIGHT_M,
        MARS_ELLIPSOID,
      ),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      duration: reducedMotion() ? 0 : 1.0,
    })
  }, [])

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

        <div className="globe-controls" role="toolbar" aria-label="Mars globe camera controls">
          {onBasemapLayerChange && mode === 'overview' && (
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
          <button
            type="button"
            onClick={() => setAutoRotate((prev) => !prev)}
            aria-pressed={!autoRotate}
            aria-label={autoRotate ? 'Pause planetary rotation' : 'Resume planetary rotation'}
            title={autoRotate ? 'Pause planetary rotation' : 'Resume planetary rotation'}
          >
            {autoRotate ? '❚❚' : '▶'}
          </button>
          <button type="button" onClick={() => zoomBy(0.32)} title="Zoom in" aria-label="Zoom in">
            +
          </button>
          <button type="button" onClick={() => zoomBy(-0.38)} title="Zoom out" aria-label="Zoom out">
            −
          </button>
          <button type="button" onClick={resetView} title="Reset Mars view" aria-label="Reset Mars view">
            ⌖
          </button>
          {onModeChange && mode === 'overview' && (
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
      </div>

      {mode === 'map' && activeNotice && (
        <p className="globe-layer-notice" role="status">
          {activeNotice}
        </p>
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
        </p>
        <div className="globe-instructions" aria-hidden="true">
          DRAG TO ROTATE <span>·</span> SCROLL TO ZOOM <span>·</span> CLICK TO SAMPLE
        </div>
      </div>
    </section>
  )
}
