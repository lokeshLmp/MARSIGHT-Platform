import type { ElevationProfile, TerrainWindowAnalysis } from './terrainApi'
import type { MarsLayerDefinition } from './marsBasemaps'
import type { ExplorationLevelId } from './marsExplorationLevels'
import type { MarsRegionConfig } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'

export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface ScientificContextPayload {
  active_view?: string
  selected_coord?: { lat_deg: number; lon_deg: number }
  exploration_level?: ExplorationLevelId
  camera_altitude_km?: number
  active_layer?: {
    id: string
    title: string
    nominal_resolution: string
    data_type?: string
  }
  selected_item_id?: string
  selected_collection?:
    | 'hirise_dtm'
    | 'ctx_dtm'
    | 'hirise_obs'
    | 'mro_hirise_socet_dtms'
    | 'mro_ctx_controlled_usgs_dtms'
    | 'mro_hirise_uncontrolled_observations'
  bbox?: [number, number, number, number]
  terrain_window?: {
    item_id: string
    collection: string
    valid_pixels: number
    nodata_pixels: number
    spacing_m_used?: number
    elevation_min_m?: number | null
    elevation_max_m?: number | null
    elevation_mean_m?: number | null
    mean_slope_deg?: number | null
    max_slope_deg?: number | null
    gentle_cells?: number
    moderate_cells?: number
    steep_cells?: number
    very_steep_cells?: number
    elevation_units?: string | null
    stac_item_url?: string
    asset_url?: string
  }
  elevation_profile?: {
    item_id: string
    collection: string
    requested_samples: number
    valid_samples: number
    min_elevation_m?: number | null
    max_elevation_m?: number | null
    relief_m?: number | null
    total_distance_m?: number | null
    distance_units: string
    stac_item_url?: string
    asset_url?: string
  }
  waypoints?: Array<{ label: string; lat_deg: number; lon_deg: number }>
  discovered_item_ids?: string[]
}

export interface ExecutedToolTrace {
  tool: string
  status: 'ok' | 'unavailable' | 'skipped'
  summary: string
  elapsed_ms: number
}

export interface CitationReference {
  dataset_id: string
  source_organization: string
  observation_id?: string | null
  api_resource: string
  source_url?: string | null
  note?: string | null
}

export interface StructuredScientificAnswer {
  direct_answer: string
  scientific_explanation: string
  supporting_observations: string[]
  relevant_measurements: string[]
  data_provenance: string[]
  limitations_and_uncertainty: string[]
  suggested_next_investigation: string[]
}

export interface IntelligenceQueryResponse {
  conversation_id?: string | null
  provider_status: 'claude_enabled' | 'disabled' | 'provider_fallback'
  model: string
  evidence_mode: 'retrieved_data' | 'conceptual_science' | 'mixed'
  tools_executed: ExecutedToolTrace[]
  structured: StructuredScientificAnswer
  citations: CitationReference[]
  measured_context: Record<string, unknown>
  verification_notice: string
}

export interface StoredIntelligenceMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  response?: IntelligenceQueryResponse
  error?: string
}

export interface IntelligenceConversation {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messages: StoredIntelligenceMessage[]
}

export const MAPPED_COLLECTION_NAMES = new Set([
  'hirise_dtm',
  'ctx_dtm',
  'hirise_obs',
  'mro_hirise_socet_dtms',
  'mro_ctx_controlled_usgs_dtms',
  'mro_hirise_uncontrolled_observations',
])

export function getSuggestedResearchQuestions(
  region?: Pick<MarsRegionConfig, 'id' | 'shortName'> | null,
): string[] {
  const regionName = region?.shortName?.trim()
  if (!regionName) {
    return [
      'Explain the geological context of the selected region.',
      'Compare available terrain observations for this region.',
      'Explain the elevation profile of the selected DTM.',
      'What are the limitations of this dataset?',
      'Which available observations could support further investigation?',
    ]
  }

  const subject = region?.id === 'south-polar' ? `the ${regionName}` : regionName
  return [
    `Explain the geological context of ${subject}.`,
    `Compare available terrain observations for ${subject}.`,
    `Explain the elevation profile of the selected ${regionName} DTM.`,
    `What are the dataset limitations for ${subject}?`,
    `Which available observations could support further investigation in ${subject}?`,
  ]
}

