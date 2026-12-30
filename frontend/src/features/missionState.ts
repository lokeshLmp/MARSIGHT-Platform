import type { MarsRegionConfig, RegionDtmRef } from '../shared/marsRegions'
import type { DatasetsResponse } from './resourceCatalogueApi'
import type {
  GeologyIdentifyResult,
  LegEvaluation,
  MarsEphemerisResult,
  RouteComparisonRow,
  RouteEvaluationResult,
  TerrainWindowAnalysis,
} from './terrainApi'

export function isDtmForRegion(itemId: string | null | undefined, region: MarsRegionConfig): boolean {
  if (!itemId) return false
  const allowed = new Set([region.primaryDtm.itemId, ...(region.alternateDtms ?? []).map((d) => d.itemId)])
  return allowed.has(itemId)
}

export function getScopedTerrainWindow(
  latestWindow: TerrainWindowAnalysis | null | undefined,
  region: MarsRegionConfig,
  selectedDtm: RegionDtmRef | null,
): TerrainWindowAnalysis | null {
  if (!latestWindow) return null
  const windowItemId = latestWindow.item_id ?? latestWindow.product?.item_id ?? null
  if (!windowItemId) return null
  if (!isDtmForRegion(windowItemId, region)) return null
  if (selectedDtm && windowItemId !== selectedDtm.itemId) return null
  return latestWindow
}

export function isEvaluationMatchingSelection(
  evaluation: RouteEvaluationResult | null | undefined,
  selectedDtm: RegionDtmRef | null,
): boolean {
  if (!evaluation) return false
  if (!selectedDtm) return true
  if (!evaluation.dtm_used) return true
  return evaluation.dtm_used.item_id === selectedDtm.itemId
}

export function getBriefingDtmLine(
  evaluation: RouteEvaluationResult | null | undefined,
  selectedDtm: RegionDtmRef | null,
): string {
  if (evaluation && isEvaluationMatchingSelection(evaluation, selectedDtm)) {
    const distinct = getDistinctEvaluationDtms(evaluation)
    if (distinct.length > 1) {
      const parts = distinct.map((d) => {
        const sortedLegs = [...d.legs].sort((a, b) => a - b)
        const legLabel =
          sortedLegs.length === 1 ? `leg ${sortedLegs[0]}` : `legs ${sortedLegs.join(', ')}`
        const ov = d.overview_factor_used > 1 ? `, ${d.overview_factor_used}× COG overview` : ''
        const res = d.resolution_m != null ? `, ~${d.resolution_m} m posting` : ''
        return `${d.item_id} (${d.collection}, ${legLabel}${res}${ov})`
      })
      return `- Evaluated DTM Sources (Multiple DTMs — ${distinct.length}): ${parts.join('; ')} — cross-DTM aggregates may not be directly comparable`
    }
    if (evaluation.dtm_used) {
      const ov = (evaluation.dtm_used.overview_factor_used ?? 1) > 1 ? `, ${evaluation.dtm_used.overview_factor_used}× COG overview` : ''
      const res = evaluation.dtm_used.resolution_m != null ? `, ~${evaluation.dtm_used.resolution_m} m posting${ov}` : ''
      return `- Evaluated DTM Source: ${evaluation.dtm_used.item_id} (${evaluation.dtm_used.collection}${res})`
    }
    return '- Evaluated DTM Source: None matched in STAC (Not evaluated)'
  }
  if (selectedDtm) {
    return `- Selected DTM (not yet evaluated): ${selectedDtm.itemId} (${selectedDtm.collection}, ${selectedDtm.resolutionLabel} native)`
  }
  return '- Selected DTM (not yet evaluated): STAC Auto-discovery'
}

export interface DistinctRouteDtm {
  item_id: string
  collection: string
  resolution_m: number | null
  overview_factor_used: number
  legs: number[]
}

