import type { MarsRegionId } from '../shared/marsRegions'
import {
  computeCanonicalWaypointKey,
  isEvaluationScopedToContext,
  type WaypointIdentityInput,
} from './missionState.ts'
import type { LegEvaluation, RouteEvaluationResult } from './terrainApi'

export type SampleCoverageState = 'valid' | 'nodata' | 'out_of_coverage'
export type RouteOverlayStatus = 'empty' | 'unevaluated' | 'evaluated' | 'stale' | 'error'

export type CoverageWaypointInput = Omit<WaypointIdentityInput, 'label'> & {
  label?: string
}

export interface RouteCoverageSamplePoint {
  latDeg: number
  lonDeg: number
  distanceM: number
  elevationM: number | null
  inDtmBounds: boolean
  state: SampleCoverageState | 'unevaluated'
}

export interface RouteCoverageSpan {
  id: string
  state: SampleCoverageState | 'unevaluated'
  legIndex: number | null
  fromLabel: string | null
  toLabel: string | null
  coordinates: RouteCoverageSamplePoint[]
  sampleCount: number
  intervalCount: number
  startDistanceM: number | null
  endDistanceM: number | null
  approxSampleSpacingM: number | null
  dtmItemId: string | null
  dtmCollection: string | null
  dtmResolutionM: number | null
  overviewFactorUsed: number | null
  verticalReference: string | null
  stacItemUrl: string | null
  selectionMode: string | null
  footprintIntersectionFraction: number | null
  legValidSamples: number | null
  legNodataSamples: number | null
  legOobSamples: number | null
  legRequestedSamples: number | null
  uncertaintyNotes: string[]
  splitAtAntimeridian: boolean
}

export interface RouteGapMarker {
  id: string
  state: 'nodata' | 'out_of_coverage'
  isolated: boolean
  legIndex: number
  fromLabel: string
  toLabel: string
  latDeg: number
  lonDeg: number
  distanceM: number
  approxSampleSpacingM: number | null
  dtmItemId: string | null
  dtmCollection: string | null
  dtmResolutionM: number | null
  overviewFactorUsed: number | null
  verticalReference: string | null
  footprintIntersectionFraction: number | null
  legValidSamples: number
  legNodataSamples: number
  legOobSamples: number
  legRequestedSamples: number
  uncertaintyNotes: string[]
}

export interface RouteDtmTransitionMarker {
  id: string
  betweenLegs: [number, number]
  latDeg: number
  lonDeg: number
  waypointLabel: string
  fromItemId: string | null
  fromCollection: string | null
  fromResolutionM: number | null
  fromVerticalReference: string | null
  toItemId: string | null
  toCollection: string | null
  toResolutionM: number | null
  toVerticalReference: string | null
  note: string
}

export interface LegCoverageFootprintPair {
  legIndex: number
  itemId: string | null
  footprintFraction: number | null
  sampledValidFraction: number
}

export interface RouteCoverageSummary {
  totalDistanceM: number | null
  requestedSamples: number
  validSamples: number
  nodataSamples: number
  outOfCoverageSamples: number
  sampledValidFraction: number | null
  distinctDtmIds: string[]
  routeTotalsComparable: boolean | null
  nonComparableReason: string | null
  effortStatus: RouteEvaluationResult['effort_status'] | null
  stacTruncatedCollections: string[]
  dtmCapSkippedCandidates: string[]
  perLegFootprintFractions: LegCoverageFootprintPair[]
  transitionCount: number
  validSpanCount: number
  nodataSpanCount: number
  oobSpanCount: number
  gapMarkerCount: number
  isolatedGapMarkerCount: number
  statusMessage: string
}

export interface RouteCoverageOverlayInput {
  waypoints: ReadonlyArray<CoverageWaypointInput>
  routeEvaluation: RouteEvaluationResult | null
  routeEvaluationError?: string | null
  activeRegionId?: MarsRegionId | null
  routeEvaluationRegionId?: string | null
  routeEvaluationWaypointKey?: string | null
  routeEvaluationDtmKey?: string | null
  activeDtmKey?: string | null
}

