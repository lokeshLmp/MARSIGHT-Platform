import { apiFetchJson } from '../shared/apiClient'
import type { ScientificSourceMetadata } from '../shared/dataMetadata'

type Provenance = {
  source_organisation: string
  retrieved_at: string
  processing_method: string
  limitations: string[]
  experimental: boolean
  sources: string[]
}

export type DatasetAsset = {
  key: string
  title: string | null
  media_type: string | null
  roles: string[]
  href: string
}

export type DatasetItem = {
  item_id: string
  collection: string
  product_kind?: 'dtm' | 'optical_observation' | 'thermal_mosaic'
  has_dtm_asset?: boolean
  title: string | null
  footprint: GeoJSONPolygon | null
  bbox: number[] | null
  acquisition_date: string | null
  acquisition_date_note: string
  mission: string | null
  instrument: string | null
  resolution_m: number | null
  resolution_note: string
  stac_item_url: string
  assets?: DatasetAsset[]
  license: string | null
  limitations: string[]
  provenance: Provenance
  source_metadata?: ScientificSourceMetadata | null
}

export type GeoJSONPolygon = {
  type: string
  coordinates: unknown
}

export type DtmMetadata = {
  item_id: string
  collection: string
  title: string | null
  stac_item_url: string
  raster: {
    width: number
    height: number
    band_count: number
    dtype: string
    crs: { name: string | null; epsg: number | null; linear_unit: string | null }
    pixel_size: { x: number; y: number; unit: string | null }
    nodata: number | null
    nodata_source: string
  }
  elevation_units: { value: string | null; confirmed: boolean; note: string }
  vertical_reference: { value: string | null; confirmed: boolean; documented_reference: string | null; note: string }
  consistency_checks: string[]
  provenance: Provenance
}

export type DatasetsResponse = {
  query: { bbox: number[]; collections: string[]; limit_per_collection: number; page?: number }
  collections: { collection: string; status: 'ok' | 'unavailable'; matched: number | null; returned: number; error: string | null }[]
  items: DatasetItem[]
  coverage_note: string
  provenance: Provenance
}

const CATALOGUE_STATUS_MESSAGES: Record<number, string> = {
  404: 'The requested dataset or DTM asset was not found.',
  422: 'The query was not accepted. Check the bounding box and selected collection.',
  502: 'The selected dataset was discovered, but its raster asset is not accessible.',
  503: 'The USGS STAC source is temporarily unavailable.',
  504: 'The DTM header read timed out. Try again later.',
}

export function discoverDatasets(
  bbox: string,
  collection: string,
  limit = 10,
  signal?: AbortSignal,
  page = 1,
  wrapAntimeridian = false,
): Promise<DatasetsResponse> {
  const params = new URLSearchParams({ bbox, collection, limit: String(limit) })
  if (page > 1) params.set('page', String(page))
  if (wrapAntimeridian) params.set('wrap_antimeridian', 'true')
  return apiFetchJson<DatasetsResponse>(`/datasets?${params.toString()}`, {
    signal,
    timeoutMs: 30_000,
    statusMessages: CATALOGUE_STATUS_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Dataset discovery and metadata services cannot be reached.',
  })
}

function normalizeCollectionParam(collection: string): string {
  if (collection === 'mro_hirise_socet_dtms') return 'hirise_dtm'
  if (collection === 'mro_ctx_controlled_usgs_dtms') return 'ctx_dtm'
  return collection
}

export function getDtmMetadata(item: DatasetItem, signal?: AbortSignal): Promise<DtmMetadata> {
  const collectionParam = normalizeCollectionParam(item.collection)
  return apiFetchJson<DtmMetadata>(
    `/dtm/${encodeURIComponent(item.item_id)}/metadata?collection=${encodeURIComponent(collectionParam)}`,
    {
      signal,
      timeoutMs: 45_000,
      statusMessages: CATALOGUE_STATUS_MESSAGES,
      networkErrorMessage:
        'The MARSIGHT API is currently unavailable. Raster header inspection cannot be reached.',
    },
  )
}