export function getDistinctEvaluationDtms(
  evaluation: Pick<RouteEvaluationResult, 'legs'> | null | undefined,
): DistinctRouteDtm[] {
  if (!evaluation?.legs) return []
  const byId = new Map<string, DistinctRouteDtm>()
  for (const leg of evaluation.legs) {
    const sel = leg.selected_dtm
    if (!sel?.item_id) continue
    const existing = byId.get(sel.item_id)
    if (existing) {
      existing.legs.push(leg.leg_index)
    } else {
      byId.set(sel.item_id, {
        item_id: sel.item_id,
        collection: sel.collection,
        resolution_m: sel.resolution_m,
        overview_factor_used: sel.overview_factor_used ?? 1,
        legs: [leg.leg_index],
      })
    }
  }
  return Array.from(byId.values())
}

export function formatComparisonDtmLabel(
  row: Pick<
    RouteComparisonRow,
    'dtm_item_id' | 'dtm_collection' | 'resolution_m' | 'overview_factor_used' | 'effort_status' | 'route_totals_comparable'
  >,
  evaluation?: Pick<RouteEvaluationResult, 'legs'> | null,
): string {
  const distinct = getDistinctEvaluationDtms(evaluation)
  if (distinct.length > 1) return `Multiple DTMs (${distinct.length})`
  if (row.route_totals_comparable === false && row.effort_status === 'non_comparable_cross_dtm') {
    return 'Multiple DTMs (non-comparable)'
  }
  if (!row.dtm_item_id) return 'None (No intersecting DTM)'
  const sensor =
    row.dtm_collection === 'mro_ctx_controlled_usgs_dtms'
      ? 'CTX'
      : row.dtm_collection === 'mro_hirise_socet_dtms'
        ? 'HiRISE'
        : 'DTM'
  const res =
    row.resolution_m != null
      ? ` (~${row.resolution_m} m${(row.overview_factor_used ?? 1) > 1 ? `, ${row.overview_factor_used}× ov.` : ''})`
      : ''
  return `${sensor} · ${row.dtm_item_id}${res}`
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (error instanceof Error && (error.name === 'AbortError' || /aborted/i.test(error.message))) return true
  return false
}

export function formatStacDataConfidenceLabel(
  coverage: Pick<DatasetsResponse, 'items' | 'collections'> | null | undefined,
): string {
  if (!coverage) return 'Unchecked'
  const hiriseCount = coverage.items.filter((i) => i.collection === 'mro_hirise_socet_dtms').length
  const ctxCount = coverage.items.filter((i) => i.collection === 'mro_ctx_controlled_usgs_dtms').length
  const collections = Array.isArray(coverage.collections) ? coverage.collections : []
  const unavailableCount = collections.filter((c) => c.status === 'unavailable').length
  const okCount = collections.filter((c) => c.status === 'ok').length
  const hasTruncated = collections.some(
    (c) => c.status === 'ok' && c.matched != null && c.matched > c.returned,
  )
  const hasUnavailable = unavailableCount > 0

  if (hiriseCount > 0) {
    if (hasUnavailable) return 'HiRISE metadata discovered (partial — source unavailable)'
    if (hasTruncated) return 'HiRISE metadata discovered (truncated search)'
    return 'High-res HiRISE metadata discovered'
  }
  if (ctxCount > 0) {
    if (hasUnavailable) return 'Regional CTX metadata discovered (partial — source unavailable)'
    if (hasTruncated) return 'Regional CTX metadata discovered (truncated search)'
    return 'Regional CTX metadata discovered only'
  }
  if (collections.length === 0) {
    return 'STAC discovery incomplete (no collection status reported)'
  }
  if (okCount === 0 && hasUnavailable) {
    return 'STAC collections unavailable (discovery not completed)'
  }
  if (hasUnavailable && hasTruncated) {
    return 'Incomplete STAC discovery (unavailable & truncated)'
  }
  if (hasUnavailable) {
    return 'Incomplete STAC discovery (some collections unavailable)'
  }
  if (hasTruncated) {
    return 'Incomplete STAC discovery (search truncated)'
  }
  return 'No HiRISE/CTX DTMs matched in queried bbox'
}

export interface PixelProfileCoords {
  startCol: number
  startRow: number
  endCol: number
  endRow: number
}

/**
 * Returns pixel profile coordinates for `/api/assistant/terrain-summary` ONLY
 * when a profile was actually computed in pixel mode with valid non-negative
 * integer coordinates. Geographic profiles are intentionally omitted rather than
 * substituting misleading default pixel coordinates.
 */
