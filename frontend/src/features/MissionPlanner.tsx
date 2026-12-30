import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import {
  getMarsRegionById,
  ORDERED_MARS_REGIONS,
  type MarsRegionId,
  type ScienceTarget,
  type TargetCategory,
} from '../shared/marsRegions'
import { EVIDENCE_CATEGORY_LABELS, type EvidenceCategory } from '../shared/scientificEvidence'
import {
  AVAILABILITY_STATUS_LABELS,
  FRESHNESS_CLASS_LABELS,
  LICENSE_VERIFICATION_LABELS,
  MARS24_ATTRIBUTION_SUMMARY,
  MARS24_LICENSE_DISCLOSURE,
  RETRIEVAL_STATE_LABELS,
  SCIENTIFIC_ORIGIN_LABELS,
} from '../shared/dataMetadata'
import {
  computeTargetDistanceOutcome,
  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
  DEFAULT_TARGET_FILTERS,
  filterScienceTargets,
  formatTargetDistance,
  TARGET_CATEGORY_LABELS,
  type ObservationFilter,
} from './scienceTargetIntelligence'
import {
  createUnknownCoord,
  preparePlanetodeticForMars24,
  summarizeMarsRoute,
  UnverifiedCoordinateConventionError,
  type MarsCoordinate,
} from '../shared/planetaryMath'
import {
  buildUnifiedMissionContext,
  computeWaypointKey,
  formatMissionBriefingJson,
  formatMissionBriefingMarkdown,
} from './missionBriefing'
import {
  createRequestSequence,
  formatComparisonDtmLabel,
  FALLBACK_LEGS_PREVIEW_NOTICE,
  formatComparisonEffortDisplay,
  formatEffortStatusLabel,
  formatEphemerisState,
  formatFallbackLegMethodLabel,
  formatLegCoverageBreakdown,
  formatLegDtmLabel,
  formatMeasuredEffortDisplay,
  formatStacCandidateStatLine,
  formatStacDataConfidenceLabel,
  getBriefingDtmLine,
  getDistinctEvaluationDtms,
  getScopedTerrainWindow,
  isAbortError,
  isComparisonScopedToContext,
  isEvaluationScopedToContext,
  resolveEvaDistanceModel,
  resolvePlannerDtmKey,
  type RouteComparisonScopeMeta,
  type RouteEvalScopeMeta,
} from './missionState'
import { discoverDatasets, type DatasetsResponse } from './resourceCatalogueApi'
import {
  compareRouteAlternatives,
  evaluateRouteTerrain,
  fetchEarthMarsGeometry,
  fetchMarsEphemeris,
  fetchMarsSolCurve,
  normalizeCogCollection,
  type EarthMarsGeometryResult,
  type ElevationProfile,
  type GeologyIdentifyResult,
  type MarsEphemerisResult,
  type MarsSolCurveResult,
  type RouteClassification,
  type RouteComparisonResult,
  type RouteEvaluationResult,
  type SolCurveMode,
  type TerrainWindowAnalysis,
} from './terrainApi'
import { resolveEnvironmentalProvenance } from '../shared/environmentalProvenance'
import { SolElevationChart } from './SolElevationChart'
import './mission-planner.css'