export const SUGGESTED_RESEARCH_QUESTIONS: readonly string[] = getSuggestedResearchQuestions(null)

export const STORAGE_KEY = 'marsight-intelligence-conversations-v1'
export const MAX_SAVED_CONVERSATIONS = 16
export const MAX_MESSAGES_PER_CONVERSATION = 40

function finiteNums(values: Array<number | null | undefined>): number[] {
  return values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
}

export function summarizeWindowForContext(win: TerrainWindowAnalysis): ScientificContextPayload['terrain_window'] {
  const flatElev = finiteNums(win.elevation.flat())
  const minElev = flatElev.length > 0 ? Math.min(...flatElev) : null
  const maxElev = flatElev.length > 0 ? Math.max(...flatElev) : null
  const meanElev = flatElev.length > 0 ? flatElev.reduce((a, b) => a + b, 0) / flatElev.length : null
  const itemId = win.product?.item_id ?? win.item_id ?? 'unknown-item'
  const collection = win.product?.collection ?? win.collection ?? 'mro_hirise_socet_dtms'
  return {
    item_id: itemId,
    collection,
    valid_pixels: win.valid_pixels,
    nodata_pixels: win.nodata_pixels,
    spacing_m_used: win.spacing_m_used,
    elevation_min_m: minElev,
    elevation_max_m: maxElev,
    elevation_mean_m: meanElev,
    mean_slope_deg: win.slope_distribution?.mean_slope_deg ?? null,
    max_slope_deg: win.slope_distribution?.max_slope_deg ?? null,
    gentle_cells: win.slope_distribution?.gentle_lt_5_deg,
    moderate_cells: win.slope_distribution?.moderate_5_to_15_deg,
    steep_cells: win.slope_distribution?.steep_15_to_25_deg,
    very_steep_cells: win.slope_distribution?.very_steep_gte_25_deg,
    elevation_units: win.elevation_units ?? win.product?.elevation_units ?? null,
    stac_item_url: win.stac_item_url,
    asset_url: win.asset_url,
  }
}

export function summarizeProfileForContext(prof: ElevationProfile): ScientificContextPayload['elevation_profile'] {
  const validElevs = finiteNums(prof.samples.map((s) => s.elevation))
  const hasMeters = prof.samples.some((s) => typeof s.distance_m === 'number' && Number.isFinite(s.distance_m))
  const lastSample = prof.samples[prof.samples.length - 1]
  const totalDist = lastSample ? (lastSample.distance_m ?? lastSample.distance_crs_units) : null
  const itemId = prof.product?.item_id ?? prof.item_id ?? 'unknown-item'
  const collection = prof.product?.collection ?? prof.collection ?? 'mro_hirise_socet_dtms'
  return {
    item_id: itemId,
    collection,
    requested_samples: Math.max(2, prof.samples.length),
    valid_samples: validElevs.length,
    min_elevation_m: validElevs.length > 0 ? Math.min(...validElevs) : null,
    max_elevation_m: validElevs.length > 0 ? Math.max(...validElevs) : null,
    relief_m: validElevs.length > 0 ? Math.max(...validElevs) - Math.min(...validElevs) : null,
    total_distance_m: typeof totalDist === 'number' && Number.isFinite(totalDist) ? totalDist : null,
    distance_units: hasMeters ? 'metres' : 'raw CRS units (not verified metres)',
    stac_item_url: prof.stac_item_url,
    asset_url: prof.asset_url,
  }
}

