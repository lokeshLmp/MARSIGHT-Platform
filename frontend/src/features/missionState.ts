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
