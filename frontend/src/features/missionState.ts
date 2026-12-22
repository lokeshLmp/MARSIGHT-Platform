import type { MarsRegionConfig, RegionDtmRef } from '../shared/marsRegions'
import type { RouteComparisonRow, RouteEvaluationResult, TerrainWindowAnalysis } from './terrainApi'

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

export function formatComparisonDtmLabel(row: RouteComparisonRow): string {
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