export function buildTerrainExplanationProfileInput(params: {
  hasProfile: boolean
  profileSource: 'geo' | 'pixel' | null
  pixelCoords: PixelProfileCoords | null
}): PixelProfileCoords | undefined {
  if (!params.hasProfile || params.profileSource !== 'pixel' || !params.pixelCoords) {
    return undefined
  }
  const { startCol, startRow, endCol, endRow } = params.pixelCoords
  if (![startCol, startRow, endCol, endRow].every((v) => Number.isInteger(v) && v >= 0)) {
    return undefined
  }
  return { startCol, startRow, endCol, endRow }
}

export interface RequestSequence {
  next(): number
  isLatest(token: number): boolean
  invalidate(): void
}

export function createRequestSequence(): RequestSequence {
  let current = 0
  return {
    next() {
      current += 1
      return current
    },
    isLatest(token: number) {
      return token === current
    },
    invalidate() {
      current += 1
    },
  }
}

export function formatEffortStatusLabel(
  status: RouteEvaluationResult['effort_status'] | RouteComparisonRow['effort_status'] | undefined,
): string {
  if (status === 'measured_terrain_adjusted') return 'Measured terrain-adjusted'
  if (status === 'non_comparable_cross_dtm') return 'Non-comparable across DTMs (per-leg only)'
  if (status === 'assumption_flat_geodesic_only') return 'Assumption only (flat geodesic · no terrain pixels)'
  return 'Unclassified effort status'
}

export function formatMeasuredEffortDisplay(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'N/A'
  return value.toFixed(2)
}

export function formatComparisonEffortDisplay(row: RouteComparisonRow): string {
  if (row.effort_status === 'measured_terrain_adjusted' && row.measured_terrain_effort_index != null) {
    return row.measured_terrain_effort_index.toFixed(2)
  }
  if (row.effort_status === 'non_comparable_cross_dtm') return 'N/A (cross-DTM)'
  if (row.effort_status === 'assumption_flat_geodesic_only') return 'N/A (assumption)'
  if (row.measured_terrain_effort_index === null) return 'N/A'
  return row.terrain_effort_index.toFixed(2)
}

export function formatLegDtmLabel(leg: LegEvaluation): string {
  const sel = leg.selected_dtm
  if (!sel) return 'None (No intersecting DTM)'
  const sensor =
    sel.collection === 'mro_ctx_controlled_usgs_dtms'
      ? 'CTX'
      : sel.collection === 'mro_hirise_socet_dtms'
        ? 'HiRISE'
        : 'DTM'
  const res =
    sel.resolution_m != null
      ? `~${sel.resolution_m.toFixed(sel.resolution_m < 10 ? 2 : 1)} m${sel.overview_factor_used > 1 ? ` (${sel.overview_factor_used}× ov.)` : ''}`
      : 'res unknown'
  return `${sensor} · ${sel.item_id} · ${res}`
}

export function formatCoverageSegmentSummary(
  segments: LegEvaluation['coverage_segments'] | undefined,
): string {
  if (!segments || segments.length === 0) return 'No segment breakdown reported'
  const counts = { valid: 0, nodata: 0, out_of_coverage: 0 }
  for (const s of segments) {
    counts[s.state] += s.sample_count
  }
  return `${counts.valid} valid · ${counts.nodata} NoData · ${counts.out_of_coverage} OOB (${segments.length} seg.)`
}

export function formatLegCoverageBreakdown(
  leg: Pick<
    LegEvaluation,
    'valid_samples' | 'requested_samples' | 'nodata_samples' | 'out_of_coverage_samples' | 'coverage_segments' | 'selected_dtm'
  >,
): { validLine: string; footprintLine: string; gapLine: string } {
  const pct = leg.requested_samples > 0 ? ((leg.valid_samples / leg.requested_samples) * 100).toFixed(1) : '0.0'
  const fp = leg.selected_dtm?.footprint_intersection_fraction
  const segCount = leg.coverage_segments?.length ?? 0
  return {
    validLine: `Sampled valid: ${leg.valid_samples}/${leg.requested_samples} (${pct}%)`,
    footprintLine: fp != null ? `STAC footprint: ${(fp * 100).toFixed(1)}%` : 'STAC footprint: N/A',
    gapLine: `${leg.nodata_samples} NoData · ${leg.out_of_coverage_samples} OOB${segCount > 0 ? ` (${segCount} seg.)` : ''}`,
  }
}

