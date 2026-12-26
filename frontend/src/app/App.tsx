import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApiConnectivity } from '../shared/apiConnectivity'
import { buildFeatureStatuses, type FeatureState } from '../shared/contracts/featureStatus'
import { getMarsRegionById, type MarsRegionId, type ScienceTarget } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { SpaceCursorField } from '../shared/ui/SpaceCursorField'
import { SpaceStarfieldBackdrop } from '../shared/ui/SpaceStarfieldBackdrop'
import { MarsightEyeEmblem } from '../shared/ui/MarsightMark'
import { MARS_BASEMAP_LAYERS, type GlobeFocusTarget, type GlobeFootprint, type MarsBasemapLayerId, type MarsLayerDefinition } from '../features/marsBasemaps'
import type { ExplorationLevelId, ExplorationMode, RegionalStyleId } from '../features/marsExplorationLevels'
import type { ActiveCogOverlaySpec, ViewportExploreEvent } from '../features/MarsGlobe'
import { MARS_LANDMARKS } from '../features/marsLandmarks'
import { MarsIntelligencePanel } from '../features/MarsIntelligencePanel'
import { MarsIntelligenceWorkspace } from '../features/MarsIntelligenceWorkspace'
import { MissionPlanner, type RouteWaypoint } from '../features/MissionPlanner'
import { ResourceCatalogue } from '../features/ResourceCatalogue'
import { discoverDatasets, type DatasetItem, type DatasetsResponse } from '../features/resourceCatalogueApi'
import { computeWaypointKey } from '../features/missionBriefing'
import { createRequestSequence, isAbortError } from '../features/missionState'
import { buildTargetStacBbox, createEmptySlot } from '../features/scienceTargetIntelligence'
import { ScienceTargetInspector, type ScienceTargetCorrelationState } from '../features/ScienceTargetInspector'
import {
  buildCogPreviewUrl,
  fetchMarsEphemeris,
  fetchMarsSolCurve,
  identifyGeologyUnit,
  type ElevationProfile,
  type GeologyIdentifyResult,
  type MarsEphemerisResult,
  type MarsSolCurveResult,
  type RouteEvaluationResult,
  type SolCurveMode,
  type TerrainWindowAnalysis,
} from '../features/terrainApi'
import { TerrainExplorer, type CogAnalysisTarget } from '../features/TerrainExplorer'

type Theme = 'dark' | 'light'
type AppView = 'overview' | 'map' | 'terrain' | 'planner' | 'intelligence' | 'resources'

const themeNames: Theme[] = ['dark', 'light']
const MarsGlobe = lazy(() => import('../features/MarsGlobe').then((module) => ({ default: module.MarsGlobe })))

const stateLabel: Record<FeatureState, string> = {
  IMPLEMENTED: 'Implemented',
  EXPERIMENTAL: 'Experimental',
  MOCK: 'Mock',
  PLANNED: 'Planned',
}

const VIEW_TITLES: Record<AppView, string> = {
  overview: 'OVERVIEW',
  map: 'MARS INTELLIGENCE MAP',
  terrain: 'TERRAIN & GEOLOGY',
  planner: 'MISSION PLANNER',
  intelligence: 'MARSIGHT INTELLIGENCE',
  resources: 'DATA CATALOGUE',
}

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'An unexpected interface error occurred.' }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="content-wrap" role="alert">
          <div className="live-processing">
            <strong>Module recovery</strong>
            <p>{this.state.message}</p>
            <button
              type="button"
              className="secondary-action"
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              Reload section
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function getSavedTheme(): Theme {
  try {
    const saved = localStorage.getItem('marsight-theme')
    return saved === 'light' || saved === 'dark' ? saved : 'dark'
  } catch {
    return 'dark'
  }
}

function ThemeControl({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  return (
    <div className="theme-control" role="group" aria-label="Color theme">
      {themeNames.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={theme === option}
          title={`${option[0].toUpperCase()}${option.slice(1)} theme`}
        >
          {option === 'light' ? '☼' : '☾'}
          <span>{option}</span>
        </button>
      ))}
    </div>
  )
}

function Icon({ name }: { name: 'globe' | 'route' | 'orbit' }) {
  if (name === 'globe') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
      </svg>
    )
  }
  if (name === 'route') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="6" cy="18" r="2" />
        <circle cx="18" cy="6" r="2" />
        <path d="M8 18h3a3 3 0 0 0 3-3V9a3 3 0 0 1 3-3" />
      </svg>
    )
  }
  return <MarsightEyeEmblem size={20} />
}

