import { apiFetchJson, apiUrl } from '../shared/apiClient'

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

export type SlopeDistribution = {
  valid_cells: number
  gentle_lt_5_deg: number
  moderate_5_to_15_deg: number
  steep_15_to_25_deg: number
  very_steep_gte_25_deg: number
  mean_slope_deg: number | null
  max_slope_deg: number | null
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

export type TerrainWindowAnalysis = {
  product?: TerrainProductInfo
  item_id?: string
  collection?: string
  title?: string | null
  stac_item_url?: string
  asset_url?: string
  raster: TerrainRasterInfo
  col_off: number
  row_off: number
  width: number
  height: number
  sun_azimuth_deg: number
  sun_altitude_deg: number
  spacing_m_used?: number
  elevation_units?: string | null
  elevation_units_confirmed?: boolean
  stac_statistics?: { minimum?: number; maximum?: number; mean?: number; stddev?: number; valid_percent?: number } | null
  sampled_col?: number | null
  sampled_row?: number | null
  sampled_lon_deg?: number | null
  sampled_lat_deg?: number | null
  lonlat_bounds?: number[] | null
  elevation: (number | null)[][]
  slope_degrees: (number | null)[][]
  aspect_degrees_clockwise_from_north: (number | null)[][]
  hillshade_0_255: (number | null)[][]
  slope_distribution?: SlopeDistribution
  valid_pixels: number
  nodata_pixels: number
  processing_ms?: number | null
  algorithm: string
  provenance: { sources: string[]; processed_at: string; method: string; nodata_treatment: string; limitations: string[] }
}

export type ElevationProfile = {
  product?: TerrainProductInfo
  item_id?: string
  collection?: string
  stac_item_url?: string
  asset_url?: string
  elevation_units?: string | null
  elevation_units_confirmed?: boolean
  lonlat_bounds?: number[] | null
  samples: { column: number; row: number; distance_crs_units: number; distance_m?: number | null; elevation: number | null }[]
  processing_ms?: number | null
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

export type RegisteredProductSummary = {
  product: TerrainProductInfo
  raster_status: string
  raster_status_detail: string
}

export const REGISTERED_PRODUCT_ID = 'DTEPD_076532_0920_076203_0920_A01'

const LOCAL_TERRAIN_MESSAGES: Record<number, string> = {
  503: 'The API is online, but no local raster dataset (MARSIGHT_DTM_PATH) is configured for full-raster statistics.',
  404: 'This product is not registered by the backend.',
  422: 'The processing request was rejected. Check the pixel coordinates and window bounds.',
}

export function normalizeCogCollection(collection: string): 'hirise_dtm' | 'ctx_dtm' {
  return collection === 'ctx_dtm' || collection === 'mro_ctx_controlled_usgs_dtms' ? 'ctx_dtm' : 'hirise_dtm'
}

export function buildCogPreviewUrl(params: {
  itemId: string
  collection: string
  mode?: 'hillshade' | 'elevation_relief'
  maxDim?: number
}): string {
  const query = new URLSearchParams({
    collection: normalizeCogCollection(params.collection),
    mode: params.mode ?? 'hillshade',
    max_dim: String(params.maxDim ?? 384),
  })
  return apiUrl(`/api/v1/dtm/${encodeURIComponent(params.itemId)}/cog-preview.png?${query.toString()}`)
}

const REMOTE_COG_MESSAGES: Record<number, string> = {
  404: 'This dataset or its elevation asset was not found in USGS STAC.',
  422: 'The requested window or profile extends outside the GeoTIFF bounds or exceeds safe limits.',
  502: 'The selected dataset was discovered, but its remote GeoTIFF asset could not be accessed.',
  503: 'The USGS STAC metadata service is temporarily unavailable.',
  504: 'The remote GeoTIFF range request timed out. Try a smaller window or retry.',
}

export function listRegisteredProducts(signal?: AbortSignal): Promise<RegisteredProductSummary[]> {
  return apiFetchJson<RegisteredProductSummary[]>('/api/v1/dtm', {
    signal,
    statusMessages: LOCAL_TERRAIN_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
  })
}

export function getTerrainStatistics(signal?: AbortSignal, itemId = REGISTERED_PRODUCT_ID): Promise<TerrainStatistics> {
  return apiFetchJson<TerrainStatistics>(`/api/v1/dtm/${encodeURIComponent(itemId)}/statistics`, {
    signal,
    statusMessages: LOCAL_TERRAIN_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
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
    statusMessages: LOCAL_TERRAIN_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
  })
}

export function getRemoteCogWindow(
  params: {
    itemId: string
    collection: string
    colOff: number
    rowOff: number
    width: number
    height: number
    sunAzimuthDeg?: number
    sunAltitudeDeg?: number
  },
  signal?: AbortSignal,
): Promise<TerrainWindowAnalysis> {
  const query = new URLSearchParams({
    collection: params.collection,
    col_off: String(params.colOff),
    row_off: String(params.rowOff),
    width: String(params.width),
    height: String(params.height),
    sun_azimuth_deg: String(params.sunAzimuthDeg ?? 315),
    sun_altitude_deg: String(params.sunAltitudeDeg ?? 45),
  })
  return apiFetchJson<TerrainWindowAnalysis>(
    `/api/v1/dtm/${encodeURIComponent(params.itemId)}/cog-window?${query.toString()}`,
    {
      signal,
      timeoutMs: 45_000,
      statusMessages: REMOTE_COG_MESSAGES,
      networkErrorMessage:
        'The MARSIGHT API is currently unavailable. Remote GeoTIFF range analysis cannot be reached.',
    },
  )
}

export function getRemoteCogWindowAt(
  params: {
    itemId: string
    collection: string
    lonDeg: number
    latDeg: number
    width: number
    height: number
    sunAzimuthDeg?: number
    sunAltitudeDeg?: number
  },
  signal?: AbortSignal,
): Promise<TerrainWindowAnalysis> {
  const query = new URLSearchParams({
    collection: params.collection,
    lon_deg: String(params.lonDeg),
    lat_deg: String(params.latDeg),
    width: String(params.width),
    height: String(params.height),
    sun_azimuth_deg: String(params.sunAzimuthDeg ?? 315),
    sun_altitude_deg: String(params.sunAltitudeDeg ?? 45),
  })
  return apiFetchJson<TerrainWindowAnalysis>(
    `/api/v1/dtm/${encodeURIComponent(params.itemId)}/cog-window-at?${query.toString()}`,
    {
      signal,
      timeoutMs: 45_000,
      statusMessages: REMOTE_COG_MESSAGES,
      networkErrorMessage:
        'The MARSIGHT API is currently unavailable. Geographic GeoTIFF coordinate sampling cannot be reached.',
    },
  )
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
    statusMessages: LOCAL_TERRAIN_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
  })
}