export function formatStacCandidateStatLine(
  stat: NonNullable<RouteEvaluationResult['stac_candidate_stats']>[number],
): string {
  const totalText = stat.matched != null ? `${stat.matched} matched` : 'unknown total matched'
  const truncTag = stat.truncated ? 'TRUNCATED' : 'complete'
  return `${stat.collection}: ${stat.returned} returned / ${totalText} (limit ${stat.query_limit}) · ${truncTag}`
}

export function formatGeologyIdentifyState(params: {
  loading: boolean
  error: string | null
  result: GeologyIdentifyResult | null
}): { status: 'idle' | 'loading' | 'error' | 'unavailable' | 'found'; headline: string; detail: string } {
  if (params.loading) {
    return { status: 'loading', headline: 'Querying SIM 3292…', detail: 'Contacting backend geology identify proxy.' }
  }
  if (params.error) {
    return { status: 'error', headline: 'Geology query failed', detail: params.error }
  }
  if (!params.result) {
    return { status: 'idle', headline: 'Not queried yet', detail: 'Run point identify to fetch generalized 1:20M unit metadata.' }
  }
  if (!params.result.found || !params.result.unit_code) {
    return {
      status: 'unavailable',
      headline: 'No unit returned (unavailable)',
      detail: `USGS SIM 3292 (${params.result.source_scale}) returned no matching polygon at this coordinate.`,
    }
  }
  return {
    status: 'found',
    headline: `${params.result.unit_code}${params.result.unit_description ? ` — ${params.result.unit_description}` : ''}`,
    detail: `Generalized ${params.result.source_scale} mapping (${params.result.citation}) · NOT a local hazard or route-safety assessment.`,
  }
}

export function formatEphemerisState(params: {
  loading: boolean
  error: string | null
  result: MarsEphemerisResult | null
}): { status: 'idle' | 'loading' | 'error' | 'ready'; headline: string; detail: string } {
  if (params.loading) {
    return { status: 'loading', headline: 'Computing Mars24 ephemeris…', detail: 'Deterministic solar geometry calculation.' }
  }
  if (params.error) {
    return { status: 'error', headline: 'Ephemeris unavailable', detail: params.error }
  }
  if (!params.result) {
    return { status: 'idle', headline: 'Not computed yet', detail: 'Click Compute to query NASA GISS Mars24 solar time & Ls.' }
  }
  return {
    status: 'ready',
    headline: `Ls ${params.result.ls_deg.toFixed(2)}° · ${params.result.season_label}`,
    detail: `Sol ${params.result.sol_number} (MSD ${params.result.msd.toFixed(3)}) · LTST ${params.result.ltst_hms} · Earth–Mars distance/light time unavailable (not computed).`,
  }
}

export type RouteEvalScopeMeta = {
  regionId: string
  waypointKey: string
  dtmKey: string
}

import type { AnyTypedMarsCoord } from '../shared/planetaryMath.ts'

export interface WaypointIdentityInput {
  id?: string | null
  label: string
  latDeg: number
  lonDeg: number
  targetId?: string | null
  latitudeType?: 'planetocentric' | 'planetodetic' | 'unknown' | null
  coordinate?: AnyTypedMarsCoord | null
}

function encodeOptionalString(value: string | null | undefined): ['omitted'] | ['null'] | ['val', string] {
  if (value === undefined) return ['omitted']
  if (value === null) return ['null']
  return ['val', value]
}

function encodeExactNumber(value: number): string {
  if (!Number.isFinite(value)) return `nonfinite:${String(value)}`
  return Object.is(value, -0) ? '0' : String(value)
}