export interface RouteCoverageOverlayModel {
  status: RouteOverlayStatus
  spans: RouteCoverageSpan[]
  gapMarkers: RouteGapMarker[]
  transitionMarkers: RouteDtmTransitionMarker[]
  summary: RouteCoverageSummary
  disclaimers: readonly string[]
}

export const ROUTE_COVERAGE_DISCLAIMERS: readonly string[] = [
  'Sampled centreline evidence only — NOT continuous corridor-wide terrain verification or safety clearance.',
  'STAC footprint intersection measures polygon overlap only and is NOT equivalent to valid sampled pixel coverage.',
  'NoData (in-bounds missing pixel) is distinct from out-of-coverage (outside DTM extent); missing evidence is NOT proof of safe terrain.',
  'Any interval touching a NoData or out-of-coverage sample is styled as unverified across that sample spacing.',
  'Independently controlled DTM products may not be vertically comparable; GSD does not establish actual resolving power.',
]

export function classifyRouteSample(sample: {
  in_dtm_bounds: boolean
  elevation_m: number | null
}): SampleCoverageState {
  if (!sample.in_dtm_bounds) return 'out_of_coverage'
  if (
    sample.elevation_m === null ||
    typeof sample.elevation_m !== 'number' ||
    !Number.isFinite(sample.elevation_m)
  ) {
    return 'nodata'
  }
  return 'valid'
}

export function classifyCoverageInterval(
  a: SampleCoverageState,
  b: SampleCoverageState,
): SampleCoverageState {
  if (a === 'out_of_coverage' || b === 'out_of_coverage') return 'out_of_coverage'
  if (a === 'nodata' || b === 'nodata') return 'nodata'
  return 'valid'
}

function crossesAntimeridian(lonA: number, lonB: number): boolean {
  return Math.abs(lonB - lonA) > 180
}

function computeApproxSampleSpacing(
  leg: LegEvaluation,
  fallbackIntervalM: number | null,
): number | null {
  const pts = leg.samples
  if (pts && pts.length >= 2) {
    const spanM = pts[pts.length - 1].distance_m - pts[0].distance_m
    if (Number.isFinite(spanM) && spanM > 0) {
      return Math.round((spanM / (pts.length - 1)) * 100) / 100
    }
  }
  if (fallbackIntervalM != null && Number.isFinite(fallbackIntervalM) && fallbackIntervalM > 0) {
    return fallbackIntervalM
  }
  return null
}

function emptySummary(statusMessage: string): RouteCoverageSummary {
  return {
    totalDistanceM: null,
    requestedSamples: 0,
    validSamples: 0,
    nodataSamples: 0,
    outOfCoverageSamples: 0,
    sampledValidFraction: null,
    distinctDtmIds: [],
    routeTotalsComparable: null,
    nonComparableReason: null,
    effortStatus: null,
    stacTruncatedCollections: [],
    dtmCapSkippedCandidates: [],
    perLegFootprintFractions: [],
    transitionCount: 0,
    validSpanCount: 0,
    nodataSpanCount: 0,
    oobSpanCount: 0,
    gapMarkerCount: 0,
    isolatedGapMarkerCount: 0,
    statusMessage,
  }
}

function buildBaselineSpans(
  waypoints: ReadonlyArray<CoverageWaypointInput>,
  prefix: string,
): RouteCoverageSpan[] {
  if (waypoints.length < 2) return []
  const spans: RouteCoverageSpan[] = []
  let chunk: RouteCoverageSamplePoint[] = []
  let nextSplit = false

  const flush = (splitFlag: boolean) => {
    if (chunk.length < 2) {
      chunk = []
      return
    }
    spans.push({
      id: `${prefix}-baseline-${spans.length}`,
      state: 'unevaluated',
      legIndex: null,
      fromLabel: waypoints[0]?.label ?? null,
      toLabel: waypoints[waypoints.length - 1]?.label ?? null,
      coordinates: chunk,
      sampleCount: chunk.length,
      intervalCount: chunk.length - 1,
      startDistanceM: null,
      endDistanceM: null,
      approxSampleSpacingM: null,
      dtmItemId: null,
      dtmCollection: null,
      dtmResolutionM: null,
      overviewFactorUsed: null,
      verticalReference: null,
      stacItemUrl: null,
      selectionMode: null,
      footprintIntersectionFraction: null,
      legValidSamples: null,
      legNodataSamples: null,
      legOobSamples: null,
      legRequestedSamples: null,
      uncertaintyNotes: ['Route has not been validly evaluated against a current DTM; neutral baseline only.'],
      splitAtAntimeridian: splitFlag,
    })
    chunk = []
  }

  for (let i = 0; i < waypoints.length; i += 1) {
    const wp = waypoints[i]
    const pt: RouteCoverageSamplePoint = {
      latDeg: wp.latDeg,
      lonDeg: wp.lonDeg,
      distanceM: 0,
      elevationM: null,
      inDtmBounds: false,
      state: 'unevaluated',
    }
    if (chunk.length > 0 && crossesAntimeridian(chunk[chunk.length - 1].lonDeg, pt.lonDeg)) {
      flush(true)
      nextSplit = true
    }
    chunk.push(pt)
  }
  flush(nextSplit)
  return spans
}

