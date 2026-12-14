import { useCallback, useEffect, useRef, useState } from 'react'
import {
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
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  UrlTemplateImageryProvider,
  Viewer,
} from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import type { MarsCoordinate } from '../shared/planetaryMath'
import {
  MARS_BASEMAP_LAYERS,
  type GlobeFocusTarget,
  type GlobeFootprint,
  type GlobeRouteWaypoint,
  type MarsBasemapLayerId,
} from './marsBasemaps'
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

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export type MarsGlobeProps = {
  mode: 'overview' | 'map'
  active: boolean
  basemapLayer?: MarsBasemapLayerId
  onBasemapLayerChange?: (layer: MarsBasemapLayerId) => void
  footprints?: GlobeFootprint[]
  routeWaypoints?: GlobeRouteWaypoint[]
  focusTarget?: GlobeFocusTarget | null
  selectedCoordinate?: MarsCoordinate | null
  onCoordinateSelect?: (coord: MarsCoordinate) => void
  onCoordinateHover?: (coord: MarsCoordinate | null) => void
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

export function MarsGlobe({
  mode,
  active,
  basemapLayer = 'viking_vis',
  onBasemapLayerChange,
  footprints = [],
  routeWaypoints = [],
  focusTarget = null,
  selectedCoordinate = null,
  onCoordinateSelect,
  onCoordinateHover,
  onModeChange,
}: MarsGlobeProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<Viewer | null>(null)
  const imageryLayerRef = useRef<ImageryLayer | null>(null)
  const overlayEntitiesRef = useRef<Entity[]>([])
  const activeRef = useRef(active)
  const wasInMapRef = useRef(mode === 'map')
  const focusTargetRef = useRef(focusTarget)
  focusTargetRef.current = focusTarget
  const userPausedRef = useRef(false)
  const onSelectRef = useRef(onCoordinateSelect)
  const onHoverRef = useRef(onCoordinateHover)

  const syncCameraFrustum = useCallback((viewer: Viewer) => {
    if (viewer.isDestroyed()) return
    const width = viewer.canvas.clientWidth
    const height = viewer.canvas.clientHeight
    const frustum = viewer.camera.frustum
    if (!width || !height || !(frustum instanceof PerspectiveFrustum)) return
    const aspect = width / height
    const longerFactor = Math.max(aspect, 1 / aspect)
    // Keep 54 deg across the shorter viewport dimension so the globe never clips at poles or sides.
    frustum.fov = Math.min(
      CesiumMath.toRadians(92),
      2 * Math.atan(Math.tan(TARGET_SHORTER_AXIS_FOV_RAD / 2) * longerFactor),
    )
  }, [])

  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [errorReason, setErrorReason] = useState<string | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const [autoRotate, setAutoRotate] = useState(() => !reducedMotion())
  const [hoverCoord, setHoverCoord] = useState<MarsCoordinate | null>(null)
  const [cameraAltitudeKm, setCameraAltitudeKm] = useState<number>(Math.round(DEFAULT_CAMERA_HEIGHT_M / 1000))

  useEffect(() => {
    activeRef.current = active
  }, [active])

  useEffect(() => {
    userPausedRef.current = !autoRotate
  }, [autoRotate])

  useEffect(() => {
    onSelectRef.current = onCoordinateSelect
    onHoverRef.current = onCoordinateHover
  }, [onCoordinateSelect, onCoordinateHover])

  // Trigger Cesium resize, sync frustum, and restore orbital framing when returning to Overview after Mars Map
  useEffect(() => {
    const viewer = viewerRef.current
    if (!active) return
    if (viewer && !viewer.isDestroyed()) {
      if (mode === 'overview' && wasInMapRef.current) {
        wasInMapRef.current = false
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

  // Initialize single persistent CesiumJS Viewer with Mars ellipsoid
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
    let tileErrorCount = 0
    let disposed = false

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

      // Solar directional light offset ~30 deg from camera view so Mars stays luminous with a crisp terminator
      const directionalLight = new DirectionalLight({
        direction: Cartesian3.normalize(new Cartesian3(-0.6, -0.7, 0.38), new Cartesian3()),
        color: new Color(1.0, 0.96, 0.92, 1.0),
        intensity: 2.35,
      })
      activeViewer.scene.light = directionalLight

      const controller = activeViewer.scene.screenSpaceCameraController
      controller.minimumZoomDistance = MARS_ELLIPSOID.maximumRadius * 0.22
      controller.maximumZoomDistance = MARS_ELLIPSOID.maximumRadius * 5.2
      controller.enableTilt = true
      controller.enableLook = false

      const initialDef = MARS_BASEMAP_LAYERS.viking_vis
      const provider = new UrlTemplateImageryProvider({
        url: initialDef.url,
        tilingScheme: new GeographicTilingScheme({ ellipsoid: MARS_ELLIPSOID }),
        maximumLevel: initialDef.maxLevel,
        credit: initialDef.credit,
      })

      provider.errorEvent.addEventListener(() => {
        tileErrorCount += 1
        if (!disposed && !markedReady && tileErrorCount >= 3) {
          setErrorReason('Mars Trek imagery tiles could not be loaded.')
          setStatus('fallback')
        }
      })

      const layer = activeViewer.imageryLayers.addImageryProvider(provider)
      layer.brightness = 1.24
      layer.contrast = 1.06
      layer.gamma = 1.08
      imageryLayerRef.current = layer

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

      // Coordinate hover & click picking on Mars ellipsoid
      handler = new ScreenSpaceEventHandler(canvas)
      handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
        if (!activeRef.current || activeViewer.isDestroyed()) return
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
        const picked = activeViewer.camera.pickEllipsoid(click.position, MARS_ELLIPSOID, cameraScratch)
        if (picked) {
          const carto = Cartographic.fromCartesian(picked, MARS_ELLIPSOID)
          onSelectRef.current?.({
            latDeg: CesiumMath.toDegrees(carto.latitude),
            lonDeg: CesiumMath.toDegrees(carto.longitude),
          })
        }
      }, ScreenSpaceEventType.LEFT_CLICK)

      let lastAltUpdate = 0
      const removePreRender = activeViewer.scene.preRender.addEventListener(() => {
        const now = performance.now()
        const seconds = Math.min((now - frameTime) / 1000, 0.05)
        frameTime = now

        if (!activeRef.current) return

        // Rotate Mars smoothly when idle
        if (!interacting && !userPausedRef.current && !reducedMotion()) {
          activeViewer.camera.rotateRight(seconds * AUTO_ROTATE_RAD_PER_SEC)
        }

        // Keep lighting ~30 deg off camera line-of-sight so Mars stays luminous while rotating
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
          }
        }
      })

      return () => {
        disposed = true
        resizeObserver?.disconnect()
        removeTileProgress()
        removePreRender()
        canvas.removeEventListener('pointerdown', onPointerDown)
        canvas.removeEventListener('wheel', onWheel)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerUp)
        if (resumeTimer) window.clearTimeout(resumeTimer)
        if (fallbackTimer) window.clearTimeout(fallbackTimer)
        if (handler && !handler.isDestroyed()) handler.destroy()
        viewerRef.current = null
        imageryLayerRef.current = null
        if (!activeViewer.isDestroyed()) activeViewer.destroy()
      }
    } catch {
      setErrorReason('WebGL planetary rendering could not be initialized in this browser.')
      setStatus('fallback')
      return undefined
    }
  }, [retryToken])

  // Switch Mars Trek WMTS basemap layer cleanly without destroying Viewer
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    const layerDef = MARS_BASEMAP_LAYERS[basemapLayer]
    if (!layerDef) return

    const existing = imageryLayerRef.current
    const currentUrl = (existing?.imageryProvider as { url?: string } | undefined)?.url
    if (currentUrl === layerDef.url) return

    const nextProvider = new UrlTemplateImageryProvider({
      url: layerDef.url,
      tilingScheme: new GeographicTilingScheme({ ellipsoid: MARS_ELLIPSOID }),
      maximumLevel: layerDef.maxLevel,
      credit: layerDef.credit,
    })
    const nextLayer = viewer.imageryLayers.addImageryProvider(nextProvider)
    nextLayer.brightness = basemapLayer === 'mola_shade' ? 1.12 : 1.24
    nextLayer.contrast = basemapLayer === 'mola_shade' ? 1.04 : 1.06
    nextLayer.gamma = 1.06
    if (existing) {
      viewer.imageryLayers.remove(existing, true)
    }
    imageryLayerRef.current = nextLayer
  }, [basemapLayer])

  // Render STAC dataset footprints, selected marker, and route waypoints in Mars Map mode only
  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return

    for (const entity of overlayEntitiesRef.current) {
      viewer.entities.remove(entity)
    }
    overlayEntitiesRef.current = []

    if (mode !== 'map') return

    for (const fp of footprints) {
      const [minLon, minLat, maxLon, maxLat] = fp.bbox
      if (minLon >= maxLon || minLat >= maxLat) continue
      const isSelected = Boolean(fp.selected)
      const isHirise = fp.collection.includes('hirise')
      const baseColor = isSelected
        ? Color.fromCssColorString('#ff9c7a')
        : isHirise
          ? Color.fromCssColorString('#f27554')
          : Color.fromCssColorString('#74a9c8')
      const ringPositions = Cartesian3.fromDegreesArrayHeights(
        [
          minLon, minLat, 2500,
          maxLon, minLat, 2500,
          maxLon, maxLat, 2500,
          minLon, maxLat, 2500,
          minLon, minLat, 2500,
        ],
        MARS_ELLIPSOID,
      )
      const polyEntity = viewer.entities.add({
        name: fp.label,
        polygon: {
          hierarchy: new PolygonHierarchy(ringPositions.slice(0, 4)),
          material: baseColor.withAlpha(isSelected ? 0.34 : 0.2),
          perPositionHeight: true,
        },
        polyline: {
          positions: ringPositions,
          width: isSelected ? 2.5 : 1.75,
          material: baseColor,
        },
      })
      const centerPoint = viewer.entities.add({
        position: Cartesian3.fromDegrees((minLon + maxLon) / 2, (minLat + maxLat) / 2, 4000, MARS_ELLIPSOID),
        point: {
          pixelSize: isSelected ? 8 : 6,
          color: baseColor,
          outlineColor: Color.fromCssColorString('#0b0d13'),
          outlineWidth: 1.5,
        },
      })
      overlayEntitiesRef.current.push(polyEntity, centerPoint)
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

      // Subtle regional bounding ring around selected focus coordinate
      const d = 0.65
      const ringPositions = Cartesian3.fromDegreesArrayHeights(
        [
          selectedCoordinate.lonDeg - d,
          selectedCoordinate.latDeg - d,
          1200,
          selectedCoordinate.lonDeg + d,
          selectedCoordinate.latDeg - d,
          1200,
          selectedCoordinate.lonDeg + d,
          selectedCoordinate.latDeg + d,
          1200,
          selectedCoordinate.lonDeg - d,
          selectedCoordinate.latDeg + d,
          1200,
        ],
        MARS_ELLIPSOID,
      )
      const areaEntity = viewer.entities.add({
        polygon: {
          hierarchy: new PolygonHierarchy(ringPositions),
          material: Color.fromCssColorString('#f27554').withAlpha(0.12),
          outline: true,
          outlineColor: Color.fromCssColorString('#f27554').withAlpha(0.8),
        },
      })
      overlayEntitiesRef.current.push(areaEntity)
    }
  }, [mode, footprints, routeWaypoints, selectedCoordinate])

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

  const zoomBy = useCallback((factor: number) => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
    const currentHeight = viewer.camera.positionCartographic?.height ?? DEFAULT_CAMERA_HEIGHT_M
    const step = currentHeight * factor
    if (factor > 0) {
      viewer.camera.zoomIn(Math.min(step, currentHeight - MARS_ELLIPSOID.maximumRadius * 0.24))
    } else {
      viewer.camera.zoomOut(Math.abs(step))
    }
  }, [])

  const resetView = useCallback(() => {
    const viewer = viewerRef.current
    if (!viewer || viewer.isDestroyed()) return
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
    setStatus('loading')
    setRetryToken((n) => n + 1)
  }, [])

  const activeLayerMeta = MARS_BASEMAP_LAYERS[basemapLayer]

  return (
    <section
      className={`mars-globe mode-${mode} ${active ? 'is-active' : 'is-hidden'}`}
      aria-label="Interactive 3D Mars globe"
      aria-hidden={!active}
    >
      <div className="globe-heading">
        <span className="eyebrow">MARS · IAU 2000 ELLIPSOID</span>
        <span className={`globe-status ${status}`}>
          <i aria-hidden="true" />
          {status === 'ready'
            ? activeLayerMeta.label.toUpperCase()
            : status === 'fallback'
              ? 'IMAGERY UNAVAILABLE'
              : 'INITIALIZING PLANETARY VISUALIZATION'}
        </span>
      </div>

      <div className="globe-hud-bar">
        <div className="globe-hud-top-left" aria-live="polite">
          <span>
            {hoverCoord
              ? `CURSOR ${formatLat(hoverCoord.latDeg)} · ${formatLon(hoverCoord.lonDeg)}`
              : `ORBIT ${cameraAltitudeKm.toLocaleString()} KM`}
          </span>
        </div>

        <div className="globe-controls" role="toolbar" aria-label="Mars globe camera controls">
          {onBasemapLayerChange && (
            <div className="globe-layer-pills" role="group" aria-label="Basemap layer">
              {(Object.keys(MARS_BASEMAP_LAYERS) as MarsBasemapLayerId[]).map((id) => (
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

      <div ref={stageRef} className={`globe-stage ${status === 'fallback' ? 'fallback' : ''}`}>
        <div
          className={`cesium-host ${status === 'ready' ? 'is-ready' : ''}`}
          ref={hostRef}
          role="img"
          aria-label="Interactive 3D Mars globe rendered with CesiumJS using the Mars 2000 ellipsoid and NASA Mars Trek Viking VIS Global Color Mosaic. Drag to rotate, scroll to zoom, or click to inspect coordinates."
        />

        {status === 'loading' && (
          <div className="globe-loading-overlay" role="status" aria-live="polite">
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
          {activeLayerMeta.label} ({activeLayerMeta.resolutionLabel}) · NASA / JPL /{' '}
          {basemapLayer === 'mola_shade' ? 'GSFC' : 'USGS'} via{' '}
          <a href="https://trek.nasa.gov/tiles/apidoc/trekAPI.html?body=mars" target="_blank" rel="noreferrer">
            Mars Trek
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