function encodeCanonicalCoord(coord: AnyTypedMarsCoord | null | undefined): unknown {
  if (coord === undefined) return ['omitted']
  if (coord === null) return ['null']
  if (coord.frame === 'raster_projected_crs') {
    return [
      'coord',
      coord.frame,
      encodeExactNumber(coord.x),
      encodeExactNumber(coord.y),
      coord.crsId,
      coord.linearUnit,
      coord.source.sourceId,
      coord.source.verificationStatus,
    ]
  }
  return [
    'coord',
    coord.frame,
    encodeExactNumber(coord.latDeg),
    encodeExactNumber(coord.lonDeg),
    coord.source.latitudeConvention,
    coord.source.sourceId,
    coord.source.verificationStatus,
  ]
}

/**
 * Lossless, deterministic canonical route-correspondence key.
 * Preserves exact waypoint order, IEEE-754 numeric precision (no rounding),
 * waypoint id, targetId, latitudeType declaration, and typed coordinate metadata.
 * Distinguishes undefined vs null vs explicit values.
 * Note: identity key establishes correspondence only — NOT cryptographic authentication.
 */
export function computeCanonicalWaypointKey(waypoints: ReadonlyArray<WaypointIdentityInput>): string {
  if (waypoints.length === 0) return ''
  const canonical = waypoints.map((w) => [
    encodeOptionalString(w.id),
    w.label.trim(),
    encodeExactNumber(w.latDeg),
    encodeExactNumber(w.lonDeg),
    encodeOptionalString(w.targetId),
    encodeOptionalString(w.latitudeType),
    encodeCanonicalCoord(w.coordinate),
  ])
  return `marsight-wpkey-v2:${JSON.stringify(canonical)}`
}

export type RouteComparisonScopeMeta = {
  regionId: string
  dtmKey: string
}

/**
 * Normalize a persisted DTM selector key against the active region so the
 * visible dropdown always resolves to 'primary', 'auto', or a valid DTM ID
 * belonging to the region.
 */
export function resolvePlannerDtmKey(
  selectedDtmKey: string | null | undefined,
  region: MarsRegionConfig,
): string {
  if (!selectedDtmKey || selectedDtmKey === 'primary' || selectedDtmKey === region.primaryDtm.itemId) {
    return 'primary'
  }
  if (selectedDtmKey === 'auto') return 'auto'
  return isDtmForRegion(selectedDtmKey, region) ? selectedDtmKey : 'primary'
}

export function isEvaluationScopedToContext(
  meta: RouteEvalScopeMeta | null | undefined,
  regionId: string,
  dtmKey: string,
  waypointKey: string,
): boolean {
  if (!meta) return false
  return meta.regionId === regionId && meta.dtmKey === dtmKey && meta.waypointKey === waypointKey
}

export function isComparisonScopedToContext(
  meta: RouteComparisonScopeMeta | null | undefined,
  regionId: string,
  dtmKey: string,
): boolean {
  if (!meta) return false
  return meta.regionId === regionId && meta.dtmKey === dtmKey
}

export type EvaDistanceModelStatus =
  | 'declared_convention_route_evaluation'
  | 'unavailable_unverified_convention'
  | 'unavailable_no_route'

export interface RouteEvalEligibilityInput {
  routeEvaluation: RouteEvaluationResult | null | undefined
  evalMeta: Partial<RouteEvalScopeMeta> | null | undefined
  regionId: string | null | undefined
  dtmKey: string | null | undefined
  waypointKey: string | null | undefined
}

/**
 * Single authoritative fail-closed rule governing whether a route evaluation
 * may supply EVA distance/duration assumptions.
 * Missing, null, empty, partial, or mismatched correspondence metadata ALWAYS fails closed.
 * `distance_verified_convention === true` represents an explicit convention declaration —
 * NOT independent source authentication.
 */
export function evaluateRouteEvalEligibility(params: RouteEvalEligibilityInput): boolean {
  const ev = params.routeEvaluation
  const meta = params.evalMeta
  if (!ev || typeof ev !== 'object') return false
  if (!meta || typeof meta !== 'object') return false
  if (!meta.regionId || !meta.dtmKey || !meta.waypointKey) return false
  if (!params.regionId || !params.dtmKey || !params.waypointKey) return false
  if (meta.regionId !== params.regionId) return false
  if (meta.dtmKey !== params.dtmKey) return false
  if (meta.waypointKey !== params.waypointKey) return false
  if (ev.distance_verified_convention !== true) return false
  if (typeof ev.total_distance_m !== 'number' || !Number.isFinite(ev.total_distance_m) || ev.total_distance_m <= 0) {
    return false
  }
  if (
    typeof ev.estimated_eva?.with_contingency_h !== 'number' ||
    !Number.isFinite(ev.estimated_eva.with_contingency_h) ||
    ev.estimated_eva.with_contingency_h <= 0
  ) {
    return false
  }
  return true
}