export function buildRouteCoverageOverlay(
  input: RouteCoverageOverlayInput,
): RouteCoverageOverlayModel {
  const { waypoints, routeEvaluation, routeEvaluationError } = input

  if (waypoints.length === 0 && !routeEvaluation && !routeEvaluationError) {
    return {
      status: 'empty',
      spans: [],
      gapMarkers: [],
      transitionMarkers: [],
      summary: emptySummary('No route waypoints defined.'),
      disclaimers: ROUTE_COVERAGE_DISCLAIMERS,
    }
  }

  let currentWaypointKey: string | null = null
  try {
    currentWaypointKey = computeCanonicalWaypointKey(
      waypoints.map((w) => (w.label !== undefined ? (w as WaypointIdentityInput) : { ...w, label: '' })),
    )
  } catch {
    currentWaypointKey = null
  }

  if (routeEvaluation) {
    const evalRegionId =
      typeof input.routeEvaluationRegionId === 'string' && input.routeEvaluationRegionId.trim().length > 0
        ? input.routeEvaluationRegionId
        : null
    const activeRegionId =
      typeof input.activeRegionId === 'string' && input.activeRegionId.trim().length > 0
        ? input.activeRegionId
        : null
    const evalWaypointKey =
      typeof input.routeEvaluationWaypointKey === 'string' && input.routeEvaluationWaypointKey.trim().length > 0
        ? input.routeEvaluationWaypointKey
        : null
    const evalDtmKey =
      typeof input.routeEvaluationDtmKey === 'string' && input.routeEvaluationDtmKey.trim().length > 0
        ? input.routeEvaluationDtmKey
        : null
    const activeDtmKey =
      typeof input.activeDtmKey === 'string' && input.activeDtmKey.trim().length > 0
        ? input.activeDtmKey
        : null

    const hasCompleteMeta =
      evalRegionId !== null &&
      activeRegionId !== null &&
      evalWaypointKey !== null &&
      currentWaypointKey !== null &&
      currentWaypointKey.length > 0 &&
      evalDtmKey !== null &&
      activeDtmKey !== null

    const isScoped =
      evalRegionId !== null &&
      activeRegionId !== null &&
      evalWaypointKey !== null &&
      currentWaypointKey !== null &&
      currentWaypointKey.length > 0 &&
      evalDtmKey !== null &&
      activeDtmKey !== null &&
      isEvaluationScopedToContext(
        { regionId: evalRegionId, dtmKey: evalDtmKey, waypointKey: evalWaypointKey },
        activeRegionId,
        activeDtmKey,
        currentWaypointKey,
      )

    if (!isScoped) {
      const regionMismatch = evalRegionId !== null && activeRegionId !== null && evalRegionId !== activeRegionId
      const dtmMismatch = evalDtmKey !== null && activeDtmKey !== null && evalDtmKey !== activeDtmKey
      const waypointMismatch =
        evalWaypointKey !== null && currentWaypointKey !== null && evalWaypointKey !== currentWaypointKey
      const message = !hasCompleteMeta
        ? 'Stale evaluation hidden: required region, waypoint, or DTM correspondence metadata is missing.'
        : regionMismatch
          ? 'Stale evaluation hidden: active region changed since this route was evaluated.'
          : dtmMismatch
            ? 'Stale evaluation hidden: active DTM selection changed since this route was evaluated.'
            : waypointMismatch
              ? 'Stale evaluation hidden: route waypoints changed since this route was evaluated.'
              : 'Stale evaluation hidden: route evaluation correspondence could not be verified.'
      return {
        status: 'stale',
        spans: buildBaselineSpans(waypoints, 'stale'),
        gapMarkers: [],
        transitionMarkers: [],
        summary: emptySummary(message),
        disclaimers: ROUTE_COVERAGE_DISCLAIMERS,
      }
    }
  }

  if (routeEvaluationError) {
    return {
      status: 'error',
      spans: buildBaselineSpans(waypoints, 'error'),
      gapMarkers: [],
      transitionMarkers: [],
      summary: emptySummary(`Route evaluation failed: ${routeEvaluationError}`),
      disclaimers: ROUTE_COVERAGE_DISCLAIMERS,
    }
  }

  if (!routeEvaluation) {
    return {
      status: waypoints.length > 0 ? 'unevaluated' : 'empty',
      spans: buildBaselineSpans(waypoints, 'uneval'),
      gapMarkers: [],
      transitionMarkers: [],
      summary: emptySummary(
        waypoints.length >= 2
          ? 'Route not yet evaluated on a DTM; displaying neutral baseline only.'
          : 'Add at least 2 waypoints to evaluate route terrain coverage.',
      ),
      disclaimers: ROUTE_COVERAGE_DISCLAIMERS,
    }
  }

  const fallbackInterval =
    typeof routeEvaluation.cost_breakdown?.user_preferences?.sample_interval_m === 'number'
      ? routeEvaluation.cost_breakdown.user_preferences.sample_interval_m
      : null

  const spans: RouteCoverageSpan[] = []
  const gapMarkers: RouteGapMarker[] = []
  const distinctDtmSet = new Set<string>()
  const perLegFootprintFractions: LegCoverageFootprintPair[] = []

  let requestedSamples = 0
  let validSamples = 0
  let nodataSamples = 0
  let outOfCoverageSamples = 0
  let validSpanCount = 0
  let nodataSpanCount = 0
  let oobSpanCount = 0
  let isolatedGapMarkerCount = 0

  for (const leg of routeEvaluation.legs ?? []) {
    const dtm = leg.selected_dtm ?? null
    if (dtm?.item_id) distinctDtmSet.add(dtm.item_id)

    requestedSamples += leg.requested_samples ?? 0
    validSamples += leg.valid_samples ?? 0
    nodataSamples += leg.nodata_samples ?? 0
    outOfCoverageSamples += leg.out_of_coverage_samples ?? 0

    perLegFootprintFractions.push({
      legIndex: leg.leg_index,
      itemId: dtm?.item_id ?? null,
      footprintFraction: dtm?.footprint_intersection_fraction ?? null,
      sampledValidFraction: leg.coverage_fraction,
    })

    const rawSamples = leg.samples ?? []
    if (rawSamples.length === 0) continue

    const approxSpacingM = computeApproxSampleSpacing(leg, fallbackInterval)
    const classified: RouteCoverageSamplePoint[] = rawSamples.map((s) => ({
      latDeg: s.lat_deg,
      lonDeg: s.lon_deg,
      distanceM: s.distance_m,
      elevationM: s.elevation_m,
      inDtmBounds: s.in_dtm_bounds,
      state: classifyRouteSample(s),
    }))

    // Track whether each sample belongs to at least one rendered polyline interval.
    const inSpan = new Array<boolean>(classified.length).fill(false)

    // Group consecutive intervals with identical interval state & leg/product identity.
    let curState: SampleCoverageState | null = null
    let curCoords: RouteCoverageSamplePoint[] = []
    let curIntervals = 0
    let curSplit = false
    let nextSpanSplit = false

    const flushSpan = () => {
      if (!curState || curCoords.length < 2) {
        curState = null
        curCoords = []
        curIntervals = 0
        curSplit = false
        return
      }
      const isOob = curState === 'out_of_coverage'
      const spanId = `leg-${leg.leg_index}-span-${spans.length}-${curState}`
      spans.push({
        id: spanId,
        state: curState,
        legIndex: leg.leg_index,
        fromLabel: leg.from_label,
        toLabel: leg.to_label,
        coordinates: curCoords,
        sampleCount: curCoords.length,
        intervalCount: curIntervals,
        startDistanceM: curCoords[0].distanceM,
        endDistanceM: curCoords[curCoords.length - 1].distanceM,
        approxSampleSpacingM: approxSpacingM,
        dtmItemId: isOob ? null : (dtm?.item_id ?? null),
        dtmCollection: isOob ? null : (dtm?.collection ?? null),
        dtmResolutionM: isOob ? null : (dtm?.resolution_m ?? null),
        overviewFactorUsed: isOob ? null : (dtm?.overview_factor_used ?? null),
        verticalReference: isOob ? null : (dtm?.vertical_reference ?? null),
        stacItemUrl: isOob ? null : (dtm?.stac_item_url ?? null),
        selectionMode: isOob ? null : (dtm?.selection_mode ?? null),
        footprintIntersectionFraction: dtm?.footprint_intersection_fraction ?? null,
        legValidSamples: leg.valid_samples,
        legNodataSamples: leg.nodata_samples,
        legOobSamples: leg.out_of_coverage_samples,
        legRequestedSamples: leg.requested_samples,
        uncertaintyNotes: [...(leg.uncertainty_notes ?? [])],
        splitAtAntimeridian: curSplit,
      })
      if (curState === 'valid') validSpanCount += 1
      else if (curState === 'nodata') nodataSpanCount += 1
      else oobSpanCount += 1

      curState = null
      curCoords = []
      curIntervals = 0
      curSplit = false
    }

    for (let i = 0; i < classified.length - 1; i += 1) {
      const a = classified[i]
      const b = classified[i + 1]
      const aState = a.state as SampleCoverageState
      const bState = b.state as SampleCoverageState

      if (crossesAntimeridian(a.lonDeg, b.lonDeg)) {
        curSplit = true
        flushSpan()
        // Mark the next span starting after the ±180° jump as antimeridian-split too.
        nextSpanSplit = true
        continue
      }

      const intervalState = classifyCoverageInterval(aState, bState)
      inSpan[i] = true
      inSpan[i + 1] = true

      if (curState === intervalState && curCoords.length > 0) {
        curCoords.push(b)
        curIntervals += 1
      } else {
        flushSpan()
        curState = intervalState
        curCoords = [a, b]
        curIntervals = 1
        curSplit = nextSpanSplit
        nextSpanSplit = false
      }
    }
    flushSpan()

    // Emit explicit point markers for every isolated invalid sample, and any invalid sample
    // left unconnected (e.g., 1-sample leg or antimeridian split).
    for (let i = 0; i < classified.length; i += 1) {
      const pt = classified[i]
      if (pt.state !== 'nodata' && pt.state !== 'out_of_coverage') continue

      const prevSame = i > 0 && classified[i - 1].state === pt.state
      const nextSame = i < classified.length - 1 && classified[i + 1].state === pt.state
      const isIsolated = !prevSame && !nextSame
      const isUnconnected = !inSpan[i]

      if (!isIsolated && !isUnconnected) continue
      if (isIsolated) isolatedGapMarkerCount += 1

      gapMarkers.push({
        id: `leg-${leg.leg_index}-gap-${i}-${pt.state}`,
        state: pt.state,
        isolated: isIsolated,
        legIndex: leg.leg_index,
        fromLabel: leg.from_label,
        toLabel: leg.to_label,
        latDeg: pt.latDeg,
        lonDeg: pt.lonDeg,
        distanceM: pt.distanceM,
        approxSampleSpacingM: approxSpacingM,
        dtmItemId: pt.state === 'out_of_coverage' ? null : (dtm?.item_id ?? null),
        dtmCollection: pt.state === 'out_of_coverage' ? null : (dtm?.collection ?? null),
        dtmResolutionM: pt.state === 'out_of_coverage' ? null : (dtm?.resolution_m ?? null),
        overviewFactorUsed: pt.state === 'out_of_coverage' ? null : (dtm?.overview_factor_used ?? null),
        verticalReference: pt.state === 'out_of_coverage' ? null : (dtm?.vertical_reference ?? null),
        footprintIntersectionFraction: dtm?.footprint_intersection_fraction ?? null,
        legValidSamples: leg.valid_samples,
        legNodataSamples: leg.nodata_samples,
        legOobSamples: leg.out_of_coverage_samples,
        legRequestedSamples: leg.requested_samples,
        uncertaintyNotes: [...(leg.uncertainty_notes ?? [])],
      })
    }
  }

  // Build DTM transition markers strictly from backend dataset_transitions records.
  const legsByIndex = new Map<number, LegEvaluation>()
  for (const leg of routeEvaluation.legs ?? []) {
    legsByIndex.set(leg.leg_index, leg)
  }

  const transitionMarkers: RouteDtmTransitionMarker[] = []
  for (const tr of routeEvaluation.dataset_transitions ?? []) {
    const legA = legsByIndex.get(tr.between_legs[0])
    const legB = legsByIndex.get(tr.between_legs[1])
    const samplePos =
      (legB?.samples && legB.samples.length > 0 ? legB.samples[0] : null) ??
      (legA?.samples && legA.samples.length > 0 ? legA.samples[legA.samples.length - 1] : null)
    const fallbackWp = waypoints[tr.between_legs[0]] ?? null
    const latDeg = samplePos?.lat_deg ?? fallbackWp?.latDeg
    const lonDeg = samplePos?.lon_deg ?? fallbackWp?.lonDeg
    if (typeof latDeg !== 'number' || typeof lonDeg !== 'number') continue
    if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) continue

    transitionMarkers.push({
      id: `dtm-transition-${tr.between_legs[0]}-${tr.between_legs[1]}`,
      betweenLegs: [tr.between_legs[0], tr.between_legs[1]],
      latDeg,
      lonDeg,
      waypointLabel: legB?.from_label ?? legA?.to_label ?? fallbackWp?.label ?? `WP${tr.between_legs[0] + 1}`,
      fromItemId: tr.from_item_id,
      fromCollection: tr.from_collection,
      fromResolutionM: tr.from_resolution_m,
      fromVerticalReference: legA?.selected_dtm?.vertical_reference ?? null,
      toItemId: tr.to_item_id,
      toCollection: tr.to_collection,
      toResolutionM: tr.to_resolution_m,
      toVerticalReference: legB?.selected_dtm?.vertical_reference ?? null,
      note: tr.note,
    })
  }

  const stacTruncatedCollections = (routeEvaluation.stac_candidate_stats ?? [])
    .filter((st) => st.truncated)
    .map((st) => st.collection)
  const dtmCapSkippedCandidates = [...(routeEvaluation.dtm_cap_skipped_candidates ?? [])]

  const distinctDtmIds = Array.from(distinctDtmSet)
  const sampledValidFraction = requestedSamples > 0 ? validSamples / requestedSamples : null
  const statusMessage =
    validSamples === 0
      ? 'Zero valid sampled elevation pixels along route — coverage unverified.'
      : nodataSamples > 0 || outOfCoverageSamples > 0
        ? `Partial sampled coverage: ${validSamples}/${requestedSamples} valid (${nodataSamples} NoData, ${outOfCoverageSamples} out-of-coverage).`
        : `Sampled valid at ${validSamples}/${requestedSamples} centreline points (not corridor-wide verification).`

  return {
    status: 'evaluated',
    spans,
    gapMarkers,
    transitionMarkers,
    summary: {
      totalDistanceM: routeEvaluation.total_distance_m,
      requestedSamples,
      validSamples,
      nodataSamples,
      outOfCoverageSamples,
      sampledValidFraction,
      distinctDtmIds,
      routeTotalsComparable: routeEvaluation.route_totals_comparable ?? null,
      nonComparableReason: routeEvaluation.non_comparable_reason ?? null,
      effortStatus: routeEvaluation.effort_status ?? null,
      stacTruncatedCollections,
      dtmCapSkippedCandidates,
      perLegFootprintFractions,
      transitionCount: transitionMarkers.length,
      validSpanCount,
      nodataSpanCount,
      oobSpanCount,
      gapMarkerCount: gapMarkers.length,
      isolatedGapMarkerCount,
      statusMessage,
    },
    disclaimers: ROUTE_COVERAGE_DISCLAIMERS,
  }
}