export function getRemoteCogProfile(
  params: {
    itemId: string
    collection: string
    startCol: number
    startRow: number
    endCol: number
    endRow: number
    samples?: number
  },
  signal?: AbortSignal,
): Promise<ElevationProfile> {
  const query = new URLSearchParams({
    collection: params.collection,
    start_col: String(params.startCol),
    start_row: String(params.startRow),
    end_col: String(params.endCol),
    end_row: String(params.endRow),
    samples: String(params.samples ?? 128),
  })
  return apiFetchJson<ElevationProfile>(
    `/api/v1/dtm/${encodeURIComponent(params.itemId)}/cog-profile?${query.toString()}`,
    {
      signal,
      timeoutMs: 45_000,
      statusMessages: REMOTE_COG_MESSAGES,
      networkErrorMessage:
        'The MARSIGHT API is currently unavailable. Remote GeoTIFF profile sampling cannot be reached.',
    },
  )
}

export function getRemoteCogProfileBetween(
  params: {
    itemId: string
    collection: string
    startLonDeg: number
    startLatDeg: number
    endLonDeg: number
    endLatDeg: number
    samples?: number
  },
  signal?: AbortSignal,
): Promise<ElevationProfile> {
  const query = new URLSearchParams({
    collection: params.collection,
    start_lon_deg: String(params.startLonDeg),
    start_lat_deg: String(params.startLatDeg),
    end_lon_deg: String(params.endLonDeg),
    end_lat_deg: String(params.endLatDeg),
    samples: String(params.samples ?? 128),
  })
  return apiFetchJson<ElevationProfile>(
    `/api/v1/dtm/${encodeURIComponent(params.itemId)}/cog-profile-between?${query.toString()}`,
    {
      signal,
      timeoutMs: 45_000,
      statusMessages: REMOTE_COG_MESSAGES,
      networkErrorMessage:
        'The MARSIGHT API is currently unavailable. Geographic GeoTIFF profile sampling cannot be reached.',
    },
  )
}

export function getProductProvenance(signal?: AbortSignal, itemId = REGISTERED_PRODUCT_ID): Promise<ProductProvenance> {
  return apiFetchJson<ProductProvenance>(`/api/v1/dtm/${encodeURIComponent(itemId)}/provenance`, {
    signal,
    statusMessages: LOCAL_TERRAIN_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Provenance metadata cannot be reached.',
  })
}