export type RouteWaypoint = MarsCoordinate & {
  id: string
  label: string
  targetId?: string
}

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`
  return `${meters.toFixed(0)} m`
}

function classificationTone(status: RouteClassification): 'ok' | 'warn' | 'concern' | 'muted' {
  if (status === 'Evaluated with available terrain data') return 'ok'
  if (status === 'Elevated terrain concern') return 'concern'
  if (status === 'Incomplete terrain evidence' || status === 'Requires additional observation') return 'warn'
  return 'muted'
}

function RouteElevationChart({ evaluation }: { evaluation: RouteEvaluationResult }) {
  const flatPts: Array<{ d: number; elev: number | null }> = []
  let distOffset = 0
  for (const leg of evaluation.legs) {
    for (const s of leg.samples) {
      flatPts.push({ d: distOffset + s.distance_m, elev: s.elevation_m })
    }
    distOffset += leg.distance_m
  }

  const valid = flatPts.filter((p): p is { d: number; elev: number } => p.elev !== null && Number.isFinite(p.elev))
  if (valid.length < 2) {
    return (
      <p className="planner-limitation-note">
        Insufficient valid elevation pixels across this corridor to render a continuous elevation profile. Uncovered
        segments remain Not Evaluated.
      </p>
    )
  }

  const minE = Math.min(...valid.map((v) => v.elev))
  const maxE = Math.max(...valid.map((v) => v.elev))
  const maxD = Math.max(distOffset, 1)
  const spanE = maxE - minE || 1

  const segments: string[] = []
  let current: string[] = []
  for (const pt of flatPts) {
    if (pt.elev === null || !Number.isFinite(pt.elev)) {
      if (current.length > 0) {
        segments.push(current.join(' '))
        current = []
      }
      continue
    }
    const x = 48 + (pt.d / maxD) * 532
    const y = 136 - ((pt.elev - minE) / spanE) * 112
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`)
  }
  if (current.length > 0) segments.push(current.join(' '))

  return (
    <div className="route-profile-box">
      <svg viewBox="0 0 600 162" className="route-profile-svg" role="img" aria-label="Evaluated route elevation transect">
        <line x1="48" y1="24" x2="580" y2="24" stroke="var(--line)" strokeDasharray="3 3" />
        <line x1="48" y1="80" x2="580" y2="80" stroke="var(--line)" strokeDasharray="3 3" />
        <line x1="48" y1="136" x2="580" y2="136" stroke="var(--line-strong)" />
        <line x1="48" y1="24" x2="48" y2="136" stroke="var(--line-strong)" />
        <text x="4" y="28" fill="var(--faint)" fontSize="10">{maxE.toFixed(0)}m</text>
        <text x="4" y="84" fill="var(--faint)" fontSize="10">{((minE + maxE) / 2).toFixed(0)}m</text>
        <text x="4" y="138" fill="var(--faint)" fontSize="10">{minE.toFixed(0)}m</text>
        <text x="48" y="154" fill="var(--faint)" fontSize="10">0 m</text>
        <text x="515" y="154" fill="var(--faint)" fontSize="10">{formatDistance(maxD)}</text>
        {segments.map((pts, idx) => (
          <polyline
            key={idx}
            points={pts}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  )
}

export function MissionPlanner({
  onBack,
  activeRegionId,
  onSelectRegion,
  waypoints,
  onChangeWaypoints,
  onViewRouteOnGlobe,
  connectivity,
  latestTerrainWindow,
  latestProfile,
  externalRouteEvaluation,
  externalRouteEvaluationMeta,
  onRouteEvaluationChange,
  onRouteEvaluationErrorChange,
  externalSelectedDtmKey,
  onSelectedDtmKeyChange,
  externalComparisonResult,
  externalComparisonMeta,
  externalComparisonError,
  onComparisonResultChange,
  onComparisonErrorChange,
  externalGeologyResult,
  externalGeologyError,
  geologyRegionId,
  geologyCoord,
  externalEphemResult,
  externalEphemError,
  onEphemResultChange,
  onEphemErrorChange,
  externalSolCurve,
  externalSolCurveError,
  onSolCurveChange,
  onSolCurveErrorChange,
  selectedScienceTarget,
  onInspectScienceTarget,
  onClearScienceTarget,
}: {
  onBack: () => void
  activeRegionId: MarsRegionId
  onSelectRegion: (regionId: MarsRegionId) => void
  waypoints: RouteWaypoint[]
  onChangeWaypoints: (waypoints: RouteWaypoint[]) => void
  onViewRouteOnGlobe: (datasets: DatasetsResponse | null) => void
  connectivity: ConnectivitySnapshot & { retry: () => void }
  latestTerrainWindow?: TerrainWindowAnalysis | null
  latestProfile?: ElevationProfile | null
  externalRouteEvaluation?: RouteEvaluationResult | null
  externalRouteEvaluationMeta?: RouteEvalScopeMeta | null
  onRouteEvaluationChange?: (res: RouteEvaluationResult | null, dtmKey?: string) => void
  onRouteEvaluationErrorChange?: (err: string | null) => void
  externalSelectedDtmKey?: string
  onSelectedDtmKeyChange?: (dtmKey: string) => void
  externalComparisonResult?: RouteComparisonResult | null
  externalComparisonMeta?: RouteComparisonScopeMeta | null
  externalComparisonError?: string | null
  onComparisonResultChange?: (res: RouteComparisonResult | null, dtmKey?: string) => void
  onComparisonErrorChange?: (err: string | null) => void
  externalGeologyResult?: GeologyIdentifyResult | null
  externalGeologyError?: string | null
  geologyRegionId?: MarsRegionId | null
  geologyCoord?: MarsCoordinate | null
  externalEphemResult?: MarsEphemerisResult | null
  externalEphemError?: string | null
  onEphemResultChange?: (res: MarsEphemerisResult | null) => void
  onEphemErrorChange?: (err: string | null) => void
  externalSolCurve?: MarsSolCurveResult | null
  externalSolCurveError?: string | null
  onSolCurveChange?: (res: MarsSolCurveResult | null) => void
  onSolCurveErrorChange?: (err: string | null) => void
  selectedScienceTarget?: ScienceTarget | null
  onInspectScienceTarget?: (target: ScienceTarget) => void
  onClearScienceTarget?: () => void
}) {
  const activeRegion = getMarsRegionById(activeRegionId)

  const [latInput, setLatInput] = useState(() => activeRegion.center.latDeg.toFixed(4))
  const [lonInput, setLonInput] = useState(() => activeRegion.center.lonDeg.toFixed(4))
  const [labelInput, setLabelInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)

  const [coverage, setCoverage] = useState<DatasetsResponse | null>(null)
  const [coverageBusy, setCoverageBusy] = useState(false)
  const [coverageError, setCoverageError] = useState<string | null>(null)

  // P0.3 Route Terrain Evaluation State (single source of truth when lifted to App)
  const [localSelectedDtmKey, setLocalSelectedDtmKey] = useState<string>('primary')
  const rawSelectedDtmKey = externalSelectedDtmKey !== undefined ? externalSelectedDtmKey : localSelectedDtmKey
  const selectedDtmKey = resolvePlannerDtmKey(rawSelectedDtmKey, activeRegion)
  const setSelectedDtmKey = useCallback(
    (nextKey: string) => {
      if (onSelectedDtmKeyChange) onSelectedDtmKeyChange(nextKey)
      else setLocalSelectedDtmKey(nextKey)
    },
    [onSelectedDtmKeyChange],
  )
  const [sampleIntervalM, setSampleIntervalM] = useState('120')
  const [slopeConcernDeg, setSlopeConcernDeg] = useState('15')
  const [evalBusy, setEvalBusy] = useState(false)
  const [evalError, setLocalEvalError] = useState<string | null>(null)
  const [localRouteEvaluation, setLocalRouteEvaluation] = useState<RouteEvaluationResult | null>(null)
  const [localRouteEvalMeta, setLocalRouteEvalMeta] = useState<RouteEvalScopeMeta | null>(null)
  const currentWaypointKey = useMemo(() => computeWaypointKey(waypoints), [waypoints])
  const rawRouteEvaluation = externalRouteEvaluation !== undefined ? externalRouteEvaluation : localRouteEvaluation
  const activeRouteEvalMeta = externalRouteEvaluationMeta !== undefined ? externalRouteEvaluationMeta : localRouteEvalMeta
  const routeEvaluation =
    rawRouteEvaluation &&
    activeRouteEvalMeta &&
    isEvaluationScopedToContext(activeRouteEvalMeta, activeRegionId, selectedDtmKey, currentWaypointKey)
      ? rawRouteEvaluation
      : null
  const setRouteEvaluation = useCallback(
    (res: RouteEvaluationResult | null, dtmKeyOverride?: string) => {
      const scopedDtmKey = dtmKeyOverride ?? selectedDtmKey
      if (onRouteEvaluationChange) {
        onRouteEvaluationChange(res, scopedDtmKey)
      } else {
        setLocalRouteEvaluation(res)
        setLocalRouteEvalMeta(
          res ? { regionId: activeRegionId, waypointKey: currentWaypointKey, dtmKey: scopedDtmKey } : null,
        )
      }
    },
    [onRouteEvaluationChange, activeRegionId, currentWaypointKey, selectedDtmKey],
  )
  const setEvalError = useCallback(
    (err: string | null) => {
      setLocalEvalError(err)
      onRouteEvaluationErrorChange?.(err)
    },
    [onRouteEvaluationErrorChange],
  )
  const [compareBusy, setCompareBusy] = useState(false)
  const [localCompareError, setLocalCompareError] = useState<string | null>(null)
  const [localComparisonResult, setLocalComparisonResult] = useState<RouteComparisonResult | null>(null)
  const [localComparisonMeta, setLocalComparisonMeta] = useState<RouteComparisonScopeMeta | null>(null)
  const rawComparisonResult = externalComparisonResult !== undefined ? externalComparisonResult : localComparisonResult
  const activeComparisonMeta = externalComparisonMeta !== undefined ? externalComparisonMeta : localComparisonMeta
  const compareError = externalComparisonError !== undefined ? externalComparisonError : localCompareError
  const comparisonResult =
    rawComparisonResult &&
    (!activeComparisonMeta || isComparisonScopedToContext(activeComparisonMeta, activeRegionId, selectedDtmKey))
      ? rawComparisonResult
      : null
  const setComparisonResult = useCallback(
    (res: RouteComparisonResult | null, dtmKeyOverride?: string) => {
      const scopedDtmKey = dtmKeyOverride ?? selectedDtmKey
      if (onComparisonResultChange) {
        onComparisonResultChange(res, scopedDtmKey)
      } else {
        setLocalComparisonResult(res)
        setLocalComparisonMeta(res ? { regionId: activeRegionId, dtmKey: scopedDtmKey } : null)
      }
    },
    [onComparisonResultChange, activeRegionId, selectedDtmKey],
  )
  const setCompareError = useCallback(
    (err: string | null) => {
      if (onComparisonErrorChange) onComparisonErrorChange(err)
      else setLocalCompareError(err)
    },
    [onComparisonErrorChange],
  )

  const [evaSpeedKmh, setEvaSpeedKmh] = useState('1.8')
  const [evaShiftHours, setEvaShiftHours] = useState('6.0')
  const [powerMarginPct, setPowerMarginPct] = useState('25')
  const [briefingCopied, setBriefingCopied] = useState(false)

  const [ephemTimestamp, setEphemTimestamp] = useState('')
  const [ephemBusy, setEphemBusy] = useState(false)
  const [localEphemError, setLocalEphemError] = useState<string | null>(null)
  const [targetQuery, setTargetQuery] = useState(DEFAULT_TARGET_FILTERS.query)
  const [targetObsFilter, setTargetObsFilter] = useState<ObservationFilter>(DEFAULT_TARGET_FILTERS.observationFilter)
  const [targetCategoryFilter, setTargetCategoryFilter] = useState<TargetCategory | 'all'>(DEFAULT_TARGET_FILTERS.targetCategory)
  const [targetEvidenceFilter, setTargetEvidenceFilter] = useState<EvidenceCategory | 'all'>(DEFAULT_TARGET_FILTERS.evidenceCategory)
  const [localEphemResult, setLocalEphemResult] = useState<MarsEphemerisResult | null>(null)
  const ephemResult = externalEphemResult !== undefined ? externalEphemResult : localEphemResult
  const ephemError = externalEphemError !== undefined ? externalEphemError : localEphemError
  const setEphemResult = useCallback(
    (res: MarsEphemerisResult | null) => {
      if (onEphemResultChange) onEphemResultChange(res)
      else setLocalEphemResult(res)
    },
    [onEphemResultChange],
  )
  const setEphemError = useCallback(
    (err: string | null) => {
      if (onEphemErrorChange) onEphemErrorChange(err)
      else setLocalEphemError(err)
    },
    [onEphemErrorChange],
  )
  const ephemAbortRef = useRef<AbortController | null>(null)
  const ephemSeqRef = useRef(createRequestSequence())

  const [horizonsTimestamp, setHorizonsTimestamp] = useState('')
  const [horizonsBusy, setHorizonsBusy] = useState(false)
  const [horizonsResult, setHorizonsResult] = useState<EarthMarsGeometryResult | null>(null)
  const [horizonsError, setHorizonsError] = useState<string | null>(null)
  const [horizonsStatusMsg, setHorizonsStatusMsg] = useState<string>('')
  const horizonsAbortRef = useRef<AbortController | null>(null)
  const horizonsSeqRef = useRef(createRequestSequence())

  const [solCurveMode, setSolCurveMode] = useState<SolCurveMode>(() => externalSolCurve?.mode ?? 'local_sol')
  const [solCurveBusy, setSolCurveBusy] = useState(false)
  const [localSolCurve, setLocalSolCurve] = useState<MarsSolCurveResult | null>(null)
  const [localSolCurveError, setLocalSolCurveError] = useState<string | null>(null)
  const [solCurveMeta, setSolCurveMeta] = useState<{
    regionId: MarsRegionId
    mode: SolCurveMode
    timestampInput: string
  } | null>(null)
  const solCurve = externalSolCurve !== undefined ? externalSolCurve : localSolCurve
  const solCurveError = externalSolCurveError !== undefined ? externalSolCurveError : localSolCurveError
  const setSolCurve = useCallback(
    (res: MarsSolCurveResult | null) => {
      if (onSolCurveChange) onSolCurveChange(res)
      else setLocalSolCurve(res)
    },
    [onSolCurveChange],
  )
  const setSolCurveError = useCallback(
    (err: string | null) => {
      if (onSolCurveErrorChange) onSolCurveErrorChange(err)
      else setLocalSolCurveError(err)
    },
    [onSolCurveErrorChange],
  )
  const solCurveAbortRef = useRef<AbortController | null>(null)
  const solCurveSeqRef = useRef(createRequestSequence())

  const summary = useMemo(() => summarizeMarsRoute(waypoints), [waypoints])

  const evaSimulation = useMemo(
    () =>
      resolveEvaDistanceModel({
        waypointCount: waypoints.length,
        speedKmh: evaSpeedKmh,
        shiftHours: evaShiftHours,
        reservePct: powerMarginPct,
        slopeConcernDeg,
        routeEvaluation,
        evalMeta: activeRouteEvalMeta,
        regionId: activeRegionId,
        dtmKey: selectedDtmKey,
        waypointKey: currentWaypointKey,
      }),
    [
      waypoints.length,
      evaSpeedKmh,
      evaShiftHours,
      powerMarginPct,
      slopeConcernDeg,
      routeEvaluation,
      activeRouteEvalMeta,
      activeRegionId,
      selectedDtmKey,
      currentWaypointKey,
    ],
  )

  const evalSeqRef = useRef(createRequestSequence())
  const compareSeqRef = useRef(createRequestSequence())
  const evalAbortRef = useRef<AbortController | null>(null)
  const compareAbortRef = useRef<AbortController | null>(null)

  const invalidatePendingRequests = useCallback(() => {
    evalSeqRef.current.invalidate()
    compareSeqRef.current.invalidate()
    evalAbortRef.current?.abort()
    evalAbortRef.current = null
    compareAbortRef.current?.abort()
    compareAbortRef.current = null
    ephemSeqRef.current.invalidate()
    ephemAbortRef.current?.abort()
    ephemAbortRef.current = null
    solCurveSeqRef.current.invalidate()
    solCurveAbortRef.current?.abort()
    solCurveAbortRef.current = null
    setEvalBusy(false)
    setCompareBusy(false)
    setEphemBusy(false)
    setSolCurveBusy(false)
  }, [])

  useEffect(() => {
    return () => invalidatePendingRequests()
  }, [invalidatePendingRequests])

  // Abort any in-flight Horizons request on unmount without invalidating it on region switches.
  useEffect(() => {
    return () => {
      horizonsSeqRef.current.invalidate()
      horizonsAbortRef.current?.abort()
      horizonsAbortRef.current = null
    }
  }, [])

  const availableDtms = useMemo(
    () => [activeRegion.primaryDtm, ...(activeRegion.alternateDtms ?? [])],
    [activeRegion.primaryDtm, activeRegion.alternateDtms],
  )
  const selectedDtm = useMemo(() => {
    if (selectedDtmKey === 'auto') return null
    return availableDtms.find((d) => d.itemId === selectedDtmKey) ?? activeRegion.primaryDtm
  }, [availableDtms, activeRegion.primaryDtm, selectedDtmKey])

  const scopedTerrainWindow = useMemo(
    () => getScopedTerrainWindow(latestTerrainWindow, activeRegion, selectedDtm),
    [latestTerrainWindow, activeRegion, selectedDtm],
  )

  const prevRegionIdRef = useRef<MarsRegionId>(activeRegionId)
  useEffect(() => {
    if (prevRegionIdRef.current === activeRegionId) return
    prevRegionIdRef.current = activeRegionId
    // External region switch (e.g. from Mars Map) invalidates in-flight and prior-region results.
    invalidatePendingRequests()
    setSelectedDtmKey('primary')
    setCoverage(null)
    setCoverageError(null)
    setRouteEvaluation(null)
    setEvalError(null)
    setComparisonResult(null)
    setCompareError(null)
    setEphemResult(null)
    setEphemError(null)
    setSolCurve(null)
    setSolCurveError(null)
    setSolCurveMeta(null)
    setTargetQuery(DEFAULT_TARGET_FILTERS.query)
    setTargetObsFilter(DEFAULT_TARGET_FILTERS.observationFilter)
    setTargetCategoryFilter(DEFAULT_TARGET_FILTERS.targetCategory)
    setTargetEvidenceFilter(DEFAULT_TARGET_FILTERS.evidenceCategory)
    setLatInput(activeRegion.center.latDeg.toFixed(4))
    setLonInput(activeRegion.center.lonDeg.toFixed(4))
  }, [
    activeRegionId,
    activeRegion.center.latDeg,
    activeRegion.center.lonDeg,
    invalidatePendingRequests,
    setRouteEvaluation,
    setEvalError,
    setEphemResult,
    setEphemError,
    setSolCurve,
    setSolCurveError,
  ])

  function handleRegionSwitch(nextId: MarsRegionId) {
    invalidatePendingRequests()
    const nextRegion = getMarsRegionById(nextId)
    onChangeWaypoints([])
    onSelectRegion(nextId)
    setSelectedDtmKey('primary')
    setLatInput(nextRegion.center.latDeg.toFixed(4))
    setLonInput(nextRegion.center.lonDeg.toFixed(4))
    setCoverage(null)
    setCoverageError(null)
    setRouteEvaluation(null)
    setEvalError(null)
    setComparisonResult(null)
    setCompareError(null)
    setTargetQuery(DEFAULT_TARGET_FILTERS.query)
    setTargetObsFilter(DEFAULT_TARGET_FILTERS.observationFilter)
    setTargetCategoryFilter(DEFAULT_TARGET_FILTERS.targetCategory)
    setTargetEvidenceFilter(DEFAULT_TARGET_FILTERS.evidenceCategory)
  }

  function addManualWaypoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setInputError(null)
    const latDeg = Number(latInput)
    const lonDeg = Number(lonInput)
    if (!Number.isFinite(latDeg) || latDeg < -90 || latDeg > 90) {
      setInputError('Latitude must be between -90° and +90°.')
      return
    }
    if (!Number.isFinite(lonDeg) || lonDeg < -180 || lonDeg > 180) {
      setInputError('East longitude must be between -180° and +180°.')
      return
    }
    const next: RouteWaypoint = {
      id: `wp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: labelInput.trim() || `WP-${String(waypoints.length + 1).padStart(2, '0')}`,
      latDeg,
      lonDeg,
    }
    onChangeWaypoints([...waypoints, next])
    setRouteEvaluation(null)
    setLabelInput('')
  }

  function addScienceTargetToMarswalk(target: ScienceTarget) {
    const next: RouteWaypoint = {
      id: `target-${target.id}-${Date.now()}`,
      label: target.name.split('(')[0].trim().slice(0, 42),
      latDeg: target.latDeg,
      lonDeg: target.lonDeg,
      targetId: target.id,
    }
    onChangeWaypoints([...waypoints, next])
    setRouteEvaluation(null)
  }

  function moveWaypoint(index: number, delta: -1 | 1) {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= waypoints.length) return
    const copy = [...waypoints]
    const [removed] = copy.splice(index, 1)
    copy.splice(nextIdx, 0, removed)
    onChangeWaypoints(copy)
    setRouteEvaluation(null)
  }

  function loadAlternative(altIndex: number) {
    const alt = activeRegion.routeAlternatives[altIndex]
    if (!alt) return
    setCoverage(null)
    setCoverageError(null)
    setRouteEvaluation(null)
    setEvalError(null)
    onChangeWaypoints(
      alt.waypoints.map((wp, idx) => ({
        id: `${alt.id}-${idx}`,
        label: wp.label,
        latDeg: wp.latDeg,
        lonDeg: wp.lonDeg,
        targetId: wp.targetId,
      })),
    )
  }

  async function checkStacCoverage() {
    if (!summary.bbox) return
    if (summary.crossesAntimeridian) {
      setCoverageError('Antimeridian-crossing routes (±180° longitude) cannot be queried as a single STAC bounding box.')
      return
    }
    setCoverageBusy(true)
    setCoverageError(null)
    try {
      const bboxStr = summary.bbox.map((v) => v.toFixed(4)).join(',')
      const result = await discoverDatasets(bboxStr, 'all', 15)
      setCoverage(result)
    } catch (error) {
      setCoverageError(error instanceof Error ? error.message : 'STAC coverage check failed.')
    } finally {
      setCoverageBusy(false)
    }
  }

  async function runTerrainRouteEvaluation() {
    if (waypoints.length < 2) return
    evalAbortRef.current?.abort()
    const controller = new AbortController()
    evalAbortRef.current = controller
    const token = evalSeqRef.current.next()
    const requestDtmKey = selectedDtmKey
    setEvalBusy(true)
    setEvalError(null)
    setRouteEvaluation(null)
    try {
      const res = await evaluateRouteTerrain(
        {
          route_name: `${activeRegion.shortName} Active Marswalk`,
          waypoints: waypoints.map((w) => ({ label: w.label, lat_deg: w.latDeg, lon_deg: w.lonDeg })),
          dtm_item_id: selectedDtm ? selectedDtm.itemId : null,
          dtm_collection: normalizeCogCollection(selectedDtm ? selectedDtm.collection : activeRegion.primaryDtm.collection),
          auto_discover_dtm: selectedDtm === null,
          sample_interval_m: Math.max(10, Math.min(1000, Number(sampleIntervalM) || 120)),
          nominal_speed_kmh: evaSimulation.speed,
          slope_concern_deg: Math.max(2, Math.min(45, Number(slopeConcernDeg) || 15)),
          eva_shift_hours: evaSimulation.shift,
          reserve_pct: evaSimulation.reserve,
        },
        controller.signal,
      )
      if (!evalSeqRef.current.isLatest(token)) return
      setRouteEvaluation(res, requestDtmKey)
    } catch (error) {
      if (isAbortError(error) || !evalSeqRef.current.isLatest(token)) return
      setRouteEvaluation(null)
      setEvalError(error instanceof Error ? error.message : 'Terrain-informed route evaluation failed.')
    } finally {
      if (evalSeqRef.current.isLatest(token)) {
        evalAbortRef.current = null
        setEvalBusy(false)
      }
    }
  }

  async function runCompareAlternatives() {
    if (activeRegion.routeAlternatives.length < 2) return
    compareAbortRef.current?.abort()
    const controller = new AbortController()
    compareAbortRef.current = controller
    const token = compareSeqRef.current.next()
    const requestDtmKey = selectedDtmKey
    setCompareBusy(true)
    setCompareError(null)
    // Clear prior comparison immediately so a failed request never displays stale results as current.
    setComparisonResult(null)
    try {
      const payload = activeRegion.routeAlternatives.slice(0, 4).map((alt) => ({
        route_name: alt.name,
        waypoints: alt.waypoints.map((w) => ({ label: w.label, lat_deg: w.latDeg, lon_deg: w.lonDeg })),
        dtm_item_id: selectedDtm ? selectedDtm.itemId : null,
        dtm_collection: normalizeCogCollection(selectedDtm ? selectedDtm.collection : activeRegion.primaryDtm.collection),
        auto_discover_dtm: selectedDtm === null,
        sample_interval_m: Math.max(10, Math.min(1000, Number(sampleIntervalM) || 120)),
        nominal_speed_kmh: evaSimulation.speed,
        slope_concern_deg: Math.max(2, Math.min(45, Number(slopeConcernDeg) || 15)),
        eva_shift_hours: evaSimulation.shift,
        reserve_pct: evaSimulation.reserve,
      }))
      const res = await compareRouteAlternatives(payload, controller.signal)
      if (!compareSeqRef.current.isLatest(token)) return
      setComparisonResult(res, requestDtmKey)
    } catch (error) {
      if (isAbortError(error) || !compareSeqRef.current.isLatest(token)) return
      setComparisonResult(null)
      setCompareError(error instanceof Error ? error.message : 'Route comparison request failed.')
    } finally {
      if (compareSeqRef.current.isLatest(token)) {
        compareAbortRef.current = null
        setCompareBusy(false)
      }
    }
  }

  async function runMarsEphemeris() {
    ephemAbortRef.current?.abort()
    const controller = new AbortController()
    ephemAbortRef.current = controller
    const token = ephemSeqRef.current.next()
    setEphemBusy(true)
    setEphemError(null)
    try {
      const trimmedTs = ephemTimestamp.trim()
      const mars24Coord = preparePlanetodeticForMars24(
        createUnknownCoord({
          latDeg: activeRegion.center.latDeg,
          lonDeg: activeRegion.center.lonDeg,
          sourceId: `region_center:${activeRegion.id}`,
          sourceCrs: activeRegion.crsReference,
        }),
      )
      const res = await fetchMarsEphemeris(
        {
          timestampUtc: trimmedTs || undefined,
          coordinate: mars24Coord,
        },
        controller.signal,
      )
      if (!ephemSeqRef.current.isLatest(token) || controller.signal.aborted) return
      setEphemResult(res)
    } catch (cause) {
      if (isAbortError(cause) || !ephemSeqRef.current.isLatest(token)) return
      setEphemError(
        cause instanceof UnverifiedCoordinateConventionError
          ? `unavailable_unverified_convention: ${cause.message}`
          : cause instanceof Error
            ? cause.message
            : 'Mars24 ephemeris service could not be reached.',
      )
    } finally {
      if (ephemSeqRef.current.isLatest(token)) setEphemBusy(false)
    }
  }

  async function runHorizonsGeometry() {
    horizonsAbortRef.current?.abort()
    const controller = new AbortController()
    horizonsAbortRef.current = controller
    const token = horizonsSeqRef.current.next()
    setHorizonsBusy(true)
    setHorizonsError(null)
    setHorizonsStatusMsg('')
    try {
      const trimmedTs = horizonsTimestamp.trim()
      const res = await fetchEarthMarsGeometry(
        { timestampUtc: trimmedTs || undefined },
        controller.signal,
      )
      if (!horizonsSeqRef.current.isLatest(token) || controller.signal.aborted) return
      setHorizonsResult(res)
      setHorizonsStatusMsg(
        `JPL Horizons geometry loaded for ${res.epoch_utc} (${RETRIEVAL_STATE_LABELS[res.source_metadata.retrieval_state]}).`,
      )
    } catch (cause) {
      if (isAbortError(cause) || !horizonsSeqRef.current.isLatest(token)) return
      const msg = cause instanceof Error ? cause.message : 'JPL Horizons Earth–Mars geometry service could not be reached.'
      setHorizonsError(msg)
      setHorizonsStatusMsg('')
    } finally {
      if (horizonsSeqRef.current.isLatest(token)) {
        horizonsAbortRef.current = null
        setHorizonsBusy(false)
      }
    }
  }

  async function runMarsSolCurve(modeOverride?: SolCurveMode) {
    const requestedMode = modeOverride ?? solCurveMode
    solCurveAbortRef.current?.abort()
    const controller = new AbortController()
    solCurveAbortRef.current = controller
    const token = solCurveSeqRef.current.next()
    setSolCurveBusy(true)
    setSolCurveError(null)
    try {
      const trimmedTs = ephemTimestamp.trim()
      const mars24Coord = preparePlanetodeticForMars24(
        createUnknownCoord({
          latDeg: activeRegion.center.latDeg,
          lonDeg: activeRegion.center.lonDeg,
          sourceId: `region_center:${activeRegion.id}`,
          sourceCrs: activeRegion.crsReference,
        }),
      )
      const res = await fetchMarsSolCurve(
        {
          timestampUtc: trimmedTs || undefined,
          coordinate: mars24Coord,
          samples: 49,
          mode: requestedMode,
        },
        controller.signal,
      )
      if (!solCurveSeqRef.current.isLatest(token) || controller.signal.aborted) return
      setSolCurve(res)
      setSolCurveMeta({ regionId: activeRegionId, mode: requestedMode, timestampInput: trimmedTs })
    } catch (cause) {
      if (isAbortError(cause) || !solCurveSeqRef.current.isLatest(token)) return
      setSolCurve(null)
      setSolCurveMeta(null)
      setSolCurveError(
        cause instanceof UnverifiedCoordinateConventionError
          ? `unavailable_unverified_convention: ${cause.message}`
          : cause instanceof Error
            ? cause.message
            : 'Mars24 sol-curve request failed.',
      )
    } finally {
      if (solCurveSeqRef.current.isLatest(token)) setSolCurveBusy(false)
    }
  }

  const solCurveStale = Boolean(
    solCurve &&
      (solCurve.mode !== solCurveMode ||
        (solCurveMeta
          ? solCurveMeta.regionId !== activeRegionId || solCurveMeta.timestampInput !== ephemTimestamp.trim()
          : ephemTimestamp.trim().length > 0 && ephemTimestamp.trim() !== solCurve.reference_timestamp_utc)),
  )

  const ephemState = useMemo(
    () => formatEphemerisState({ loading: ephemBusy, error: ephemError, result: ephemResult }),
    [ephemBusy, ephemError, ephemResult],
  )

  const hiriseCount = coverage?.items.filter((i) => i.collection === 'mro_hirise_socet_dtms').length ?? 0
  const ctxCount = coverage?.items.filter((i) => i.collection === 'mro_ctx_controlled_usgs_dtms').length ?? 0
  const dataConfidenceLabel = useMemo(() => formatStacDataConfidenceLabel(coverage), [coverage])

  const distinctRouteDtms = useMemo(() => getDistinctEvaluationDtms(routeEvaluation), [routeEvaluation])

  const unifiedMissionContext = useMemo(
    () =>
      buildUnifiedMissionContext({
        region: activeRegion,
        waypoints,
        selectedScienceTarget: selectedScienceTarget ?? null,
        routeEvaluation,
        routeEvaluationError: evalError,
        routeEvaluationRegionId: activeRouteEvalMeta?.regionId ?? null,
        routeEvaluationWaypointKey: activeRouteEvalMeta?.waypointKey ?? null,
        routeEvaluationDtmKey: activeRouteEvalMeta?.dtmKey ?? null,
        activeDtmKey: selectedDtmKey,
        geologyResult: externalGeologyResult ?? null,
        geologyError: externalGeologyError ?? null,
        geologyRegionId: geologyRegionId ?? null,
        geologyCoord: geologyCoord ?? null,
        ephemResult,
        ephemError,
        ephemRegionId: ephemResult ? activeRegionId : null,
        solCurve,
        solCurveError,
        solCurveRegionId: solCurve ? (solCurveMeta?.regionId ?? activeRegionId) : null,
        solCurveStale,
        latestTerrainWindow: scopedTerrainWindow,
        latestProfile: latestProfile ?? null,
        selectedDtm,
        evaAssumptions: evaSimulation.briefingEvaAssumptions,
        apiStatus: {
          phase: connectivity.phase,
          targetApiBase: connectivity.targetApiBase,
          claudeEnabled: Boolean(connectivity.health?.ai?.enabled),
        },
      }),
    [
      activeRegion,
      waypoints,
      selectedScienceTarget,
      routeEvaluation,
      activeRouteEvalMeta,
      selectedDtmKey,
      evalError,
      externalGeologyResult,
      externalGeologyError,
      geologyRegionId,
      geologyCoord,
      ephemResult,
      ephemError,
      solCurve,
      solCurveError,
      solCurveMeta,
      solCurveStale,
      scopedTerrainWindow,
      latestProfile,
      selectedDtm,
      evaSimulation,
      slopeConcernDeg,
      connectivity.phase,
      connectivity.targetApiBase,
      connectivity.health?.ai?.enabled,
    ],
  )

  const briefingText = useMemo(
    () =>
      formatMissionBriefingMarkdown(unifiedMissionContext, {
        coverageSummaryLine: coverage
          ? `- STAC Corridor Check: ${coverage.items.length} catalogued DTMs (${hiriseCount} HiRISE, ${ctxCount} CTX) — ${dataConfidenceLabel}`
          : undefined,
        selectedDtmLine: getBriefingDtmLine(routeEvaluation, selectedDtm),
        environmentProfile: activeRegion.environmentProfile,
      }),
    [unifiedMissionContext, coverage, hiriseCount, ctxCount, dataConfidenceLabel, routeEvaluation, selectedDtm, activeRegion.environmentProfile],
  )

  async function copyBriefing() {
    try {
      await navigator.clipboard.writeText(briefingText)
      setBriefingCopied(true)
      window.setTimeout(() => setBriefingCopied(false), 2000)
    } catch {
      /* Clipboard optional. */
    }
  }

  function downloadFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="planner-page">
      <div className="planner-titlebar">
        <button type="button" className="back-link" onClick={onBack}>
          ← <span>Mission overview</span>
        </button>
        <span className="status-pill-warn">ELLIPSOID GEODESY · TERRAIN-INFORMED PLANNER</span>
      </div>

      <div className="planner-heading">
        <div>
          <span className="eyebrow warm">
            <span className="eyebrow-line" />
            MISSION ROUTE PLANNER &amp; SURFACE CONSTRAINTS
          </span>
          <h1>
            Plan terrain-evaluated Marswalks<span className="title-period">.</span>
          </h1>
          <p>
            Select a Mars exploration region, compose routes from observed science targets, evaluate legs against real
            USGS COG elevation pixels, compare route alternatives transparently, and export a reproducible mission
            briefing.
          </p>
        </div>
        <div className="planner-top-actions">
          <button type="button" className="secondary-action" onClick={() => onViewRouteOnGlobe(coverage)}>
            Inspect on 3D Mars globe ↗
          </button>
          <button
            type="button"
            className="reset-route"
            disabled={waypoints.length === 0}
            onClick={() => {
              onChangeWaypoints([])
              setCoverage(null)
              setRouteEvaluation(null)
            }}
          >
            Clear route
          </button>
        </div>
      </div>

      {/* Shared Multi-Region Selector */}
      <section className="planner-card region-bar-card" aria-label="Mission region selection">
        <div className="control-head">
          <div>
            <span className="eyebrow warm">ACTIVE MISSION REGION · {activeRegion.role}</span>
            <h2 className="panel-subtitle" style={{ marginTop: 4 }}>{activeRegion.name}</h2>
          </div>
          <span className="live-pill">{activeRegion.primaryDtm.itemId}</span>
        </div>
        <div className="layer-switch" style={{ marginTop: 8 }} role="group" aria-label="Switch planner region">
          {ORDERED_MARS_REGIONS.map((region) => (
            <button
              key={region.id}
              type="button"
              className={activeRegionId === region.id ? 'selected' : ''}
              aria-pressed={activeRegionId === region.id}
              onClick={() => handleRegionSwitch(region.id)}
            >
              {region.shortName}
            </button>
          ))}
        </div>
        <small style={{ display: 'block', marginTop: 8, color: 'var(--muted)', fontSize: 12 }}>
          {activeRegion.subtitle} · Extent {activeRegion.extentLabel} · {activeRegion.crsReference}
        </small>
      </section>

      {/* P1.1 Regional Science Targets + Waypoint Composer */}
      <div className="planner-grid" style={{ marginTop: 16 }}>
        <section className="planner-card" aria-labelledby="route-builder-title">
          <div className="control-head">
            <span className="eyebrow" id="route-builder-title">
              MARSWALK WAYPOINTS &amp; ALTERNATIVES
            </span>
            <span className="live-pill">{waypoints.length} WAYPOINTS</span>
          </div>

          <div className="preset-strip" role="group" aria-label="Candidate route alternatives">
            {activeRegion.routeAlternatives.map((alt, idx) => (
              <button key={alt.id} type="button" className="preset-chip" onClick={() => loadAlternative(idx)}>
                <strong>{alt.name}</strong>
                <small>{alt.summary}</small>
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <button
              type="button"
              className="secondary-action"
              disabled={compareBusy || activeRegion.routeAlternatives.length < 2}
              onClick={runCompareAlternatives}
            >
              {compareBusy ? 'Comparing alternatives on DTM…' : `Compare ${activeRegion.shortName} Route A vs B`}
            </button>
          </div>
          {compareError && (
            <p className="assistant-error" role="alert">
              {compareError}
            </p>
          )}

          <form className="waypoint-form" onSubmit={addManualWaypoint}>
            <label>
              Label
              <input
                type="text"
                maxLength={40}
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Site name"
              />
            </label>
            <label>
              Lat (°N)
              <input
                type="number"
                step="any"
                min="-90"
                max="90"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                required
              />
            </label>
            <label>
              Lon (°E)
              <input
                type="number"
                step="any"
                min="-180"
                max="180"
                value={lonInput}
                onChange={(e) => setLonInput(e.target.value)}
                required
              />
            </label>
            <button type="submit">Add waypoint</button>
          </form>
          {inputError && (
            <p className="assistant-error" role="alert">
              {inputError}
            </p>
          )}

          {waypoints.length === 0 ? (
            <p className="empty-planner">
              No waypoints placed yet. Load Route A or Route B above, add a science target below, or enter coordinates.
            </p>
          ) : (
            <div className="planner-waypoint-list">
              {waypoints.map((wp, idx) => (
                <div className="planner-waypoint-row" key={wp.id}>
                  <span className="wp-idx">{String(idx + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{wp.label}</strong>
                    <small>
                      {wp.latDeg.toFixed(4)}° N, {wp.lonDeg.toFixed(4)}° E
                    </small>
                  </div>
                  <div className="wp-row-controls">
                    <button
                      type="button"
                      aria-label={`Move ${wp.label} up`}
                      disabled={idx === 0}
                      onClick={() => moveWaypoint(idx, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${wp.label} down`}
                      disabled={idx === waypoints.length - 1}
                      onClick={() => moveWaypoint(idx, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${wp.label}`}
                      onClick={() => {
                        onChangeWaypoints(waypoints.filter((item) => item.id !== wp.id))
                        setRouteEvaluation(null)
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Region Science Targets Catalogue (P1.1 + P3-P0.3) */}
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="eyebrow">SCIENCE TARGETS · {activeRegion.shortName.toUpperCase()}</span>
              {selectedScienceTarget && onClearScienceTarget && (
                <button
                  type="button"
                  className="secondary-action"
                  style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                  onClick={onClearScienceTarget}
                >
                  Clear selection
                </button>
              )}
            </div>
            <div className="target-filter-bar" role="search" aria-label="Filter planner science targets">
              <input
                type="search"
                className="target-filter-input"
                placeholder="Search regional science targets…"
                value={targetQuery}
                onChange={(e) => setTargetQuery(e.target.value)}
                aria-label="Search planner science targets"
              />
              <div className="target-filter-row">
                <select
                  className="target-filter-select"
                  value={targetObsFilter}
                  onChange={(e) => setTargetObsFilter(e.target.value as ObservationFilter)}
                  aria-label="Filter planner targets by status"
                >
                  <option value="all">All status</option>
                  <option value="observed">Observed in DTM/mosaic</option>
                  <option value="candidate">Candidate only</option>
                  <option value="in_route">In active route</option>
                </select>
                <select
                  className="target-filter-select"
                  value={targetCategoryFilter}
                  onChange={(e) => setTargetCategoryFilter(e.target.value as TargetCategory | 'all')}
                  aria-label="Filter planner targets by category"
                >
                  <option value="all">All categories</option>
                  {(Object.keys(TARGET_CATEGORY_LABELS) as TargetCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {TARGET_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
                <select
                  className="target-filter-select"
                  value={targetEvidenceFilter}
                  onChange={(e) => setTargetEvidenceFilter(e.target.value as EvidenceCategory | 'all')}
                  aria-label="Filter planner targets by evidence category"
                >
                  <option value="all">All evidence types</option>
                  {(Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {EVIDENCE_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="target-cards-list">
              {(() => {
                const filtered = filterScienceTargets(
                  activeRegion.scienceTargets,
                  {
                    query: targetQuery,
                    observationFilter: targetObsFilter,
                    targetCategory: targetCategoryFilter,
                    evidenceCategory: targetEvidenceFilter,
                  },
                  waypoints,
                )
                if (filtered.length === 0) {
                  return (
                    <p className="planner-limitation-note">
                      No science targets match the active filter criteria.
                    </p>
                  )
                }
                return filtered.map((target) => {
                  const isObserved = target.observationStatus === 'observed_in_dtm_or_mosaic'
                  const routeOutcome = computeTargetDistanceOutcome(target, waypoints)
                  const routeRel = routeOutcome.status === 'ok' ? routeOutcome.result : null
                  return (
                    <article
                      className={`science-target-card ${selectedScienceTarget?.id === target.id ? 'is-selected' : ''}`}
                      key={target.id}
                    >
                      <div className="science-target-head">
                        <div>
                          <strong>{target.name}</strong>
                          <small>
                            {TARGET_CATEGORY_LABELS[target.evidence.targetCategory]} ·{' '}
                            {EVIDENCE_CATEGORY_LABELS[target.evidence.evidenceCategory]}
                          </small>
                        </div>
                        <span className={isObserved ? 'tag-doc' : 'tag-illustrative'}>
                          {isObserved ? '● OBSERVED' : '◇ CANDIDATE'}
                        </span>
                      </div>
                      <div className="target-meta-row">
                        {routeOutcome.status === 'unavailable_unverified_convention' ? (
                          <span className="target-pill">{DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}</span>
                        ) : routeRel?.inActiveRoute ? (
                          <span className="target-pill in-route">In active route</span>
                        ) : routeRel ? (
                          <span className="target-pill">
                            Nearby · {formatTargetDistance(routeRel.nearestWaypoint.distanceMeters)} to WP
                            {routeRel.nearestWaypoint.waypointIndex + 1}
                          </span>
                        ) : null}
                        <span className="target-pill">Date unverified</span>
                      </div>
                      <p>{target.scientificObjective}</p>
                      <small>
                        {target.latDeg.toFixed(4)}°, {target.lonDeg.toFixed(4)}° · {target.provenanceNote}
                      </small>
                      <div className="science-target-foot">
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {onInspectScienceTarget && (
                            <button
                              type="button"
                              className="secondary-action"
                              onClick={() => onInspectScienceTarget(target)}
                            >
                              Inspect evidence
                            </button>
                          )}
                          <button
                            type="button"
                            className="secondary-action"
                            onClick={() => addScienceTargetToMarswalk(target)}
                          >
                            + Add to Marswalk
                          </button>
                        </div>
                        <a href={target.sourceUrl} target="_blank" rel="noreferrer">
                          Source ↗
                        </a>
                      </div>
                    </article>
                  )
                })
              })()}
            </div>
          </div>
        </section>

        {/* P0.3 Geodesy + Real Terrain-Informed Route Evaluation */}
        <section className="planner-card" aria-labelledby="route-metrics-title">
          <div className="control-head">
            <span className="eyebrow" id="route-metrics-title">
              TERRAIN-INFORMED MARSWALK EVALUATION
            </span>
            <span className="live-pill">MARS 2000 · VINCENTY + COG</span>
          </div>

          <div className="route-kpi-grid">
            <div>
              <span>Total traverse{!routeEvaluation ? ' (unverified preview)' : ''}</span>
              <strong>{formatDistance(summary.totalDistanceMeters)}</strong>
            </div>
            <div>
              <span>Direct geodesic{!routeEvaluation ? ' (unverified preview)' : ''}</span>
              <strong>{formatDistance(summary.directDistanceMeters)}</strong>
            </div>
            <div>
              <span>Tortuosity ratio{!routeEvaluation ? ' (unverified preview)' : ''}</span>
              <strong>{summary.tortuosityRatio !== null ? summary.tortuosityRatio.toFixed(3) : '—'}</strong>
            </div>
            <div>
              <span>STAC metadata status</span>
              <strong>{dataConfidenceLabel}</strong>
            </div>
          </div>

          {/* Real COG Route Evaluation Controls */}
          <div className="route-eval-controls">
            <label className="eval-dtm-select-label">
              <span>DTM evaluation source (sent identically to API)</span>
              <select
                className="eval-dtm-select"
                value={selectedDtmKey === 'primary' ? activeRegion.primaryDtm.itemId : selectedDtmKey}
                onChange={(e) => {
                  invalidatePendingRequests()
                  const val = e.target.value
                  setSelectedDtmKey(val === activeRegion.primaryDtm.itemId ? 'primary' : val)
                  setRouteEvaluation(null)
                  setEvalError(null)
                  setComparisonResult(null)
                  setCompareError(null)
                }}
              >
                {availableDtms.map((dtm, idx) => (
                  <option key={dtm.itemId} value={dtm.itemId}>
                    {idx === 0 ? 'Primary · ' : 'Alt · '}
                    {dtm.itemId} ({dtm.collection === 'mro_ctx_controlled_usgs_dtms' ? 'CTX' : 'HiRISE'} {dtm.resolutionLabel})
                  </option>
                ))}
                <option value="auto">Auto-discover intersecting DTM via USGS STAC</option>
              </select>
              {selectedDtm?.note && <small className="eval-dtm-note">{selectedDtm.note}</small>}
              {selectedDtm && (
                <small className="eval-dtm-note">
                  Datum: {selectedDtm.verticalReference}
                </small>
              )}
            </label>
            <div className="eval-inputs-row">
              <label>
                Sample interval (m)
                <input
                  type="number"
                  min="10"
                  max="1000"
                  step="10"
                  value={sampleIntervalM}
                  onChange={(e) => setSampleIntervalM(e.target.value)}
                />
              </label>
              <label>
                Slope concern (°)
                <input
                  type="number"
                  min="2"
                  max="45"
                  step="1"
                  value={slopeConcernDeg}
                  onChange={(e) => setSlopeConcernDeg(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary-action"
                disabled={waypoints.length < 2 || evalBusy}
                onClick={runTerrainRouteEvaluation}
              >
                {evalBusy ? 'Sampling USGS COG…' : 'Evaluate route on real DTM'}
              </button>
            </div>
            <div className="coverage-check-bar" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="secondary-action"
                disabled={!summary.bbox || coverageBusy}
                onClick={checkStacCoverage}
              >
                {coverageBusy ? 'Querying USGS STAC…' : 'Check STAC corridor footprints'}
              </button>
            </div>
          </div>

          {evalError && (
            <p className="assistant-error" role="alert" style={{ marginTop: 10 }}>
              {evalError}
            </p>
          )}
          {coverageError && (
            <p className="assistant-error" role="alert" style={{ marginTop: 10 }}>
              {coverageError}
            </p>
          )}

          {coverage && (
            <div className="coverage-summary">
              <p>
                <strong>{coverage.items.length}</strong> catalogued DTM product{coverage.items.length === 1 ? '' : 's'}{' '}
                intersect the axis-aligned route bounding box ({hiriseCount} HiRISE, {ctxCount} CTX; bbox check ≠ exact
                corridor verification).
              </p>
              {coverage.collections.some((c) => c.status === 'unavailable') && (
                <small>
                  Partial result: unavailable collection(s) —{' '}
                  {coverage.collections
                    .filter((c) => c.status === 'unavailable')
                    .map((c) => c.collection)
                    .join(', ')}
                  .
                </small>
              )}
              {coverage.collections.some((c) => c.status === 'ok' && c.matched != null && c.matched > c.returned) && (
                <small>
                  Truncated STAC search:{' '}
                  {coverage.collections
                    .filter((c) => c.status === 'ok' && c.matched != null && c.matched > c.returned)
                    .map((c) => `${c.collection} (${c.returned}/${c.matched})`)
                    .join(', ')}
                  .
                </small>
              )}
              <small>{coverage.coverage_note}</small>
            </div>
          )}

          {routeEvaluation && (
            <div className="route-eval-results" aria-live="polite">
              <div className="eval-status-banner">
                <span className={`eval-status-badge tone-${classificationTone(routeEvaluation.overall_classification)}`}>
                  {routeEvaluation.overall_classification}
                </span>
                <small>
                  DTM:{' '}
                  <strong>
                    {distinctRouteDtms.length > 1
                      ? `Multiple DTMs (${distinctRouteDtms.length} — see legs)`
                      : routeEvaluation.dtm_used?.item_id ?? 'None found'}
                  </strong>
                  {distinctRouteDtms.length <= 1 && routeEvaluation.dtm_used?.resolution_m
                    ? ` (~${routeEvaluation.dtm_used.resolution_m} m posting${
                        (routeEvaluation.dtm_used.overview_factor_used ?? 1) > 1
                          ? `, ${routeEvaluation.dtm_used.overview_factor_used}× COG overview`
                          : ''
                      })`
                    : ''}{' '}
                  · Sampled valid pixels: <strong>{(routeEvaluation.coverage_fraction * 100).toFixed(1)}%</strong> (
                  {routeEvaluation.cost_breakdown.measured_terrain.valid_samples ?? 0}/
                  {routeEvaluation.cost_breakdown.measured_terrain.requested_samples ?? 0} pts; ≠ STAC footprint
                  intersection or continuous corridor coverage) · {routeEvaluation.processing_ms.toFixed(0)} ms
                </small>
              </div>

              <RouteElevationChart evaluation={routeEvaluation} />

              {routeEvaluation.route_totals_comparable === false && routeEvaluation.non_comparable_reason && (
                <div className="evidence-callout concern" role="note" aria-label="Route aggregate comparability notice">
                  <strong>Route-level elevation totals unavailable / non-comparable</strong>
                  <span>{routeEvaluation.non_comparable_reason}</span>
                </div>
              )}

              {(routeEvaluation.dataset_transitions ?? []).length > 0 && (
                <div className="evidence-callout" role="note" aria-label="Dataset transitions along route">
                  <strong>Dataset transitions detected ({routeEvaluation.dataset_transitions!.length})</strong>
                  {routeEvaluation.dataset_transitions!.map((tr, i) => (
                    <span key={i}>
                      Leg {tr.between_legs[0]} → {tr.between_legs[1]}:{' '}
                      <code>{tr.from_item_id ?? 'None'}</code> ({tr.from_resolution_m != null ? `~${tr.from_resolution_m} m` : 'N/A'}) →{' '}
                      <code>{tr.to_item_id ?? 'None'}</code> ({tr.to_resolution_m != null ? `~${tr.to_resolution_m} m` : 'N/A'}) — {tr.note}
                    </span>
                  ))}
                </div>
              )}

              <div className="legs-table-wrap legs-eval-wrap">
                <table className="legs-table legs-eval-table">
                  <thead>
                    <tr>
                      <th>Leg &amp; DTM Source</th>
                      <th>Dist</th>
                      <th>Cov / Segments</th>
                      <th>Gain / Loss</th>
                      <th>Max Slope</th>
                      <th>RMS</th>
                      <th>Classification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {routeEvaluation.legs.map((leg) => (
                      <tr key={leg.leg_index}>
                        <td data-label="Leg & DTM Source">
                          <div>
                            {leg.from_label} → {leg.to_label}
                          </div>
                          <span className="leg-dtm-meta">{formatLegDtmLabel(leg)}</span>
                        </td>
                        <td data-label="Dist">{formatDistance(leg.distance_m)}</td>
                        <td data-label="Cov / Segments">
                          {(() => {
                            const cov = formatLegCoverageBreakdown(leg)
                            return (
                              <>
                                <div>{cov.validLine}</div>
                                <span className="leg-dtm-meta">{cov.footprintLine}</span>
                                <span className="leg-seg-meta">{cov.gapLine}</span>
                              </>
                            )
                          })()}
                        </td>
                        <td data-label="Gain / Loss">
                          {leg.elevation_gain_m != null
                            ? `+${leg.elevation_gain_m.toFixed(0)} / -${leg.elevation_loss_m?.toFixed(0) ?? 'N/A'} m`
                            : 'N/A'}
                        </td>
                        <td data-label="Max Slope">{leg.max_slope_deg != null ? `${leg.max_slope_deg.toFixed(1)}°` : 'N/A'}</td>
                        <td data-label="RMS">{leg.roughness_rms_m != null ? `${leg.roughness_rms_m.toFixed(1)} m` : 'N/A'}</td>
                        <td data-label="Classification">
                          <span className={`eval-mini-pill tone-${classificationTone(leg.classification)}`}>
                            {leg.classification}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Transparent Explainable Cost Breakdown (P0.3 + P2-A3) */}
              <div className="cost-breakdown-grid">
                <div>
                  <strong>1. Measured &amp; Derived Attributes</strong>
                  <small>
                    Valid samples: {routeEvaluation.cost_breakdown.measured_terrain.valid_samples ?? 0} /{' '}
                    {routeEvaluation.cost_breakdown.measured_terrain.requested_samples ?? 0} · NoData:{' '}
                    {routeEvaluation.cost_breakdown.measured_terrain.nodata_samples ?? 0} · Out of bounds:{' '}
                    {routeEvaluation.cost_breakdown.measured_terrain.out_of_coverage_samples ?? 0}
                  </small>
                  <small>
                    Effort status:{' '}
                    <span className={routeEvaluation.effort_status === 'measured_terrain_adjusted' ? 'eval-mini-pill tone-ok' : 'eval-mini-pill tone-warn'}>
                      {formatEffortStatusLabel(routeEvaluation.effort_status)}
                    </span>
                  </small>
                  <small>
                    Slope impedance:{' '}
                    {routeEvaluation.cost_breakdown.derived_terrain.slope_impedance_multiplier != null
                      ? `×${routeEvaluation.cost_breakdown.derived_terrain.slope_impedance_multiplier}`
                      : 'N/A'}{' '}
                    · Measured effort index:{' '}
                    <strong>
                      {formatMeasuredEffortDisplay(
                        routeEvaluation.measured_terrain_effort_index ??
                          routeEvaluation.cost_breakdown.derived_terrain.terrain_effort_index,
                      )}
                    </strong>
                  </small>
                </div>
                <div>
                  <strong>2. Assumptions &amp; Uncertainty</strong>
                  <small>{routeEvaluation.cost_breakdown.uncertainty.posting_smoothing_note}</small>
                  {routeEvaluation.cost_breakdown.uncertainty.incomplete_coverage_warning && (
                    <small style={{ color: 'var(--amber)' }}>
                      {routeEvaluation.cost_breakdown.uncertainty.incomplete_coverage_warning}
                    </small>
                  )}
                </div>
                <div>
                  <strong>3. Unavailable Evidence (Unverified)</strong>
                  <ul>
                    {routeEvaluation.cost_breakdown.unavailable_evidence.map((evItem, idx) => (
                      <li key={idx}>{evItem}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {((routeEvaluation.stac_candidate_stats ?? []).length > 0 ||
                (routeEvaluation.dtm_candidates_evaluated ?? []).length > 0 ||
                (routeEvaluation.dtm_cap_skipped_candidates ?? []).length > 0) && (
                <details className="evidence-details">
                  <summary>
                    STAC candidate transparency &amp; processing caps
                    {(routeEvaluation.stac_candidate_stats ?? []).some((s) => s.truncated) ? ' · TRUNCATED' : ''}
                  </summary>
                  <div className="evidence-details-body">
                    {(routeEvaluation.stac_candidate_stats ?? []).map((st) => (
                      <div key={st.collection}>
                        <span className={st.truncated ? 'eval-mini-pill tone-warn' : 'eval-mini-pill tone-muted'}>
                          {st.truncated ? 'TRUNCATED' : 'COMPLETE'}
                        </span>{' '}
                        {formatStacCandidateStatLine(st)}
                      </div>
                    ))}
                    {(routeEvaluation.dtm_cap_skipped_candidates ?? []).length > 0 && (
                      <div style={{ color: 'var(--amber)' }}>
                        Skipped due to automatic 2-COG cap: {(routeEvaluation.dtm_cap_skipped_candidates ?? []).join(', ')}
                      </div>
                    )}
                    {(routeEvaluation.dtm_candidates_evaluated ?? []).length > 0 && (
                      <div style={{ color: 'var(--faint)' }}>
                        Evaluated {routeEvaluation.dtm_candidates_evaluated!.length} candidate(s) deterministically
                        (truncated searches did not inspect every upstream product).
                      </div>
                    )}
                    <div style={{ color: 'var(--muted)' }}>
                      <strong>Selection policy (not scientific accuracy guarantees):</strong> Whole-route coherence
                      prefers a single HiRISE DTM only when its STAC footprint intersects ≥95% of every leg. Otherwise,
                      each leg selects from HiRISE ≥75%, then CTX ≥75%, then best available partial intersection,
                      capped at 2 distinct remote COGs per route. <strong>STAC footprint intersection</strong> measures
                      polygon overlap only and does not guarantee valid (non-NoData) elevation pixels.
                    </div>
                  </div>
                </details>
              )}
            </div>
          )}

          {summary.legs.length > 0 && !routeEvaluation && (
            <div className="legs-preview-section" role="region" aria-label="Unverified preview route legs">
              <p className="legs-preview-banner">{FALLBACK_LEGS_PREVIEW_NOTICE}</p>
              <div className="legs-table-wrap">
                <table className="legs-table" aria-label="Unverified preview route legs — coordinate convention unspecified">
                  <caption className="legs-table-caption">
                    Unverified preview — coordinate convention unspecified
                  </caption>
                  <thead>
                    <tr>
                      <th>Leg</th>
                      <th>Distance (unverified preview)</th>
                      <th>Initial Bearing (unverified preview)</th>
                      <th>Method (unverified preview)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.legs.map((leg, i) => (
                      <tr key={`leg-${i}`}>
                        <td>
                          {waypoints[i]?.label} → {waypoints[i + 1]?.label}
                        </td>
                        <td>{formatDistance(leg.distanceMeters)}</td>
                        <td>{leg.initialBearingDeg.toFixed(1)}°</td>
                        <td>{formatFallbackLegMethodLabel(leg.method)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="planner-limitation-note">
            <strong>Honesty boundary:</strong> DTM spacing (~1–20 m) never detects sub-pixel boulders or regolith
            bearing strength. Uncovered legs are marked Not Evaluated or Incomplete Terrain Evidence; no route score
            certifies crew safety.
          </p>
        </section>
      </div>

      {/* Candidate Route Comparison Table */}
      {comparisonResult && (
        <section className="survival-section" aria-label="Candidate route alternatives comparison">
          <div className="control-head">
            <div>
              <span className="eyebrow warm">MULTI-ROUTE ALTERNATIVES COMPARISON</span>
              <h2>{activeRegion.shortName} · Side-by-Side Traverse Tradeoffs</h2>
            </div>
            <span className="live-pill">{comparisonResult.comparisons.length} ROUTES COMPARED</span>
          </div>
          <div className="legs-table-wrap comparison-table-wrap">
            <table className="legs-table comparison-table">
              <thead>
                <tr>
                  <th>Alternative</th>
                  <th>DTM Evaluated</th>
                  <th>Dist</th>
                  <th>Sampled Valid Pixels</th>
                  <th>Elev Gain</th>
                  <th>Peak Slope</th>
                  <th>Effort Index</th>
                  <th>Est. EVA</th>
                  <th>Classification</th>
                  <th>Tradeoffs &amp; Missing Evidence</th>
                </tr>
              </thead>
              <tbody>
                {comparisonResult.comparisons.map((row, idx) => {
                  const rowEval = comparisonResult.evaluations[idx]
                  const rowDistinct = getDistinctEvaluationDtms(rowEval)
                  return (
                    <tr key={`${row.route_name}-${row.dtm_item_id ?? 'none'}`}>
                      <td data-label="Alternative"><strong>{row.route_name}</strong></td>
                      <td data-label="DTM Evaluated">
                        <small className="comparison-dtm-id">{formatComparisonDtmLabel(row, rowEval)}</small>
                        {rowDistinct.length > 1 && rowEval && (
                          <details className="evidence-details" style={{ marginTop: 4, padding: '4px 7px', fontSize: 10.5 }}>
                            <summary>View {rowDistinct.length} products</summary>
                            <div className="evidence-details-body">
                              {rowEval.legs.map((leg) => {
                                const cov = formatLegCoverageBreakdown(leg)
                                return (
                                  <div key={leg.leg_index}>
                                    <strong>Leg {leg.leg_index}:</strong> {formatLegDtmLabel(leg)} · {cov.validLine} ·{' '}
                                    {cov.footprintLine} · {cov.gapLine}
                                  </div>
                                )
                              })}
                            </div>
                          </details>
                        )}
                      </td>
                      <td data-label="Dist">{formatDistance(row.total_distance_m)}</td>
                      <td data-label="Sampled Valid Pixels">{(row.coverage_fraction * 100).toFixed(1)}%</td>
                    <td data-label="Elev Gain">{row.elevation_gain_m != null ? `${row.elevation_gain_m.toFixed(0)} m` : 'N/A'}</td>
                    <td data-label="Peak Slope">{row.max_slope_deg != null ? `${row.max_slope_deg.toFixed(1)}°` : 'N/A'}</td>
                    <td data-label="Effort Index">{formatComparisonEffortDisplay(row)}</td>
                    <td data-label="Est. EVA">
                      {row.estimated_hours_with_contingency.toFixed(2)} h
                      {row.effort_status && row.effort_status !== 'measured_terrain_adjusted' ? (
                        <span className="leg-seg-meta">flat baseline</span>
                      ) : null}
                    </td>
                    <td data-label="Classification">
                      <span className={`eval-mini-pill tone-${classificationTone(row.overall_classification)}`}>
                        {row.overall_classification}
                      </span>
                    </td>
                    <td data-label="Tradeoffs & Missing Evidence">{row.tradeoff_notes.join(' ')}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <small style={{ color: 'var(--muted)' }}>{comparisonResult.methodology_note}</small>
        </section>
      )}

      {/* P1.2 Region-Aware Environmental Context & Mission Briefing */}
      <section className="survival-section" aria-labelledby="survival-title">
        <div className="control-head">
          <div>
            <span className="eyebrow" id="survival-title">
              ENVIRONMENTAL CONTEXT &amp; SURFACE CONSTRAINTS · {activeRegion.shortName.toUpperCase()}
            </span>
            <h2>Published climatology vs engineering assumptions</h2>
          </div>
          <span className="status-pill-warn">
            HOST RASTER: {connectivity.health?.raster?.status?.toUpperCase() ?? 'CHECKING / OFFLINE'}
          </span>
        </div>
        <p className="survival-intro">
          {activeRegion.environmentProfile.climateSummary} {activeRegion.environmentProfile.seasonAndSolarNote}{' '}
          <strong>No live astronaut telemetry or real-time Mars weather feed is connected.</strong>
        </p>

        <div className="survival-grid">
          {activeRegion.environmentProfile.factors.map((item) => {
            const prov = resolveEnvironmentalProvenance(activeRegion.id, item.parameter)
            return (
              <article className="survival-card" key={item.parameter}>
                <div className="survival-card-top">
                  <strong>{item.parameter}</strong>
                  <span className={item.classification === 'ENGINEERING ASSUMPTION' ? 'tag-illustrative' : 'tag-doc'}>
                    {item.classification}
                  </span>
                </div>
                <div className="survival-value">{item.value}</div>
                <p>{item.implication}</p>
                <small>
                  Provenance: <strong>{prov.label}</strong>
                  {prov.canonicalEvidenceCategory
                    ? ` (${EVIDENCE_CATEGORY_LABELS[prov.canonicalEvidenceCategory]})`
                    : ' (non-canonical reference)'}{' '}
                  · Source: {item.source}
                  {prov.provenanceClass === 'orbital_geometry_reference_range'
                    ? ' · Static orbital range only; instantaneous Mars24 Earth–Mars distance & light time remain unavailable (status: unavailable_not_computed).'
                    : ''}
                </small>
              </article>
            )
          })}
        </div>

        <div className="ephemeris-panel" aria-label="Mars24 solar time and season ephemeris">
          <div className="control-head">
            <div>
              <span className="eyebrow">NASA GISS MARS24 · DERIVED DETERMINISTIC CALCULATION</span>
              <h3>Mars solar time, season &amp; local Sun angle ({activeRegion.shortName})</h3>
            </div>
            <span className={ephemResult ? 'eval-mini-pill tone-ok' : 'eval-mini-pill tone-muted'}>
              {ephemResult ? 'DERIVED · NOT LIVE WEATHER' : 'ON DEMAND'}
            </span>
          </div>
          <div className="ephemeris-controls">
            <label>
              Optional UTC timestamp (ISO-8601 with Z; blank = current UTC)
              <input
                type="text"
                placeholder="2000-01-06T00:00:00Z"
                value={ephemTimestamp}
                onChange={(e) => setEphemTimestamp(e.target.value)}
              />
            </label>
            <button type="button" className="secondary-action" disabled={ephemBusy} onClick={() => void runMarsEphemeris()}>
              {ephemBusy ? 'Computing…' : 'Compute Mars24 ephemeris'}
            </button>
          </div>
          {ephemError && (
            <small style={{ color: 'var(--accent)' }} role="alert">
              {ephemState.headline}: {ephemState.detail}
            </small>
          )}
          {ephemResult && (
            <>
              <div className="ephemeris-grid">
                <div><span>Solar Longitude (Ls)</span><strong>{ephemResult.ls_deg.toFixed(3)}°</strong></div>
                <div><span>Martian Season</span><strong>{ephemResult.season_label}</strong></div>
                <div><span>Mars Sol Date / Sol</span><strong>{ephemResult.msd.toFixed(3)} · Sol {ephemResult.sol_number}</strong></div>
                <div><span>Declination (δs)</span><strong>{ephemResult.solar_declination_deg.toFixed(3)}°</strong></div>
                <div><span>MST (Prime Meridian)</span><strong>{ephemResult.mst_hms}</strong></div>
                <div><span>LMST (Local Mean)</span><strong>{ephemResult.lmst_hms}</strong></div>
                <div><span>LTST (Local True)</span><strong>{ephemResult.ltst_hms}</strong></div>
                <div>
                  <span>Local Sun Elev / Zenith</span>
                  <strong>
                    {ephemResult.solar_elevation_deg != null && ephemResult.solar_zenith_deg != null
                      ? `${ephemResult.solar_elevation_deg.toFixed(1)}° / ${ephemResult.solar_zenith_deg.toFixed(1)}°`
                      : 'N/A'}
                  </strong>
                </div>
              </div>
              <small style={{ color: 'var(--muted)', lineHeight: 1.5 }}>
                UTC {ephemResult.timestamp_utc} · {ephemResult.coordinate_convention} · {ephemResult.timestamp_assumption}{' '}
                <strong>Earth–Mars distance &amp; one-way light time: unavailable (not computed by Mars24).</strong>
              </small>
            </>
          )}
          <small style={{ color: 'var(--muted)', lineHeight: 1.5, display: 'block', marginTop: 8 }}>
            Origin: {SCIENTIFIC_ORIGIN_LABELS.model_derived} · Freshness: {FRESHNESS_CLASS_LABELS.not_applicable} · Retrieval: {RETRIEVAL_STATE_LABELS.local_computation} · Attribution: {MARS24_ATTRIBUTION_SUMMARY} · {MARS24_LICENSE_DISCLOSURE}
          </small>
          <SolElevationChart
            title={`1-Sol Solar Elevation Curve · ${activeRegion.shortName}`}
            curve={solCurve}
            loading={solCurveBusy}
            error={solCurveError}
            stale={solCurveStale}
            mode={solCurveMode}
            onModeChange={setSolCurveMode}
            onCompute={(nextMode) => void runMarsSolCurve(nextMode)}
          />
        </div>

        <div className="ephemeris-panel" aria-label="JPL Horizons geocentric Earth-Mars geometry">
          <div className="control-head">
            <div>
              <span className="eyebrow">NASA/JPL HORIZONS · GEOCENTRIC (500@399 → 499) · NOT TOPOCENTRIC</span>
              <h3>Earth–Mars apparent range &amp; one-way down-leg light-time</h3>
            </div>
            <span
              className={
                horizonsResult
                  ? horizonsResult.source_metadata.cache.is_stale_fallback
                    ? 'eval-mini-pill tone-warn'
                    : 'eval-mini-pill tone-ok'
                  : 'eval-mini-pill tone-muted'
              }
            >
              {horizonsResult
                ? horizonsResult.source_metadata.cache.is_stale_fallback
                  ? 'STALE CACHE FALLBACK'
                  : RETRIEVAL_STATE_LABELS[horizonsResult.source_metadata.retrieval_state].toUpperCase()
                : 'ON DEMAND'}
            </span>
          </div>
          <div className="ephemeris-controls">
            <label>
              Optional UTC timestamp (ISO-8601 with Z; blank = current minute UTC; policy window 1600-01-02 to 2599-12-31)
              <input
                type="text"
                placeholder="2026-12-29T12:00:00Z"
                value={horizonsTimestamp}
                onChange={(e) => setHorizonsTimestamp(e.target.value)}
              />
            </label>
            <button type="button" className="secondary-action" disabled={horizonsBusy} onClick={() => void runHorizonsGeometry()}>
              {horizonsBusy ? 'Querying…' : 'Fetch Earth–Mars geometry'}
            </button>
          </div>
          <span className="sr-only" aria-live="polite">
            {horizonsStatusMsg}
          </span>
          {horizonsError && (
            <small style={{ color: 'var(--accent)' }} role="alert">
              Horizons unavailable: {horizonsError}
            </small>
          )}
          {horizonsResult && (
            <>
              <div className="ephemeris-grid">
                <div><span>Apparent Range (AU)</span><strong>{horizonsResult.distance_au.toFixed(6)} AU</strong></div>
                <div><span>Apparent Range (km)</span><strong>{Math.round(horizonsResult.distance_km).toLocaleString()} km</strong></div>
                <div><span>Range-Rate (deldot)</span><strong>{horizonsResult.range_rate_km_s.toFixed(4)} km/s</strong></div>
                <div><span>1-Way Down-Leg LT</span><strong>{horizonsResult.one_way_light_time_min.toFixed(3)} min ({horizonsResult.one_way_light_time_s.toFixed(1)} s)</strong></div>
                <div><span>Round-Trip LT (symmetric approx.)</span><strong>{horizonsResult.round_trip_light_time_min_symmetric_approx.toFixed(3)} min</strong></div>
                <div><span>Epoch (UTC, floored min)</span><strong>{horizonsResult.epoch_utc}</strong></div>
              </div>
              <small style={{ color: 'var(--muted)', lineHeight: 1.5, display: 'block', marginTop: 8 }}>
                {horizonsResult.reference_description} {horizonsResult.round_trip_note} {horizonsResult.time_scale_note}
              </small>
              <small style={{ color: 'var(--muted)', lineHeight: 1.5, display: 'block', marginTop: 4 }}>
                Origin: {SCIENTIFIC_ORIGIN_LABELS[horizonsResult.source_metadata.scientific_origin]} · Freshness: {FRESHNESS_CLASS_LABELS[horizonsResult.source_metadata.freshness_class]} · Availability: {AVAILABILITY_STATUS_LABELS[horizonsResult.source_metadata.availability]} · Retrieval: {RETRIEVAL_STATE_LABELS[horizonsResult.source_metadata.retrieval_state]} · License: {LICENSE_VERIFICATION_LABELS[horizonsResult.source_metadata.license.verification_status]} · Source: {horizonsResult.source_metadata.attribution}
              </small>
            </>
          )}
        </div>

        {/* Mission Simulation / EVA Traverse Model */}
        <div className="eva-sim-box">
          <div className="control-head">
            <div>
              <span className="eyebrow">MISSION SIMULATION / EVA TRAVERSE MODEL</span>
              <h3>
                {routeEvaluation?.effort_status === 'measured_terrain_adjusted'
                  ? 'Terrain-adjusted EVA effort estimate'
                  : 'Illustrative flat-geodesic traverse duration & sol budget'}
              </h3>
            </div>
            <span className="tag-illustrative">
              {routeEvaluation ? formatEffortStatusLabel(routeEvaluation.effort_status).toUpperCase() : 'ILLUSTRATIVE MODEL · NOT VALIDATED'}
            </span>
          </div>
          <p>
            {evaSimulation.status === 'declared_convention_route_evaluation' && evaSimulation.distanceKm != null ? (
              <>
                Uses route-evaluated Mars 2000 geodesic distance ({evaSimulation.distanceKm.toFixed(2)} km, declared
                convention)
                {routeEvaluation?.cost_breakdown.derived_terrain.slope_impedance_multiplier != null
                  ? ` and live DTM slope/gain multipliers (×${routeEvaluation.cost_breakdown.derived_terrain.slope_impedance_multiplier})`
                  : ' with flat-geodesic assumption only (no comparable measured terrain impedance applied)'}{' '}
                and explicit crew planning assumptions below.
              </>
            ) : evaSimulation.status === 'unavailable_no_route' ? (
              'Add ≥2 waypoints and run a convention-declared route evaluation to estimate traverse duration.'
            ) : (
              `${DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}. Configure crew planning assumptions below; run a convention-declared route evaluation to estimate traverse duration.`
            )}
          </p>
          <div className="eva-inputs">
            <label>
              Nominal traverse speed (km/h)
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="20"
                value={evaSpeedKmh}
                onChange={(e) => setEvaSpeedKmh(e.target.value)}
              />
            </label>
            <label>
              EVA shift limit (hours / sol)
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="16"
                value={evaShiftHours}
                onChange={(e) => setEvaShiftHours(e.target.value)}
              />
            </label>
            <label>
              Contingency time / reserve margin (%)
              <input
                type="number"
                step="5"
                min="0"
                max="80"
                value={powerMarginPct}
                onChange={(e) => setPowerMarginPct(e.target.value)}
              />
            </label>
          </div>
          <div className="route-kpi-grid">
            <div>
              <span>Flat geodesic time</span>
              <strong>
                {evaSimulation.status === 'declared_convention_route_evaluation' && evaSimulation.rawHours != null
                  ? `${evaSimulation.rawHours.toFixed(2)} h`
                  : evaSimulation.status === 'unavailable_no_route'
                    ? 'Add ≥2 waypoints'
                    : 'Unavailable — convention unverified'}
              </strong>
            </div>
            <div>
              <span>
                {routeEvaluation?.cost_breakdown.derived_terrain.slope_impedance_multiplier != null
                  ? 'Terrain-adjusted + '
                  : routeEvaluation
                    ? 'Flat baseline + '
                    : 'With '}
                {evaSimulation.reserve}% contingency
              </span>
              <strong>
                {evaSimulation.status === 'declared_convention_route_evaluation' && evaSimulation.effectiveHours != null
                  ? `${evaSimulation.effectiveHours.toFixed(2)} h`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>Estimated EVA sols ({evaSimulation.shift} h/sol)</span>
              <strong>
                {evaSimulation.status === 'declared_convention_route_evaluation' && evaSimulation.solsRequired != null
                  ? `${evaSimulation.solsRequired} sol${evaSimulation.solsRequired === 1 ? '' : 's'}`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>Peak evaluated slope</span>
              <strong>
                {routeEvaluation?.cost_breakdown.measured_terrain.max_slope_deg != null
                  ? `${routeEvaluation.cost_breakdown.measured_terrain.max_slope_deg.toFixed(1)}° (route COG)`
                  : routeEvaluation?.route_totals_comparable === false
                    ? 'N/A (cross-DTM — see legs)'
                    : scopedTerrainWindow?.slope_distribution?.max_slope_deg != null
                      ? `${scopedTerrainWindow.slope_distribution.max_slope_deg.toFixed(1)}° (window sample)`
                      : 'Evaluate route or window'}
              </strong>
            </div>
          </div>
        </div>

        {/* Reproducible Mission Briefing Output & Export */}
        <div className="briefing-box">
          <div className="control-head">
            <div>
              <span className="eyebrow">MISSION BRIEFING OUTPUT · REPRODUCIBLE SNAPSHOT</span>
              <h3>Structured planning summary</h3>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="secondary-action" onClick={copyBriefing}>
                {briefingCopied ? 'Copied briefing ✓' : 'Copy Markdown'}
              </button>
              <button
                type="button"
                className="secondary-action"
                onClick={() => downloadFile(`marsight-briefing-${activeRegion.id}.md`, briefingText, 'text/markdown;charset=utf-8')}
              >
                Download .md
              </button>
              <button
                type="button"
                className="secondary-action"
                onClick={() =>
                  downloadFile(
                    `marsight-briefing-${activeRegion.id}.json`,
                    formatMissionBriefingJson(unifiedMissionContext, activeRegion.environmentProfile, waypoints),
                    'application/json;charset=utf-8',
                  )
                }
              >
                Export .json
              </button>
            </div>
          </div>
          <pre className="briefing-pre">{briefingText}</pre>
        </div>
      </section>
    </div>
  )
}