export interface EvaDistanceModelResult {
  status: EvaDistanceModelStatus
  speed: number
  shift: number
  reserve: number
  slopeConcernDeg: number
  distanceKm: number | null
  rawHours: number | null
  effectiveHours: number | null
  solsRequired: number | null
  briefingEvaAssumptions: {
    speedKmh: number
    shiftHours: number
    reservePct: number
    slopeConcernDeg: number
    distanceKm?: number
    rawHours?: number
    effectiveHours?: number
    solsRequired?: number
  }
}

/**
 * Derive EVA traverse estimates ONLY from a current, strictly scoped route evaluation
 * satisfying `evaluateRouteEvalEligibility` (explicitly declared convention — NOT
 * independent source authentication). Never accepts untagged `summarizeMarsRoute` previews.
 */
export function resolveEvaDistanceModel(params: {
  waypointCount: number
  speedKmh: string | number
  shiftHours: string | number
  reservePct: string | number
  slopeConcernDeg: string | number
  routeEvaluation: RouteEvaluationResult | null
  evalMeta?: Partial<RouteEvalScopeMeta> | null
  regionId?: string | null
  dtmKey?: string | null
  waypointKey?: string | null
}): EvaDistanceModelResult {
  const speed = Math.max(0.1, Math.min(20, Number(params.speedKmh) || 1.8))
  const shift = Math.max(0.5, Math.min(16, Number(params.shiftHours) || 6.0))
  const reserve = Math.max(0, Math.min(80, Number(params.reservePct) || 25))
  const slopeConcernDeg = Number(params.slopeConcernDeg) || 15

  const baseAssumptions = {
    speedKmh: speed,
    shiftHours: shift,
    reservePct: reserve,
    slopeConcernDeg,
  }

  if (params.waypointCount < 2) {
    return {
      status: 'unavailable_no_route',
      speed,
      shift,
      reserve,
      slopeConcernDeg,
      distanceKm: null,
      rawHours: null,
      effectiveHours: null,
      solsRequired: null,
      briefingEvaAssumptions: baseAssumptions,
    }
  }

  const eligible = evaluateRouteEvalEligibility({
    routeEvaluation: params.routeEvaluation,
    evalMeta: params.evalMeta,
    regionId: params.regionId,
    dtmKey: params.dtmKey,
    waypointKey: params.waypointKey,
  })

  if (!eligible || !params.routeEvaluation) {
    return {
      status: 'unavailable_unverified_convention',
      speed,
      shift,
      reserve,
      slopeConcernDeg,
      distanceKm: null,
      rawHours: null,
      effectiveHours: null,
      solsRequired: null,
      briefingEvaAssumptions: baseAssumptions,
    }
  }

  const distanceKm = params.routeEvaluation.total_distance_m / 1000
  const rawHours = distanceKm / speed
  const effectiveHours = params.routeEvaluation.estimated_eva.with_contingency_h
  const solsRequired = Math.max(1, Math.ceil(effectiveHours / shift))
  return {
    status: 'declared_convention_route_evaluation',
    speed,
    shift,
    reserve,
    slopeConcernDeg,
    distanceKm,
    rawHours,
    effectiveHours,
    solsRequired,
    briefingEvaAssumptions: {
      ...baseAssumptions,
      distanceKm,
      rawHours,
      effectiveHours,
      solsRequired,
    },
  }
}

export const FALLBACK_LEGS_PREVIEW_NOTICE =
  'Unverified preview — coordinate convention unspecified. Distances and bearings below are NOT verified Mars geodesic measurements.'

export function formatFallbackLegMethodLabel(method: 'vincenty_ellipsoid' | 'spherical_fallback'): string {
  return method === 'vincenty_ellipsoid'
    ? 'Unverified preview (Vincenty, convention unspecified)'
    : 'Unverified preview (spherical fallback, convention unspecified)'
}