export function App() {
  const [theme, setTheme] = useState<Theme>(getSavedTheme)
  const [view, setView] = useState<AppView>('overview')
  const overviewContentRef = useRef<HTMLDivElement | null>(null)
  const connectivity = useApiConnectivity()

  const [activeRegionId, setActiveRegionId] = useState<MarsRegionId>('jezero')
  const [selectedScienceTarget, setSelectedScienceTarget] = useState<ScienceTarget | null>(null)
  const [targetInspectorOpen, setTargetInspectorOpen] = useState(false)
  const [targetCorrelation, setTargetCorrelation] = useState<ScienceTargetCorrelationState>(() => ({
    stac: createEmptySlot<DatasetsResponse>(),
    geology: createEmptySlot<GeologyIdentifyResult>(),
    ephemeris: createEmptySlot<MarsEphemerisResult>(),
    solCurve: createEmptySlot<MarsSolCurveResult>(),
  }))
  const [targetSolCurveMode, setTargetSolCurveMode] = useState<SolCurveMode>('local_sol')
  const targetAbortRef = useRef<AbortController | null>(null)
  const targetSeqRef = useRef(createRequestSequence())
  const targetSolCurveAbortRef = useRef<AbortController | null>(null)
  const targetSolCurveSeqRef = useRef(createRequestSequence())
  const inspectorWrapRef = useRef<HTMLDivElement | null>(null)
  const [basemapLayer, setBasemapLayer] = useState<MarsBasemapLayerId>('viking_vis')
  const [explorationMode, setExplorationMode] = useState<ExplorationMode>('auto')
  const [regionalStyle, setRegionalStyle] = useState<RegionalStyleId>('optical')
  const [showGeologyOverlay, setShowGeologyOverlay] = useState(false)
  const [geologyAlpha, setGeologyAlpha] = useState(0.42)
  const [cogOverlayAlpha, setCogOverlayAlpha] = useState(0.85)
  const [explorationLevel, setExplorationLevel] = useState<ExplorationLevelId>('L1')
  const [cameraAltitudeKm, setCameraAltitudeKm] = useState<number>(4483)
  const [activePrimaryLayer, setActivePrimaryLayer] = useState<MarsLayerDefinition>(MARS_BASEMAP_LAYERS.viking_vis)
  const [selectedCoord, setSelectedCoord] = useState<MarsCoordinate | null>(null)
  const [focusTarget, setFocusTarget] = useState<GlobeFocusTarget | null>(null)
  const [globeFootprints, setGlobeFootprints] = useState<GlobeFootprint[]>([])
  const [selectedFootprintId, setSelectedFootprintId] = useState<string | null>(null)
  const [viewportEvent, setViewportEvent] = useState<ViewportExploreEvent | null>(null)
  const [activeCogOverlay, setActiveCogOverlay] = useState<ActiveCogOverlaySpec | null>(null)
  const [routeWaypoints, setRouteWaypoints] = useState<RouteWaypoint[]>([])
  const [catalogueBbox, setCatalogueBbox] = useState<string | null>(null)
  const [selectedCogTarget, setSelectedCogTarget] = useState<CogAnalysisTarget | null>(() => {
    const dtm = getMarsRegionById('jezero').primaryDtm
    return {
      itemId: dtm.itemId,
      collection: dtm.collection,
      label: dtm.label,
      centerCoord: dtm.centerCoord,
    }
  })
  const [latestTerrainWindow, setLatestTerrainWindow] = useState<TerrainWindowAnalysis | null>(null)
  const [latestProfile, setLatestProfile] = useState<ElevationProfile | null>(null)

  // Shared P3-P0 mission evidence slots (preserve P2 results across views with strict scoping)
  const [routeEvaluation, setRouteEvaluation] = useState<RouteEvaluationResult | null>(null)
  const [routeEvaluationError, setRouteEvaluationError] = useState<string | null>(null)
  const [routeEvalMeta, setRouteEvalMeta] = useState<{ regionId: MarsRegionId; waypointKey: string } | null>(null)
  const [geologyResult, setGeologyResult] = useState<GeologyIdentifyResult | null>(null)
  const [geologyError, setGeologyError] = useState<string | null>(null)
  const [geologyMeta, setGeologyMeta] = useState<{ regionId: MarsRegionId; latDeg: number; lonDeg: number } | null>(null)
  const [ephemResult, setEphemResult] = useState<MarsEphemerisResult | null>(null)
  const [ephemError, setEphemError] = useState<string | null>(null)
  const [ephemRegionId, setEphemRegionId] = useState<MarsRegionId | null>(null)
  const [solCurve, setSolCurve] = useState<MarsSolCurveResult | null>(null)
  const [solCurveError, setSolCurveError] = useState<string | null>(null)
  const [solCurveRegionId, setSolCurveRegionId] = useState<MarsRegionId | null>(null)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.colorScheme = theme
    const themeColorMeta = document.querySelector('meta[name="theme-color"]')
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', theme === 'light' ? '#f1ede5' : '#070a10')
    }
    try {
      localStorage.setItem('marsight-theme', theme)
    } catch {
      /* Theme still applies for the active session. */
    }
  }, [theme])

  // Reset scroll to top cleanly when switching top-level views
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [view])

  // Subtle one-shot scroll reveal for lower Overview sections (skipped under reduced motion)
  useEffect(() => {
    if (view !== 'overview') return
    const root = overviewContentRef.current
    if (!root) return
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (targets.length === 0) return

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced || typeof IntersectionObserver === 'undefined') {
      for (const el of targets) el.classList.add('is-revealed')
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed')
            observer.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -32px 0px' },
    )
    for (const el of targets) {
      el.classList.add('reveal-ready')
      observer.observe(el)
    }
    return () => observer.disconnect()
  }, [view])

  const featureStatuses = useMemo(() => buildFeatureStatuses(connectivity), [connectivity])

  const activeRegion = useMemo(() => getMarsRegionById(activeRegionId), [activeRegionId])

  const clearTargetCorrelation = useCallback(() => {
    targetAbortRef.current?.abort()
    targetAbortRef.current = null
    targetSeqRef.current.next()
    targetSolCurveAbortRef.current?.abort()
    targetSolCurveAbortRef.current = null
    targetSolCurveSeqRef.current.next()
    setTargetCorrelation({
      stac: createEmptySlot<DatasetsResponse>(),
      geology: createEmptySlot<GeologyIdentifyResult>(),
      ephemeris: createEmptySlot<MarsEphemerisResult>(),
      solCurve: createEmptySlot<MarsSolCurveResult>(),
    })
  }, [])

  const correlateTargetEvidence = useCallback((target: ScienceTarget, regionId: MarsRegionId) => {
    targetAbortRef.current?.abort()
    const controller = new AbortController()
    targetAbortRef.current = controller
    const seq = targetSeqRef.current.next()
    const isFresh = () => targetSeqRef.current.isLatest(seq) && !controller.signal.aborted

    targetSolCurveAbortRef.current?.abort()
    targetSolCurveAbortRef.current = null
    targetSolCurveSeqRef.current.next()
    setTargetCorrelation({
      stac: { status: 'loading', data: null, error: null, targetId: target.id, regionId, requestSeq: seq, fetchedAt: null },
      geology: { status: 'loading', data: null, error: null, targetId: target.id, regionId, requestSeq: seq, fetchedAt: null },
      ephemeris: { status: 'loading', data: null, error: null, targetId: target.id, regionId, requestSeq: seq, fetchedAt: null },
      solCurve: createEmptySlot<MarsSolCurveResult>(),
    })

    const { bbox, wrapAntimeridian } = buildTargetStacBbox(target, 0.08)

    void discoverDatasets(bbox, 'all_with_obs', 12, controller.signal, 1, wrapAntimeridian)
      .then((res) => {
        if (!isFresh()) return
        const hasUnavailable = res.collections.some((c) => c.status === 'unavailable')
        const hasTruncated = res.collections.some((c) => c.status === 'ok' && c.matched != null && c.matched > c.returned)
        const nextStatus = hasUnavailable || hasTruncated ? 'partial' : 'success'
        setTargetCorrelation((prev) => ({
          ...prev,
          stac: {
            status: nextStatus,
            data: res,
            error: null,
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: new Date().toISOString(),
          },
        }))
      })
      .catch((err) => {
        if (isAbortError(err) || !isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          stac: {
            status: 'error',
            data: null,
            error: err instanceof Error ? err.message : 'STAC discovery failed.',
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: null,
          },
        }))
      })

    void identifyGeologyUnit(target.lonDeg, target.latDeg, controller.signal)
      .then((res) => {
        if (!isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          geology: {
            status: res.found ? 'success' : 'unavailable',
            data: res,
            error: null,
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: res.retrieved_at,
          },
        }))
      })
      .catch((err) => {
        if (isAbortError(err) || !isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          geology: {
            status: 'error',
            data: null,
            error: err instanceof Error ? err.message : 'USGS SIM 3292 identify request failed.',
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: null,
          },
        }))
      })

    void fetchMarsEphemeris({ lonDeg: target.lonDeg, latDeg: target.latDeg }, controller.signal)
      .then((res) => {
        if (!isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          ephemeris: {
            status: 'success',
            data: res,
            error: null,
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: res.timestamp_utc,
          },
        }))
      })
      .catch((err) => {
        if (isAbortError(err) || !isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          ephemeris: {
            status: 'error',
            data: null,
            error: err instanceof Error ? err.message : 'Mars24 ephemeris request failed.',
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: null,
          },
        }))
      })
  }, [])

  const handleComputeTargetSolCurve = useCallback((target: ScienceTarget, mode: SolCurveMode) => {
    targetSolCurveAbortRef.current?.abort()
    const controller = new AbortController()
    targetSolCurveAbortRef.current = controller
    const seq = targetSolCurveSeqRef.current.next()
    const isFresh = () => targetSolCurveSeqRef.current.isLatest(seq) && !controller.signal.aborted
    const regionId = target.regionId

    setTargetCorrelation((prev) => ({
      ...prev,
      solCurve: {
        status: 'loading',
        data: null,
        error: null,
        targetId: target.id,
        regionId,
        requestSeq: seq,
        fetchedAt: null,
      },
    }))

    void fetchMarsSolCurve({ lonDeg: target.lonDeg, latDeg: target.latDeg, samples: 49, mode }, controller.signal)
      .then((res) => {
        if (!isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          solCurve: {
            status: 'success',
            data: res,
            error: null,
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: res.reference_timestamp_utc,
          },
        }))
      })
      .catch((err) => {
        if (isAbortError(err) || !isFresh()) return
        setTargetCorrelation((prev) => ({
          ...prev,
          solCurve: {
            status: 'error',
            data: null,
            error: err instanceof Error ? err.message : 'Mars24 sol-curve request failed.',
            targetId: target.id,
            regionId,
            requestSeq: seq,
            fetchedAt: null,
          },
        }))
      })
  }, [])

  useEffect(() => () => {
    targetAbortRef.current?.abort()
    targetSolCurveAbortRef.current?.abort()
  }, [])

  const handleInspectScienceTarget = useCallback(
    (target: ScienceTarget, opts?: { fly?: boolean }) => {
      setSelectedScienceTarget(target)
      setTargetInspectorOpen(true)
      setSelectedCoord({ latDeg: target.latDeg, lonDeg: target.lonDeg })
      if (opts?.fly) {
        setFocusTarget({
          latDeg: target.latDeg,
          lonDeg: target.lonDeg,
          heightMeters: 45_000,
          label: target.name,
          seq: Date.now(),
        })
      }
      correlateTargetEvidence(target, target.regionId)
      if (typeof window !== 'undefined') {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        window.setTimeout(() => {
          inspectorWrapRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' })
        }, 40)
      }
    },
    [correlateTargetEvidence],
  )

  const handleClearScienceTarget = useCallback(() => {
    setSelectedScienceTarget(null)
    setTargetInspectorOpen(false)
    clearTargetCorrelation()
  }, [clearTargetCorrelation])

  const handleSelectRegion = useCallback((regionId: MarsRegionId) => {
    const region = getMarsRegionById(regionId)
    setActiveRegionId(regionId)
    setSelectedScienceTarget(null)
    setTargetInspectorOpen(false)
    clearTargetCorrelation()
    setRouteWaypoints([])
    setLatestTerrainWindow(null)
    setLatestProfile(null)
    setRouteEvaluation(null)
    setRouteEvaluationError(null)
    setRouteEvalMeta(null)
    setGeologyResult(null)
    setGeologyError(null)
    setGeologyMeta(null)
    setEphemResult(null)
    setEphemError(null)
    setEphemRegionId(null)
    setSolCurve(null)
    setSolCurveError(null)
    setSolCurveRegionId(null)
    setSelectedCoord(region.center)
    setFocusTarget({
      latDeg: region.center.latDeg,
      lonDeg: region.center.lonDeg,
      heightMeters: region.defaultHeightMeters,
      label: region.shortName,
      seq: Date.now(),
    })
    setSelectedCogTarget({
      itemId: region.primaryDtm.itemId,
      collection: region.primaryDtm.collection,
      label: region.primaryDtm.label,
      centerCoord: region.primaryDtm.centerCoord,
    })
  }, [clearTargetCorrelation])

  const handleChangeRouteWaypoints = useCallback((next: RouteWaypoint[]) => {
    setRouteWaypoints(next)
    const nextKey = computeWaypointKey(next)
    setRouteEvalMeta((prevMeta) => {
      if (prevMeta && prevMeta.waypointKey !== nextKey) {
        setRouteEvaluation(null)
        setRouteEvaluationError(null)
        return null
      }
      return prevMeta
    })
  }, [])

  const handleGeologyResultChange = useCallback(
    (res: GeologyIdentifyResult | null) => {
      setGeologyResult(res)
      if (res) {
        setGeologyMeta({ regionId: activeRegionId, latDeg: res.lat_deg, lonDeg: res.lon_deg })
      } else {
        setGeologyMeta(null)
      }
    },
    [activeRegionId],
  )

  const handleRouteEvaluationChange = useCallback(
    (res: RouteEvaluationResult | null) => {
      setRouteEvaluation(res)
      if (res) {
        setRouteEvalMeta({
          regionId: activeRegionId,
          waypointKey: computeWaypointKey(routeWaypoints),
        })
      } else {
        setRouteEvalMeta(null)
      }
    },
    [activeRegionId, routeWaypoints],
  )

  const handleEphemResultChange = useCallback(
    (res: MarsEphemerisResult | null) => {
      setEphemResult(res)
      setEphemRegionId(res ? activeRegionId : null)
    },
    [activeRegionId],
  )

  const handleSolCurveChange = useCallback(
    (res: MarsSolCurveResult | null) => {
      setSolCurve(res)
      setSolCurveRegionId(res ? activeRegionId : null)
    },
    [activeRegionId],
  )

  const handleGlobeCoordSelect = useCallback((coord: MarsCoordinate) => {
    setSelectedCoord(coord)
    setGeologyResult(null)
    setGeologyError(null)
    setGeologyMeta(null)
  }, [])

  const handleAddWaypointFromMap = useCallback((coord: MarsCoordinate, customLabel?: string, targetId?: string) => {
    setRouteWaypoints((prev) => [
      ...prev,
      {
        id: `map-wp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        label: customLabel?.trim() || `Map WP-${String(prev.length + 1).padStart(2, '0')}`,
        latDeg: coord.latDeg,
        lonDeg: coord.lonDeg,
        ...(targetId ? { targetId } : {}),
      },
    ])
    setRouteEvaluation(null)
    setRouteEvaluationError(null)
    setRouteEvalMeta(null)
  }, [])

  const handleViewRouteOnGlobe = useCallback(
    (coverage: DatasetsResponse | null) => {
      if (coverage) {
        const fps: GlobeFootprint[] = coverage.items
          .filter((item): item is DatasetItem & { bbox: [number, number, number, number] } =>
            Array.isArray(item.bbox) && item.bbox.length === 4,
          )
          .map((item) => ({
            id: `${item.collection}:${item.item_id}`,
            label: item.item_id,
            collection: item.collection,
            bbox: [item.bbox[0], item.bbox[1], item.bbox[2], item.bbox[3]],
          }))
        setGlobeFootprints(fps)
      }
      if (routeWaypoints.length > 0) {
        setFocusTarget({
          latDeg: routeWaypoints[0].latDeg,
          lonDeg: routeWaypoints[0].lonDeg,
          heightMeters: 1_550_000,
          seq: Date.now(),
        })
      }
      setView('map')
    },
    [routeWaypoints],
  )

  const handleShowDatasetOnGlobe = useCallback((item: DatasetItem) => {
    if (!item.bbox || item.bbox.length !== 4) return
    const [minLon, minLat, maxLon, maxLat] = item.bbox
    const key = `${item.collection}:${item.item_id}`
    setSelectedFootprintId(key)
    setGlobeFootprints([
      {
        id: key,
        label: item.item_id,
        collection: item.collection,
        bbox: [minLon, minLat, maxLon, maxLat],
        footprint: item.footprint,
        isDtm: item.has_dtm_asset !== false && item.product_kind !== 'optical_observation',
        stacItemUrl: item.stac_item_url,
        selected: true,
      },
    ])
    setFocusTarget({
      latDeg: (minLat + maxLat) / 2,
      lonDeg: (minLon + maxLon) / 2,
      heightMeters: 1_500_000,
      label: item.item_id,
      seq: Date.now(),
    })
    setView('map')
  }, [])

  const handleAnalyzeCogInTerrain = useCallback(
    (target: { itemId: string; collection: string; bbox?: number[] | null }) => {
      const bbox = target.bbox
      const centerCoord =
        bbox && bbox.length === 4 && bbox.every(Number.isFinite)
          ? { lonDeg: (bbox[0] + bbox[2]) / 2, latDeg: (bbox[1] + bbox[3]) / 2 }
          : undefined
      setSelectedCogTarget({
        itemId: target.itemId,
        collection: target.collection,
        label: `${target.itemId} (${target.collection})`,
        centerCoord,
      })
      setView('terrain')
    },
    [],
  )

  const handleToggleCogOverlay = useCallback(
    (item: DatasetItem, mode: 'hillshade' | 'elevation_relief') => {
      if (!item.bbox || item.bbox.length !== 4) return
      setActiveCogOverlay((curr) => {
        if (curr && curr.itemId === item.item_id && curr.collection === item.collection && curr.mode === mode) {
          return null
        }
        return {
          itemId: item.item_id,
          collection: item.collection,
          previewUrl: buildCogPreviewUrl({ itemId: item.item_id, collection: item.collection, mode, maxDim: 384 }),
          bounds: [item.bbox![0], item.bbox![1], item.bbox![2], item.bbox![3]],
          mode,
        }
      })
    },
    [],
  )

  const openFeature = useCallback((id: string) => {
    if (id === 'planetary-map') setView('map')
    else if (id === 'dataset-discovery') setView('resources')
    else if (id === 'terrain-analysis') setView('terrain')
    else if (id === 'mission-assistant') setView('intelligence')
    else if (id === 'route-planning') setView('planner')
  }, [])

  const globeActive = view === 'overview' || view === 'map'
  const apiOnline = connectivity.phase === 'online' || connectivity.phase === 'degraded'
  const health = connectivity.health
  const discoveredItemIds = useMemo(() => globeFootprints.map((fp) => fp.label).slice(0, 20), [globeFootprints])

  const navItems: Array<{ id: AppView; label: string; icon: ReactNode; badge?: string }> = [
    { id: 'overview', label: 'Overview', icon: '⌂' },
    { id: 'map', label: 'Mars map', icon: '◉', badge: '3D' },
    { id: 'terrain', label: 'Terrain explorer', icon: '◎' },
    { id: 'planner', label: 'Mission planner', icon: '⌁' },
    { id: 'intelligence', label: 'MARSIGHT Intelligence', icon: <MarsightEyeEmblem size={20} /> },
    { id: 'resources', label: 'Data catalogue', icon: '▤' },
  ]

  const readySubsystemCount =
    1 + // Mars globe
    (health?.datasets?.stac_configured ? 1 : 0) +
    (apiOnline ? 1 : 0) + // Live COG / registry endpoint online
    (health?.ai?.enabled ? 1 : 0)

  const pillText =
    connectivity.phase === 'online'
      ? `API online (${connectivity.latencyMs ?? 0} ms) · STAC ready`
      : connectivity.phase === 'starting'
        ? 'Waking API service…'
        : connectivity.phase === 'checking'
          ? 'Checking API…'
          : connectivity.phase === 'degraded'
            ? 'API degraded · Partial readiness'
            : 'API offline · Basemap only'

  return (
    <div className="app-shell">
      <SpaceStarfieldBackdrop theme={theme} active={globeActive} />
      <SpaceCursorField />

      <aside className="sidebar">
        <a
          className="brand"
          href="#overview"
          aria-label="MARSIGHT home"
          onClick={(e) => {
            e.preventDefault()
            setView('overview')
          }}
        >
          <span className="brand-mark brand-mark-emblem" aria-hidden="true">
            <MarsightEyeEmblem size={40} />
          </span>
          <span>
            <strong>MARSIGHT</strong>
            <small>PLANETARY INTELLIGENCE</small>
          </span>
        </a>

        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation" className="main-nav">
          {navItems.map((item) => {
            const selected = view === item.id
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${selected ? 'active' : ''}`}
                aria-current={selected ? 'page' : undefined}
                aria-label={item.label}
                title={item.label}
                onClick={() => setView(item.id)}
              >
                <span className="nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                {item.label}
                {item.badge && <span className="nav-badge">{item.badge}</span>}
              </button>
            )
          })}
        </nav>

        <div className="sidebar-spacer" />
        <div className="mission-card">
          <span className="eyebrow">SYSTEM READINESS</span>
          <strong>
            {apiOnline
              ? health?.raster?.status === 'ready'
                ? 'Host raster & STAC pipeline online'
                : 'API, STAC & Remote COG online'
              : connectivity.phase === 'starting' || connectivity.phase === 'checking'
                ? 'Connecting to backend API…'
                : 'Basemap active · API offline'}
          </strong>
          <span className="mission-track">
            <i style={{ width: `${(readySubsystemCount / 4) * 100}%` }} />
          </span>
          <small>
            Subsystems active · {String(readySubsystemCount).padStart(2, '0')} / 04
          </small>
        </div>

        <div className="sidebar-foot">
          <span className={`status-dot ${apiOnline ? '' : 'offline'}`} />
          {apiOnline ? 'API connected' : connectivity.phase === 'starting' ? 'Waking API' : 'API offline'}
          <span className="version">{health?.version ? `v${health.version}` : 'API'}</span>
        </div>
      </aside>

      <main id="overview" className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            <span className="mobile-brand-emblem" aria-hidden="true">
              <MarsightEyeEmblem size={24} />
            </span>
            <span className="breadcrumb-trail">
              <span className="breadcrumb-brand">
                MARSIGHT <span className="breadcrumb-sep">/</span>
              </span>
              <b className="breadcrumb-view">{VIEW_TITLES[view]}</b>
            </span>
          </div>
          <div className="top-actions">
            <span className={`connection-pill ${apiOnline ? 'connected' : 'offline'}`} title={connectivity.targetApiBase}>
              <i />
              <span>{pillText}</span>
              {connectivity.phase === 'offline' && (
                <button type="button" className="inline-retry-link" onClick={connectivity.retry}>
                  Reconnect
                </button>
              )}
            </span>
            <ThemeControl theme={theme} onChange={setTheme} />
          </div>
        </header>

        {/* Persistent Mars Globe Stage: never unmounted across views */}
        <div
          className={`globe-stage-shell ${
            view === 'overview' ? 'in-overview' : view === 'map' ? 'in-map' : 'in-hidden'
          }`}
        >
          <div className={`hero-stage ${view === 'map' ? 'is-map' : 'is-overview'}`}>
            {view === 'overview' && (
              <div className="welcome-message">
                <div className="eyebrow warm">
                  <span className="eyebrow-line" />
                  INTEGRATED MARS EXPLORATION SYSTEM
                </div>
                <h1>
                  Beyond the horizon<span className="title-period">.</span>
                </h1>
                <p className="welcome-copy">
                  An integrated planetary intelligence environment for exploring Mars, understanding its surface and
                  planning the next generation of human exploration.
                </p>
                <div className="hero-actions">
                  <button type="button" className="primary-action" onClick={() => setView('map')}>
                    Begin Mars Exploration
                  </button>
                  <button type="button" className="secondary-action" onClick={() => setView('terrain')}>
                    Open Terrain &amp; Geology
                  </button>
                </div>
                <div className="hero-telemetry-strip">
                  <div>
                    <span>BACKEND &amp; STAC</span>
                    <strong>{apiOnline ? 'Connected · USGS Ready' : connectivity.phase === 'starting' ? 'Waking API…' : 'Offline'}</strong>
                  </div>
                  <div>
                    <span>GLOBAL LAYERS</span>
                    <strong>Viking VIS + MOLA Relief</strong>
                  </div>
                  <div>
                    <span>MARS 2000 ELLIPSOID</span>
                    <strong>3,396.19 × 3,376.20 km</strong>
                  </div>
                </div>
              </div>
            )}

            <Suspense
              fallback={
                <section className={`mars-globe mode-${view === 'map' ? 'map' : 'overview'}`} aria-label="Loading planetary globe">
                  <div className="globe-stage">
                    <div className="globe-loading-overlay" role="status">
                      <MarsightEyeEmblem size={48} className="globe-loading-emblem" />
                      <div className="globe-spinner" aria-hidden="true" />
                      <strong>INITIALIZING PLANETARY VISUALIZATION</strong>
                    </div>
                  </div>
                </section>
              }
            >
              <MarsGlobe
                mode={view === 'map' ? 'map' : 'overview'}
                active={globeActive}
                theme={theme}
                basemapLayer={basemapLayer}
                onBasemapLayerChange={setBasemapLayer}
                explorationMode={explorationMode}
                regionalStyle={regionalStyle}
                showGeologyOverlay={showGeologyOverlay}
                geologyAvailable={apiOnline}
                geologyAlpha={geologyAlpha}
                activeCogOverlay={activeCogOverlay}
                cogOverlayAlpha={cogOverlayAlpha}
                landmarks={MARS_LANDMARKS}
                scienceTargets={activeRegion.scienceTargets}
                selectedScienceTargetId={selectedScienceTarget?.id ?? null}
                footprints={globeFootprints}
                activeRegionId={activeRegionId}
                routeWaypoints={routeWaypoints}
                routeEvaluation={routeEvaluation}
                routeEvaluationError={routeEvaluationError}
                routeEvaluationRegionId={routeEvalMeta?.regionId ?? null}
                routeEvaluationWaypointKey={routeEvalMeta?.waypointKey ?? null}
                focusTarget={focusTarget}
                selectedCoordinate={selectedCoord}
                onCoordinateSelect={handleGlobeCoordSelect}
                onFootprintSelect={(fp) => setSelectedFootprintId(fp.id)}
                onLandmarkSelect={(lm) => {
                  setSelectedCoord({ latDeg: lm.latDeg, lonDeg: lm.lonDeg })
                  setFocusTarget({ latDeg: lm.latDeg, lonDeg: lm.lonDeg, heightMeters: lm.heightMeters, label: lm.name, seq: Date.now() })
                }}
                onScienceTargetSelect={(target) => {
                  handleInspectScienceTarget(target, { fly: true })
                }}
                onViewportExplore={setViewportEvent}
                onLayerStateChange={({ level, altitudeKm, primaryLayer }) => {
                  setExplorationLevel(level)
                  setCameraAltitudeKm(altitudeKm)
                  setActivePrimaryLayer(primaryLayer)
                }}
                onModeChange={(nextMode) => setView(nextMode)}
              />
            </Suspense>

            {view === 'map' && (
              <MarsIntelligencePanel
                activeRegionId={activeRegionId}
                onSelectRegion={handleSelectRegion}
                selectedCoord={selectedCoord}
                basemapLayer={basemapLayer}
                onBasemapLayerChange={setBasemapLayer}
                explorationMode={explorationMode}
                onExplorationModeChange={setExplorationMode}
                regionalStyle={regionalStyle}
                onRegionalStyleChange={setRegionalStyle}
                showGeologyOverlay={showGeologyOverlay}
                onShowGeologyOverlayChange={setShowGeologyOverlay}
                geologyAvailable={apiOnline}
                geologyAlpha={geologyAlpha}
                onGeologyAlphaChange={setGeologyAlpha}
                explorationLevel={explorationLevel}
                cameraAltitudeKm={cameraAltitudeKm}
                activePrimaryLayer={activePrimaryLayer}
                viewportEvent={viewportEvent}
                selectedFootprintId={selectedFootprintId}
                activeCogOverlay={activeCogOverlay}
                cogOverlayAlpha={cogOverlayAlpha}
                onCogOverlayAlphaChange={setCogOverlayAlpha}
                onToggleCogOverlay={handleToggleCogOverlay}
                selectedScienceTarget={selectedScienceTarget}
                onSelectScienceTarget={setSelectedScienceTarget}
                onInspectScienceTarget={(target) => handleInspectScienceTarget(target, { fly: true })}
                onClearScienceTarget={handleClearScienceTarget}
                routeWaypoints={routeWaypoints}
                connectivity={connectivity}
                onSelectPreset={(target) => {
                  setSelectedCoord({ latDeg: target.latDeg, lonDeg: target.lonDeg })
                  setGeologyResult(null)
                  setGeologyError(null)
                  setGeologyMeta(null)
                  setFocusTarget(target)
                }}
                geologyResult={geologyResult}
                geologyError={geologyError}
                onGeologyResultChange={handleGeologyResultChange}
                onGeologyErrorChange={setGeologyError}
                onAddWaypointFromMap={handleAddWaypointFromMap}
                onFootprintsDiscovered={setGlobeFootprints}
                onSelectFootprintItem={setSelectedFootprintId}
                onInspectInCatalogue={(bbox) => {
                  setCatalogueBbox(bbox)
                  setView('resources')
                }}
                onAnalyzeCogInTerrain={handleAnalyzeCogInTerrain}
              />
            )}
          </div>
        </div>

        {(view === 'map' || view === 'planner') && targetInspectorOpen && selectedScienceTarget && (
          <div className="content-wrap" ref={inspectorWrapRef}>
            <ScienceTargetInspector
              target={selectedScienceTarget}
              region={activeRegion}
              waypoints={routeWaypoints}
              selectedCoord={selectedCoord}
              correlation={targetCorrelation}
              solCurveMode={targetSolCurveMode}
              onSolCurveModeChange={setTargetSolCurveMode}
              onComputeSolCurve={handleComputeTargetSolCurve}
              onClose={() => setTargetInspectorOpen(false)}
              onRefreshLiveEvidence={(target) => correlateTargetEvidence(target, target.regionId)}
              onFlyToTarget={(target) => {
                setSelectedCoord({ latDeg: target.latDeg, lonDeg: target.lonDeg })
                setFocusTarget({
                  latDeg: target.latDeg,
                  lonDeg: target.lonDeg,
                  heightMeters: 45_000,
                  label: target.name,
                  seq: Date.now(),
                })
                if (view !== 'map') setView('map')
              }}
              onAddWaypoint={(target) =>
                handleAddWaypointFromMap({ latDeg: target.latDeg, lonDeg: target.lonDeg }, target.name, target.id)
              }
              onAnalyzeDtmInTerrain={(item) => {
                setTargetInspectorOpen(false)
                handleAnalyzeCogInTerrain(item)
              }}
            />
          </div>
        )}

        <ErrorBoundary>
          {view === 'overview' && (
            <div className="content-wrap" ref={overviewContentRef}>
              <section className="mission-banner" data-reveal>
                <div className="banner-symbol">
                  <MarsightEyeEmblem size={28} />
                </div>
                <div className="banner-copy">
                  <div>
                    <span className="live-tag">
                      <i /> PLANETARY EXPLORATION WORKFLOW
                    </span>
                    <span className="banner-divider">/</span>
                    <span className="banner-meta">NASA MARS TREK · USGS STAC · HIRISE &amp; CTX COG</span>
                  </div>
                  <h2>Connected surface intelligence from orbit to traverse.</h2>
                  <p>
                    {apiOnline
                      ? `Connected to ${health?.service} v${health?.version}. Query USGS STAC footprints on the 3D Mars globe, inspect real HiRISE/CTX COG terrain windows and elevation profiles, and compile Mars 2000 ellipsoid mission briefings.`
                      : 'The 3D Mars globe streams NASA Mars Trek tiles directly. Reconnect the backend API in the top bar for live USGS STAC discovery and remote COG terrain processing.'}
                  </p>
                </div>
                <div className="banner-progress">
                  <span>ACTIVE MODULES</span>
                  <strong>
                    {String(readySubsystemCount).padStart(2, '0')} <small>/ 04</small>
                  </strong>
                  <div>
                    <i style={{ width: `${(readySubsystemCount / 4) * 100}%` }} />
                  </div>
                </div>
              </section>

              {/* Integrated 4-step exploration pipeline */}
              <section className="workflow-pipeline" aria-label="Planetary exploration workflow" data-reveal>
                <button type="button" className="pipeline-step" onClick={() => setView('map')}>
                  <span>01 · LOCATE</span>
                  <strong>Select region &amp; basemap</strong>
                  <small>Switch Viking VIS / MOLA Relief and discover STAC footprints</small>
                </button>
                <button type="button" className="pipeline-step" onClick={() => setView('resources')}>
                  <span>02 · VERIFY</span>
                  <strong>Inspect dataset provenance</strong>
                  <small>Check GeoTIFF headers, CRS, resolution &amp; coverage gaps</small>
                </button>
                <button type="button" className="pipeline-step" onClick={() => setView('terrain')}>
                  <span>03 · ANALYZE</span>
                  <strong>Sample terrain &amp; geology</strong>
                  <small>Compute Horn 3×3 slope, hillshade, morphology &amp; transects</small>
                </button>
                <button type="button" className="pipeline-step" onClick={() => setView('planner')}>
                  <span>04 · PLAN</span>
                  <strong>Route &amp; mission briefing</strong>
                  <small>Vincenty Mars 2000 traverse, constraints &amp; EVA briefing</small>
                </button>
              </section>

              <div className="section-heading">
                <div>
                  <span className="eyebrow">PLATFORM CAPABILITIES</span>
                  <h2>Mission intelligence</h2>
                </div>
                <span className="section-note">
                  Live status <i>·</i> Source aware
                </span>
              </div>

              <section className="feature-grid" aria-label="Platform capabilities" data-reveal>
                {featureStatuses.map((feature, index) => {
                  const icons = ['globe', 'route', 'orbit'] as const
                  const accent = ['coral', 'blue', 'violet'][index % 3]
                  return (
                    <article className="feature-card" key={feature.id}>
                      <div className="feature-top">
                        <span className={`feature-icon ${accent}`}>
                          <Icon name={icons[index % 3]} />
                        </span>
                        <span className={`feature-status ${feature.state.toLowerCase()}`}>
                          {stateLabel[feature.state]}
                        </span>
                      </div>
                      <h3>{feature.label}</h3>
                      <p>{feature.description}</p>
                      <div className="feature-bottom">
                        <span className={`data-state ${feature.dataState === 'connected' ? 'connected' : ''}`}>
                          <i />{' '}
                          {feature.dataState === 'connected'
                            ? 'Source connected'
                            : feature.dataState === 'not_connected'
                              ? 'Disabled / unconfigured'
                              : feature.dataState === 'sample'
                                ? 'Client geodesy'
                                : 'API offline'}
                        </span>
                        <button
                          type="button"
                          className="feature-arrow"
                          aria-label={`Open ${feature.label}`}
                          onClick={() => openFeature(feature.id)}
                        >
                          ↗
                        </button>
                      </div>
                    </article>
                  )
                })}
              </section>

              <section className="brand-editorial-band" aria-label="About MARSIGHT" data-reveal>
                <div className="brand-editorial-art-wrap">
                  <img
                    src="/Brand/marsight-editorial-artwork.jpg"
                    alt="MARSIGHT burgundy and copper editorial brand artwork featuring topographic Mars-eye contours"
                    width={1600}
                    height={1580}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
                <div className="brand-editorial-copy">
                  <span className="eyebrow warm">
                    <span className="eyebrow-line" />
                    ABOUT MARSIGHT · IDENTITY &amp; STANDARD
                  </span>
                  <h2>Planetary intelligence, grounded in measured Mars data.</h2>
                  <p>
                    MARSIGHT unifies orbital imagery, live USGS Cloud-Optimized GeoTIFF elevation processing, Mars 2000
                    ellipsoid geodesy, and explicit uncertainty disclosures inside one disciplined surface-exploration
                    planning workspace.
                  </p>
                  <div className="brand-editorial-meta">
                    <span>
                      <strong>Primary Region</strong> Jezero Crater (HiRISE &amp; CTX)
                    </span>
                    <span>
                      <strong>Surface Math</strong> Horn 3×3 · Vincenty Ellipsoid
                    </span>
                    <span>
                      <strong>Honesty Standard</strong> Sampled ≠ continuous safety
                    </span>
                  </div>
                </div>
              </section>

              <section className="provenance" data-reveal>
                <span className="provenance-icon">ⓘ</span>
                <p>
                  <strong>Independent planetary science software.</strong> MARSIGHT is not affiliated with NASA or
                  USGS. Ellipsoid geodesy, STAC metadata, and remote COG terrain reads are strictly separated from
                  illustrative EVA planning baselines. No output certifies landing or astronaut safety.
                </p>
                <span className="provenance-mark" aria-hidden="true">
                  <MarsightEyeEmblem size={28} />
                </span>
              </section>

              <footer>
                <span>© 2026 MARSIGHT · AN INTEGRATED MARS EXPLORATION PLANNING SYSTEM</span>
                <span>
                  EVIDENCE FIRST <i>✳</i>
                </span>
              </footer>
            </div>
          )}

          {view === 'terrain' && (
            <TerrainExplorer
              onBack={() => setView('overview')}
              connectivity={connectivity}
              selectedCogTarget={selectedCogTarget}
              selectedCoord={selectedCoord}
              routeWaypoints={routeWaypoints}
              onWindowComputed={setLatestTerrainWindow}
              onProfileComputed={setLatestProfile}
            />
          )}

          {view === 'planner' && (
            <MissionPlanner
              onBack={() => setView('overview')}
              activeRegionId={activeRegionId}
              onSelectRegion={handleSelectRegion}
              waypoints={routeWaypoints}
              onChangeWaypoints={handleChangeRouteWaypoints}
              onViewRouteOnGlobe={handleViewRouteOnGlobe}
              connectivity={connectivity}
              latestTerrainWindow={latestTerrainWindow}
              latestProfile={latestProfile}
              externalRouteEvaluation={routeEvaluation}
              onRouteEvaluationChange={handleRouteEvaluationChange}
              onRouteEvaluationErrorChange={setRouteEvaluationError}
              externalGeologyResult={geologyResult}
              externalGeologyError={geologyError}
              geologyRegionId={geologyMeta?.regionId ?? null}
              geologyCoord={geologyMeta ? { latDeg: geologyMeta.latDeg, lonDeg: geologyMeta.lonDeg } : selectedCoord}
              externalEphemResult={ephemResult}
              externalEphemError={ephemError}
              onEphemResultChange={handleEphemResultChange}
              onEphemErrorChange={setEphemError}
              externalSolCurve={solCurve}
              externalSolCurveError={solCurveError}
              onSolCurveChange={handleSolCurveChange}
              onSolCurveErrorChange={setSolCurveError}
              selectedScienceTarget={selectedScienceTarget}
              onInspectScienceTarget={(target) => handleInspectScienceTarget(target, { fly: false })}
              onClearScienceTarget={handleClearScienceTarget}
            />
          )}

          {view === 'intelligence' && (
            <MarsIntelligenceWorkspace
              connectivity={connectivity}
              activeRegionId={activeRegionId}
              selectedCoord={selectedCoord}
              explorationLevel={explorationLevel}
              cameraAltitudeKm={cameraAltitudeKm}
              activeLayer={activePrimaryLayer}
              selectedCogTarget={selectedCogTarget}
              latestTerrainWindow={latestTerrainWindow}
              latestProfile={latestProfile}
              routeWaypoints={routeWaypoints}
              selectedScienceTarget={selectedScienceTarget}
              discoveredItemIds={discoveredItemIds}
              routeEvaluation={routeEvaluation}
              routeEvaluationError={routeEvaluationError}
              routeEvaluationRegionId={routeEvalMeta?.regionId ?? null}
              routeEvaluationWaypointKey={routeEvalMeta?.waypointKey ?? null}
              geologyResult={geologyResult}
              geologyError={geologyError}
              geologyRegionId={geologyMeta?.regionId ?? null}
              ephemResult={ephemResult}
              ephemError={ephemError}
              ephemRegionId={ephemRegionId}
              solCurve={solCurve}
              solCurveError={solCurveError}
              solCurveRegionId={solCurveRegionId}
              onOpenView={(next) => setView(next)}
            />
          )}

          {view === 'resources' && (
            <ResourceCatalogue
              onBack={() => setView('overview')}
              initialBbox={catalogueBbox}
              onShowOnGlobe={handleShowDatasetOnGlobe}
              onAnalyzeCogInTerrain={handleAnalyzeCogInTerrain}
            />
          )}
        </ErrorBoundary>
      </main>
    </div>
  )
}