export function buildScientificContext(input: {
  selectedCoord: MarsCoordinate | null
  explorationLevel: ExplorationLevelId
  cameraAltitudeKm: number
  activeLayer: MarsLayerDefinition | null
  selectedItemId?: string | null
  selectedCollection?: string | null
  terrainWindow?: TerrainWindowAnalysis | null
  elevationProfile?: ElevationProfile | null
  waypoints?: Array<{ label: string; latDeg: number; lonDeg: number }>
  discoveredItemIds?: string[]
}): ScientificContextPayload {
  const ctx: ScientificContextPayload = {
    active_view: 'intelligence',
    exploration_level: input.explorationLevel,
    camera_altitude_km: Math.round(input.cameraAltitudeKm * 10) / 10,
  }
  if (input.selectedCoord) {
    ctx.selected_coord = {
      lat_deg: Number(input.selectedCoord.latDeg.toFixed(5)),
      lon_deg: Number(input.selectedCoord.lonDeg.toFixed(5)),
    }
  }
  if (input.activeLayer) {
    ctx.active_layer = {
      id: input.activeLayer.id,
      title: input.activeLayer.label,
      nominal_resolution: input.activeLayer.resolutionLabel,
      data_type: input.activeLayer.dataTypeLabel,
    }
  }
  if (input.selectedItemId && /^[A-Za-z0-9][A-Za-z0-9_.\-]{0,159}$/.test(input.selectedItemId)) {
    ctx.selected_item_id = input.selectedItemId
  }
  if (input.selectedCollection && MAPPED_COLLECTION_NAMES.has(input.selectedCollection)) {
    ctx.selected_collection = input.selectedCollection as ScientificContextPayload['selected_collection']
  }
  if (input.terrainWindow) {
    ctx.terrain_window = summarizeWindowForContext(input.terrainWindow)
  }
  if (input.elevationProfile) {
    ctx.elevation_profile = summarizeProfileForContext(input.elevationProfile)
  }
  if (input.waypoints && input.waypoints.length > 0) {
    ctx.waypoints = input.waypoints.slice(0, 25).map((wp) => ({
      label: wp.label.slice(0, 80) || 'Waypoint',
      lat_deg: Number(wp.latDeg.toFixed(5)),
      lon_deg: Number(wp.lonDeg.toFixed(5)),
    }))
  }
  if (input.discoveredItemIds && input.discoveredItemIds.length > 0) {
    ctx.discovered_item_ids = input.discoveredItemIds.slice(0, 20)
  }
  return ctx
}

export function createNewConversation(title = 'New research session'): IntelligenceConversation {
  const now = new Date().toISOString()
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    createdAt: now,
    updatedAt: now,
    messages: [],
  }
}

export function loadSavedConversations(storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null): IntelligenceConversation[] {
  if (!storage) return [createNewConversation()]
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return [createNewConversation()]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return [createNewConversation()]
    const valid = parsed.filter(
      (c): c is IntelligenceConversation =>
        Boolean(c && typeof c.id === 'string' && typeof c.title === 'string' && Array.isArray(c.messages)),
    )
    return valid.length > 0 ? valid.slice(0, MAX_SAVED_CONVERSATIONS) : [createNewConversation()]
  } catch {
    return [createNewConversation()]
  }
}

export function saveConversations(
  conversations: IntelligenceConversation[],
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): void {
  if (!storage) return
  try {
    const trimmed = conversations.slice(0, MAX_SAVED_CONVERSATIONS).map((c) => ({
      ...c,
      messages: c.messages.slice(-MAX_MESSAGES_PER_CONVERSATION),
    }))
    storage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    /* Ignore storage quota limits gracefully. */
  }
}

export function formatResponseAsMarkdown(answer: StructuredScientificAnswer, citations: CitationReference[], notice: string): string {
  const lines: string[] = [
    `## Direct Answer`,
    answer.direct_answer,
    '',
    `## Scientific Explanation`,
    answer.scientific_explanation,
  ]
  if (answer.supporting_observations.length > 0) {
    lines.push('', '## Supporting Observations', ...answer.supporting_observations.map((o) => `- ${o}`))
  }
  if (answer.relevant_measurements.length > 0) {
    lines.push('', '## Relevant Measurements', ...answer.relevant_measurements.map((m) => `- ${m}`))
  }
  if (answer.data_provenance.length > 0) {
    lines.push('', '## Data Provenance', ...answer.data_provenance.map((p) => `- ${p}`))
  }
  if (answer.limitations_and_uncertainty.length > 0) {
    lines.push('', '## Limitations & Uncertainty', ...answer.limitations_and_uncertainty.map((l) => `- ${l}`))
  }
  if (citations.length > 0) {
    lines.push(
      '',
      '## Source References',
      ...citations.map(
        (c) => `- **${c.observation_id || c.dataset_id}** (${c.source_organization}) — \`${c.api_resource}\`${c.source_url ? ` — ${c.source_url}` : ''}`,
      ),
    )
  }
  lines.push('', `_${notice}_`)
  return lines.join('\n')
}
