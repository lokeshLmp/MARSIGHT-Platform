import { apiFetchJson } from '../shared/apiClient'

export type TerrainProductInfo = {
  item_id: string
  collection: string
  instrument: string
  mission: string
  producer: string
  target: string
  region: string
  resolution_m_per_pixel: number
  elevation_units: string
  vertical_datum: string
}

export type TerrainRasterInfo = {
  width: number
  height: number
  band_count: number
  dtype: string
  crs_wkt: string | null
  crs_linear_unit: string | null
  transform: number[]
  resolution: number[]
  nodata: number | null
  bounds: number[]
}

export type TerrainStatistics = {
  product: TerrainProductInfo
  raster: TerrainRasterInfo
  valid_pixels: number
  nodata_pixels: number
  total_pixels: number
  minimum: number
  maximum: number
  mean: number
  population_standard_deviation: number
  algorithm: string
  provenance: { sources: string[]; processed_at: string; method: string; nodata_treatment: string; limitations: string[] }
}

export type SlopeDistribution = {
  valid_cells: number
  gentle_lt_5_deg: number
  moderate_5_to_15_deg: number
  steep_15_to_25_deg: number
  very_steep_gte_25_deg: number
  mean_slope_deg: number | null
  max_slope_deg: number | null
}

export type TerrainWindowAnalysis = {
  product: TerrainProductInfo
  raster: TerrainRasterInfo
  col_off: number
  row_off: number
  width: number
  height: number
  sun_azimuth_deg: number
  sun_altitude_deg: number
  elevation: (number | null)[][]
  slope_degrees: (number | null)[][]
  aspect_degrees_clockwise_from_north: (number | null)[][]
  hillshade_0_255: (number | null)[][]
  slope_distribution?: SlopeDistribution
  valid_pixels: number
  nodata_pixels: number
  algorithm: string
  provenance: { sources: string[]; processed_at: string; method: string; nodata_treatment: string; limitations: string[] }
}

export type RegisteredProductSummary = {
  product: TerrainProductInfo
  raster_status: string
  raster_status_detail: string
}

export type ElevationProfile = {
  product: TerrainProductInfo
  samples: { column: number; row: number; distance_crs_units: number; elevation: number | null }[]
  provenance: { sources: string[]; processed_at: string; method: string; nodata_treatment: string; limitations: string[] }
}

export type ProductProvenance = {
  product: TerrainProductInfo
  raster_status: string
  raster_status_detail: string
  expected_dimensions: {
    width: number
    height: number
    band_count: number
    dtype: string
    pds_map_scale_m_per_pixel: number
    nodata_sentinel: number
  }
  raster: TerrainRasterInfo | null
  provenance: { sources: string[]; processed_at: string; method: string; nodata_treatment: string; limitations: string[] }
}

export const REGISTERED_PRODUCT_ID = 'DTEPD_076532_0920_076203_0920_A01'

const TERRAIN_STATUS_MESSAGES: Record<number, string> = {
  503: 'The approved raster is not configured or is unavailable on the backend.',
  404: 'This product is not registered by the backend.',
  422: 'The processing request was rejected. Check the pixel coordinates and window size.',
}

export function listRegisteredProducts(signal?: AbortSignal): Promise<RegisteredProductSummary[]> {
  return apiFetchJson<RegisteredProductSummary[]>('/api/v1/dtm', {
    signal,
    statusMessages: TERRAIN_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT registry endpoint could not be reached.',
  })
}

export function getTerrainStatistics(signal?: AbortSignal, itemId = REGISTERED_PRODUCT_ID): Promise<TerrainStatistics> {
  return apiFetchJson<TerrainStatistics>(`/api/v1/dtm/${encodeURIComponent(itemId)}/statistics`, {
    signal,
    statusMessages: TERRAIN_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT processing service could not be reached.',
  })
}

export function getTerrainWindow(
  params: {
    colOff: number
    rowOff: number
    width: number
    height: number
    sunAzimuthDeg?: number
    sunAltitudeDeg?: number
  },
  signal?: AbortSignal,
  itemId = REGISTERED_PRODUCT_ID,
): Promise<TerrainWindowAnalysis> {
  const query = new URLSearchParams({
    col_off: String(params.colOff),
    row_off: String(params.rowOff),
    width: String(params.width),
    height: String(params.height),
    sun_azimuth_deg: String(params.sunAzimuthDeg ?? 315),
    sun_altitude_deg: String(params.sunAltitudeDeg ?? 45),
  })
  return apiFetchJson<TerrainWindowAnalysis>(`/api/v1/dtm/${encodeURIComponent(itemId)}/window?${query.toString()}`, {
    signal,
    statusMessages: TERRAIN_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT processing service could not be reached.',
  })
}

export function getElevationProfile(
  startCol: number,
  startRow: number,
  endCol: number,
  endRow: number,
  signal?: AbortSignal,
  itemId = REGISTERED_PRODUCT_ID,
): Promise<ElevationProfile> {
  const query = new URLSearchParams({
    start_col: String(startCol),
    start_row: String(startRow),
    end_col: String(endCol),
    end_row: String(endRow),
    samples: '128',
  })
  return apiFetchJson<ElevationProfile>(`/api/v1/dtm/${encodeURIComponent(itemId)}/profile?${query.toString()}`, {
    signal,
    statusMessages: TERRAIN_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT processing service could not be reached.',
  })
}

export function getProductProvenance(signal?: AbortSignal, itemId = REGISTERED_PRODUCT_ID): Promise<ProductProvenance> {
  return apiFetchJson<ProductProvenance>(`/api/v1/dtm/${encodeURIComponent(itemId)}/provenance`, {
    signal,
    statusMessages: TERRAIN_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT provenance endpoint could not be reached.',
  })
}
