import { apiFetchJson } from '../shared/apiClient'

export type TerrainAssistantResponse = {
  item_id: string
  model: string
  measured: {
    product: { instrument: string; mission: string; region: string; elevation_units: string; vertical_datum: string }
    statistics: { valid_pixels: number; nodata_pixels: number; minimum: number; maximum: number; mean: number; population_standard_deviation: number }
    window: {
      pixel_bounds: { col_off: number; row_off: number; width: number; height: number }
      elevation: { valid_cells: number; minimum: number | null; maximum: number | null; mean: number | null }
      slope_degrees: { valid_cells: number; minimum: number | null; maximum: number | null; mean: number | null }
      aspect_degrees_clockwise_from_north: { valid_cells: number; minimum: number | null; maximum: number | null; circular_mean: number | null }
      hillshade_0_255: { valid_cells: number; minimum: number | null; maximum: number | null; mean: number | null }
    }
    profile: { sample_count: number; valid_sample_count: number; elevation_range: number[] | null; distance_units: string } | null
    provenance: { sources: string[]; statistics_method: string; window_method: string; limitations: string[]; nodata_treatment: string }
  }
  interpretation: { summary: string; observations: string[]; limitations: string[] }
  verification_notice: string
}

export async function requestTerrainExplanation(
  input: {
    item_id: string
    window?: { colOff: number; rowOff: number; width: number; height: number }
    profile?: { startCol: number; startRow: number; endCol: number; endRow: number }
    focusQuestion?: string
  },
  signal?: AbortSignal,
): Promise<TerrainAssistantResponse> {
  const body: Record<string, number | string> = {
    item_id: input.item_id,
    col_off: input.window?.colOff ?? 0,
    row_off: input.window?.rowOff ?? 0,
    width: input.window?.width ?? 32,
    height: input.window?.height ?? 32,
  }
  if (input.profile) {
    body.profile_start_col = input.profile.startCol
    body.profile_start_row = input.profile.startRow
    body.profile_end_col = input.profile.endCol
    body.profile_end_row = input.profile.endRow
  }
  if (input.focusQuestion?.trim()) {
    body.focus_question = input.focusQuestion.trim()
  }
  return apiFetchJson<TerrainAssistantResponse>('/api/assistant/terrain-summary', {
    method: 'POST',
    body,
    signal,
    timeoutMs: 35_000,
    networkErrorMessage: 'The MARSIGHT API is currently unavailable. AI terrain interpretation cannot be reached.',
    statusMessages: {
      402: 'The Claude workspace reached a billing or usage limit. Check its spending controls.',
      404: 'This dataset is not registered by the backend.',
      422: 'The terrain request was invalid. Check the selected window and profile coordinates.',
      429: 'The research assistant is rate-limited. Wait a minute before trying again.',
      503: 'AI interpretation is disabled by the current project configuration or the local raster is unconfigured.',
      504: 'Claude did not respond before the request timed out. Try again later.',
    },
  })
}
