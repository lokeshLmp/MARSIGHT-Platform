import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useApiConnectivity } from '../shared/apiConnectivity'
import { buildFeatureStatuses, type FeatureState } from '../shared/contracts/featureStatus'
import { MARS_REGIONS, getMarsRegionById, type MarsRegionId, type ScienceTarget } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { SpaceCursorField } from '../shared/ui/SpaceCursorField'
import { SpaceStarfieldBackdrop } from '../shared/ui/SpaceStarfieldBackdrop'
import { MarsightEyeEmblem } from '../shared/ui/MarsightMark'
import { useScrollChoreography } from '../shared/ui/useScrollChoreography'
import { OVERVIEW_CHAPTERS } from '../features/overviewScrollConfig'
import '../features/overview-cinematic.css'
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
import { buildTargetStacBbox, createEmptySlot, toGlobeFootprintClassification } from '../features/scienceTargetIntelligence'
import { ScienceTargetInspector, type ScienceTargetCorrelationState } from '../features/ScienceTargetInspector'
import {
  createUnknownCoord,
  preparePlanetodeticForMars24,
  UnverifiedCoordinateConventionError,
} from '../shared/planetaryMath'
import {
  buildCogPreviewUrl,
  fetchMarsEphemeris,
  fetchMarsSolCurve,
  identifyGeologyUnit,
  type ElevationProfile,
  type GeologyIdentifyResult,
  type MarsEphemerisResult,
  type MarsSolCurveResult,
  type RouteComparisonResult,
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
  const globeShellRef = useRef<HTMLDivElement | null>(null)
  const artworkWrapRef = useRef<HTMLDivElement | null>(null)
  const chapterRailRef = useRef<HTMLElement | null>(null)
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

  // Shared P3-P0 mission evidence slots (single source of truth across views with strict scoping)
  const [plannerDtmKey, setPlannerDtmKey] = useState<string>('primary')
  const [routeEvaluation, setRouteEvaluation] = useState<RouteEvaluationResult | null>(null)
  const [routeEvaluationError, setRouteEvaluationError] = useState<string | null>(null)
  const [routeEvalMeta, setRouteEvalMeta] = useState<{
    regionId: MarsRegionId
    waypointKey: string
    dtmKey: string
  } | null>(null)
  const [plannerComparison, setPlannerComparison] = useState<RouteComparisonResult | null>(null)
  const [plannerComparisonError, setPlannerComparisonError] = useState<string | null>(null)
  const [plannerComparisonMeta, setPlannerComparisonMeta] = useState<{
    regionId: MarsRegionId
    dtmKey: string
  } | null>(null)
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
    const themeChanged = root.dataset.theme !== theme
    if (themeChanged) {
      root.classList.add('theme-switching')
    }
    root.dataset.theme = theme
    root.style.colorScheme = theme
    const themeColorMeta = document.querySelector('meta[name="theme-color"]')
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', theme === 'light' ? '#e9e2d5' : '#070a10')
    }
    try {
      localStorage.setItem('marsight-theme', theme)
    } catch {
      /* Theme still applies for the active session. */
    }
    if (!themeChanged) return undefined
    // Flush styles atomically before re-enabling normal hover/reveal transitions.
    void root.offsetWidth
    const raf = window.requestAnimationFrame(() => {
      root.classList.remove('theme-switching')
    })
    return () => {
      window.cancelAnimationFrame(raf)
      root.classList.remove('theme-switching')
    }
  }, [theme])

  // Reset scroll to top cleanly when switching top-level views
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [view])

  // Shared scroll choreography: one-shot IntersectionObserver reveals, chapter rail,
  // and gated desktop transform-only parallax (zero React re-renders on scroll).
  useScrollChoreography({
    active: view === 'overview',
    rootRef: overviewContentRef,
    globeShellRef,
    artworkWrapRef,
    chapterRailRef,
  })

  const scrollToOverviewAct = useCallback((id: string) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (id === 'act-arrival') {
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
      return
    }
    const target = document.getElementById(id)
    if (!target) return
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  }, [])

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

    let mars24Coord
    try {
      mars24Coord = preparePlanetodeticForMars24(
        createUnknownCoord({
          latDeg: target.latDeg,
          lonDeg: target.lonDeg,
          sourceId: `science_target:${target.id}`,
          sourceCrs: target.evidence.crsNote,
        }),
      )
    } catch (err) {
      const msg =
        err instanceof UnverifiedCoordinateConventionError
          ? `unavailable_unverified_convention: ${err.message}`
          : 'Mars24 coordinate convention could not be verified.'
      setTargetCorrelation((prev) => ({
        ...prev,
        ephemeris: {
          status: 'unavailable',
          data: null,
          error: msg,
          targetId: target.id,
          regionId,
          requestSeq: seq,
          fetchedAt: null,
        },
      }))
      return
    }
    void fetchMarsEphemeris({ coordinate: mars24Coord }, controller.signal)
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

    let mars24Coord
    try {
      mars24Coord = preparePlanetodeticForMars24(
        createUnknownCoord({
          latDeg: target.latDeg,
          lonDeg: target.lonDeg,
          sourceId: `science_target:${target.id}`,
          sourceCrs: target.evidence.crsNote,
        }),
      )
    } catch (err) {
      const msg =
        err instanceof UnverifiedCoordinateConventionError
          ? `unavailable_unverified_convention: ${err.message}`
          : 'Mars24 coordinate convention could not be verified.'
      setTargetCorrelation((prev) => ({
        ...prev,
        solCurve: {
          status: 'unavailable',
          data: null,
          error: msg,
          targetId: target.id,
          regionId,
          requestSeq: seq,
          fetchedAt: null,
        },
      }))
      return
    }
    void fetchMarsSolCurve({ coordinate: mars24Coord, samples: 49, mode }, controller.signal)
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
    setPlannerDtmKey('primary')
    setRouteEvaluation(null)
    setRouteEvaluationError(null)
    setRouteEvalMeta(null)
    setPlannerComparison(null)
    setPlannerComparisonError(null)
    setPlannerComparisonMeta(null)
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
    (res: RouteEvaluationResult | null, dtmKeyOverride?: string) => {
      setRouteEvaluation(res)
      if (res) {
        setRouteEvalMeta({
          regionId: activeRegionId,
          waypointKey: computeWaypointKey(routeWaypoints),
          dtmKey: dtmKeyOverride ?? plannerDtmKey,
        })
      } else {
        setRouteEvalMeta(null)
      }
    },
    [activeRegionId, routeWaypoints, plannerDtmKey],
  )

  const handlePlannerDtmKeyChange = useCallback((nextKey: string) => {
    setPlannerDtmKey(nextKey)
    // Changing DTM source invalidates prior evaluation & comparison so selector and results never disagree.
    setRouteEvaluation(null)
    setRouteEvaluationError(null)
    setRouteEvalMeta(null)
    setPlannerComparison(null)
    setPlannerComparisonError(null)
    setPlannerComparisonMeta(null)
  }, [])

  const handlePlannerComparisonChange = useCallback(
    (res: RouteComparisonResult | null, dtmKeyOverride?: string) => {
      setPlannerComparison(res)
      if (res) {
        setPlannerComparisonMeta({
          regionId: activeRegionId,
          dtmKey: dtmKeyOverride ?? plannerDtmKey,
        })
      } else {
        setPlannerComparisonMeta(null)
      }
    },
    [activeRegionId, plannerDtmKey],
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
            footprint: item.footprint,
            instrument: item.instrument,
            mission: item.mission,
            resolutionM: item.resolution_m,
            ...toGlobeFootprintClassification(item),
            stacItemUrl: item.stac_item_url,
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
        ...toGlobeFootprintClassification(item),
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

  const stacReady = Boolean(health?.datasets?.stac_configured)
  const readySubsystemCount =
    1 + // Mars globe
    (stacReady ? 1 : 0) +
    (apiOnline ? 1 : 0) + // Live COG / registry endpoint online
    (health?.ai?.enabled ? 1 : 0)

  const pillText =
    connectivity.phase === 'online'
      ? `API online (${connectivity.latencyMs ?? 0} ms) · ${stacReady ? 'STAC ready' : 'STAC unconfigured'}`
      : connectivity.phase === 'starting'
        ? 'Waking API service…'
        : connectivity.phase === 'checking'
          ? 'Checking API…'
          : connectivity.phase === 'degraded'
            ? `API degraded · ${stacReady ? 'STAC configured' : 'STAC unconfigured'}`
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
              ? health?.raster?.status === 'ready' && stacReady
                ? 'Host raster & STAC pipeline online'
                : stacReady
                  ? 'API, STAC & Remote COG online'
                  : 'API online · STAC unconfigured'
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
          ref={globeShellRef}
          id={view === 'overview' ? 'act-arrival' : undefined}
          data-chapter={view === 'overview' ? 'act-arrival' : undefined}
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
                    <strong>
                      {connectivity.phase === 'online' && stacReady
                        ? 'Connected · USGS Ready'
                        : apiOnline
                          ? stacReady
                            ? 'Degraded · STAC configured'
                            : 'Connected · STAC unconfigured'
                          : connectivity.phase === 'starting'
                            ? 'Waking API…'
                            : 'Offline'}
                    </strong>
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
                routeEvaluationDtmKey={routeEvalMeta?.dtmKey ?? null}
                activeDtmKey={plannerDtmKey}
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
          {view === 'overview' && (
            <button
              type="button"
              className="hero-scroll-cue"
              aria-label="Scroll to explore planetary workflow"
              onClick={() => scrollToOverviewAct('act-discovery')}
            >
              <span className="hero-scroll-cue-track" aria-hidden="true">
                <i />
              </span>
              <span>Scroll to explore</span>
            </button>
          )}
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
            <div className="content-wrap overview-content-wrap" ref={overviewContentRef}>
              <div className="overview-progress-line" aria-hidden="true">
                <i />
              </div>

              <nav
                ref={chapterRailRef}
                className="overview-chapter-rail"
                aria-label="Overview narrative chapters"
              >
                {OVERVIEW_CHAPTERS.map((chapter, idx) => (
                  <button
                    key={chapter.id}
                    type="button"
                    data-chapter-link={chapter.id}
                    className={`chapter-rail-btn ${idx === 0 ? 'is-active' : ''}`}
                    aria-current={idx === 0 ? 'location' : undefined}
                    aria-label={`${chapter.index} ${chapter.label}`}
                    onClick={() => scrollToOverviewAct(chapter.id)}
                  >
                    <span className="chapter-rail-dot" aria-hidden="true" />
                    <span className="chapter-rail-label" aria-hidden="true">
                      {chapter.index} · {chapter.label}
                    </span>
                  </button>
                ))}
              </nav>

              {/* Act 02 · Planetary Discovery */}
              <section
                id="act-discovery"
                data-chapter="act-discovery"
                className="overview-act"
                aria-labelledby="act-discovery-title"
              >
                <div className="overview-act-header" data-reveal>
                  <div>
                    <span className="eyebrow">
                      <span className="overview-act-index">02</span>
                      PLANETARY DISCOVERY
                    </span>
                    <h2 id="act-discovery-title">From orbital view to surface traverse.</h2>
                  </div>
                  <p>
                    Four linked engineering stages connect NASA Mars Trek imagery, USGS STAC discovery, remote COG
                    terrain reads, and Mars 2000 geodesic planning.
                  </p>
                </div>

                <div className="mission-banner" data-reveal data-reveal-delay="1">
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
                    <h3>Connected surface intelligence from orbit to traverse.</h3>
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
                </div>

                {/* Integrated 4-step exploration pipeline */}
                <div className="workflow-pipeline" role="group" aria-label="Planetary exploration workflow">
                  <button
                    type="button"
                    className="pipeline-step"
                    data-reveal
                    data-reveal-delay="0"
                    onClick={() => setView('map')}
                  >
                    <span className="pipeline-step-head">
                      <span>01 · LOCATE</span>
                      <em className="pipeline-step-arrow" aria-hidden="true">↗</em>
                    </span>
                    <strong>Select region &amp; basemap</strong>
                    <small>Switch Viking VIS / MOLA Relief and discover STAC footprints</small>
                  </button>
                  <button
                    type="button"
                    className="pipeline-step"
                    data-reveal
                    data-reveal-delay="1"
                    onClick={() => setView('resources')}
                  >
                    <span className="pipeline-step-head">
                      <span>02 · VERIFY</span>
                      <em className="pipeline-step-arrow" aria-hidden="true">↗</em>
                    </span>
                    <strong>Inspect dataset provenance</strong>
                    <small>Check GeoTIFF headers, CRS, resolution &amp; coverage gaps</small>
                  </button>
                  <button
                    type="button"
                    className="pipeline-step"
                    data-reveal
                    data-reveal-delay="2"
                    onClick={() => setView('terrain')}
                  >
                    <span className="pipeline-step-head">
                      <span>03 · ANALYZE</span>
                      <em className="pipeline-step-arrow" aria-hidden="true">↗</em>
                    </span>
                    <strong>Sample terrain &amp; geology</strong>
                    <small>Compute Horn 3×3 slope, hillshade, morphology &amp; transects</small>
                  </button>
                  <button
                    type="button"
                    className="pipeline-step"
                    data-reveal
                    data-reveal-delay="3"
                    onClick={() => setView('planner')}
                  >
                    <span className="pipeline-step-head">
                      <span>04 · PLAN</span>
                      <em className="pipeline-step-arrow" aria-hidden="true">↗</em>
                    </span>
                    <strong>Route &amp; mission briefing</strong>
                    <small>Vincenty Mars 2000 traverse, constraints &amp; EVA briefing</small>
                  </button>
                </div>
              </section>

              {/* Act 03 · Exploration Intelligence */}
              <section
                id="act-capabilities"
                data-chapter="act-capabilities"
                className="overview-act"
                aria-labelledby="act-capabilities-title"
              >
                <div className="overview-act-header" data-reveal>
                  <div>
                    <span className="eyebrow">
                      <span className="overview-act-index">03</span>
                      EXPLORATION INTELLIGENCE
                    </span>
                    <h2 id="act-capabilities-title">Platform capabilities</h2>
                  </div>
                  <span className="section-note">
                    Live status <i>·</i> Source aware
                  </span>
                </div>

                <div className="feature-grid" aria-label="Platform capabilities">
                  {featureStatuses.map((feature, index) => {
                    const icons = ['globe', 'route', 'orbit'] as const
                    const accent = ['coral', 'blue', 'violet'][index % 3]
                    return (
                      <article
                        className="feature-card"
                        key={feature.id}
                        data-reveal
                        data-reveal-delay={String(index)}
                      >
                        <div className="feature-top">
                          <span className={`feature-icon ${accent}`}>
                            <Icon name={icons[index % 3]} />
                          </span>
                          <div>
                            <span className={`feature-status ${feature.state.toLowerCase()}`}>
                              {stateLabel[feature.state]}
                            </span>
                            <span className="feature-index">{String(index + 1).padStart(2, '0')}</span>
                          </div>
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
                </div>
              </section>

              {/* Act 04 · Regional Field Dossiers (Real MARS_REGIONS Registry) */}
              <section
                id="act-regions"
                data-chapter="act-regions"
                className="overview-act"
                aria-labelledby="act-regions-title"
              >
                <div className="overview-act-header" data-reveal>
                  <div>
                    <span className="eyebrow">
                      <span className="overview-act-index">04</span>
                      CONFIGURED LANDING REGIONS
                    </span>
                    <h2 id="act-regions-title">Field dossiers ready to inspect.</h2>
                  </div>
                  <p>
                    Open any configured region directly on the 3D Mars globe with its documented bounds, DTM reference,
                    and explicit data-coverage limitations.
                  </p>
                </div>

                <div className="region-dossier-grid">
                  {(['jezero', 'gale', 'south-polar'] as MarsRegionId[]).map((regionId, idx) => {
                    const region = MARS_REGIONS[regionId]
                    const isPrimary = region.role === 'PRIMARY DEMONSTRATION MISSION'
                    const observedCount = region.scienceTargets.filter(
                      (t) => t.observationStatus === 'observed_in_dtm_or_mosaic',
                    ).length
                    const candidateCount = region.scienceTargets.length - observedCount
                    return (
                      <article
                        key={region.id}
                        className={`region-dossier-card ${isPrimary ? 'is-primary' : ''}`}
                        data-reveal
                        data-reveal-delay={String(idx)}
                      >
                        <div className="region-dossier-top">
                          <span className="region-role-tag">
                            {isPrimary ? 'Primary mission region' : 'Secondary region'}
                          </span>
                          <span className="feature-index">{String(idx + 1).padStart(2, '0')}</span>
                        </div>
                        <h3>{region.shortName}</h3>
                        <p className="region-dossier-subtitle">{region.subtitle}</p>
                        <dl className="region-dossier-meta">
                          <div>
                            <dt>Configured Bounds</dt>
                            <dd>{region.extentLabel}</dd>
                          </div>
                          <div>
                            <dt>Primary DTM Reference</dt>
                            <dd>
                              {region.primaryDtm.resolutionLabel} native · {observedCount} observed, {candidateCount}{' '}
                              candidate targets
                            </dd>
                          </div>
                        </dl>
                        {region.missingDataSummary[0] && (
                          <p className="region-dossier-gap">{region.missingDataSummary[0]}</p>
                        )}
                        <button
                          type="button"
                          className="region-dossier-cta"
                          aria-label={`Inspect on Mars map: ${region.shortName}`}
                          onClick={() => {
                            handleSelectRegion(region.id)
                            setView('map')
                          }}
                        >
                          <span>Inspect on Mars map</span>
                          <em aria-hidden="true">↗</em>
                        </button>
                      </article>
                    )
                  })}
                </div>
              </section>

              {/* Act 05 · Identity & Scientific Standard */}
              <section
                id="act-standard"
                data-chapter="act-standard"
                className="overview-act"
                aria-label="About MARSIGHT"
              >
                <div className="brand-editorial-band" data-reveal>
                  <div className="brand-editorial-art-parallax" ref={artworkWrapRef}>
                    <div className="brand-editorial-art-wrap" data-reveal="mask">
                      <img
                        src="/Brand/marsight-editorial-artwork.jpg"
                        alt="MARSIGHT burgundy and copper editorial brand artwork featuring topographic Mars-eye contours"
                        width={1600}
                        height={1580}
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  </div>
                  <div className="brand-editorial-copy">
                    <span className="eyebrow warm">
                      <span className="eyebrow-line" />
                      <span className="overview-act-index">05</span>
                      IDENTITY &amp; SCIENTIFIC STANDARD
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
                </div>
              </section>

              {/* Act 06 · Exploration Readiness & Disclosure */}
              <section
                id="act-readiness"
                data-chapter="act-readiness"
                className="overview-act"
                aria-labelledby="act-readiness-title"
              >
                <div className="readiness-cta-band" data-reveal>
                  <div className="readiness-cta-copy">
                    <span className="eyebrow warm">
                      <span className="eyebrow-line" />
                      <span className="overview-act-index">06</span>
                      EXPLORATION READINESS
                    </span>
                    <h2 id="act-readiness-title">Enter the Mars planning workspace.</h2>
                    <p>
                      Move directly into the interactive orbital map, evaluate traverse routes against real DTM
                      footprints, or inspect raw STAC provenance metadata.
                    </p>
                  </div>
                  <div className="readiness-cta-actions">
                    <button type="button" className="primary-action" onClick={() => setView('map')}>
                      Begin Mars Exploration
                    </button>
                    <button type="button" className="secondary-action" onClick={() => setView('planner')}>
                      Open Mission Planner
                    </button>
                    <button type="button" className="secondary-action" onClick={() => setView('resources')}>
                      Browse Data Catalogue
                    </button>
                  </div>
                </div>
              </section>

              <aside className="provenance" aria-label="Scientific provenance and limitations" data-reveal>
                <span className="provenance-icon" aria-hidden="true">ⓘ</span>
                <p>
                  <strong>Independent planetary science software.</strong> MARSIGHT is not affiliated with NASA or
                  USGS. Ellipsoid geodesy, STAC metadata, and remote COG terrain reads are strictly separated from
                  illustrative EVA planning baselines, artistic lighting, and atmospheric rendering. No output certifies
                  landing or astronaut safety.
                </p>
                <span className="provenance-mark" aria-hidden="true">
                  <MarsightEyeEmblem size={28} />
                </span>
              </aside>

              <footer>
                <span>© 2026 MARSIGHT · AN INTEGRATED MARS EXPLORATION PLANNING SYSTEM</span>
                <span>
                  EVIDENCE FIRST <i aria-hidden="true">✳</i>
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
              externalRouteEvaluationMeta={routeEvalMeta}
              onRouteEvaluationChange={handleRouteEvaluationChange}
              onRouteEvaluationErrorChange={setRouteEvaluationError}
              externalSelectedDtmKey={plannerDtmKey}
              onSelectedDtmKeyChange={handlePlannerDtmKeyChange}
              externalComparisonResult={plannerComparison}
              externalComparisonMeta={plannerComparisonMeta}
              externalComparisonError={plannerComparisonError}
              onComparisonResultChange={handlePlannerComparisonChange}
              onComparisonErrorChange={setPlannerComparisonError}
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
              routeEvaluationDtmKey={routeEvalMeta?.dtmKey ?? null}
              activeDtmKey={plannerDtmKey}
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
