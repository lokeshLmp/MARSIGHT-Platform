import { apiFetchJson, apiUrl } from '../shared/apiClient'
import type { ScientificSourceMetadata } from '../shared/dataMetadata'
import {
  preparePlanetodeticForMars24,
  UnverifiedCoordinateConventionError,
  type BearingStatus,
  type CesiumRenderingCoord,
  type GeodesicMethod,
  type LatitudeConventionLiteral,
  type PlanetocentricCoord,
  type PlanetodeticCoord,
  type TerrainCrsCoord,
  type UnknownCoord,
} from '../shared/planetaryMath'
import type { EvidenceCategory, ScientificEvidenceRecord } from '../shared/scientificEvidence'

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
  acquisition_datetime?: string | null
  acquisition_datetime_verified?: boolean
  acquisition_datetime_status?: string
  acquisition_datetime_note?: string | null
  vertical_reference?: string
  software_versions?: Record<string, string>
  processing_status?: string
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
  requested_samples?: number
  valid_samples?: number
  nodata_samples?: number
  sample_spacing_m?: number | null
  interpolation_method?: string
  acquisition_datetime?: string | null
  acquisition_datetime_verified?: boolean
  acquisition_datetime_status?: string
  acquisition_datetime_note?: string | null
  vertical_reference?: string
  software_versions?: Record<string, string>
  processing_status?: string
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
  429: 'Rate limit reached for terrain COG processing. Wait briefly (see Retry-After) before retrying.',
  502: 'Transient upstream error: the dataset was discovered, but its remote GeoTIFF asset could not be reached. This does NOT indicate missing terrain coverage — retry in a moment.',
  503: 'The USGS STAC metadata service is temporarily unavailable. Retry in a moment; this is a service interruption, not an empty coverage result.',
  504: 'The remote GeoTIFF range request timed out. Wait a moment and retry, or try a smaller window / coarser sample interval. This does NOT indicate missing terrain coverage.',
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

export type RouteClassification =
  | 'Evaluated with available terrain data'
  | 'Elevated terrain concern'
  | 'Incomplete terrain evidence'
  | 'Not evaluated'
  | 'Requires additional observation'

export type SourceConventionProvenanceOut = {
  authority: string
  document_url_or_id: string
  verification_method: 'authoritative_label_inspection' | 'crs_wkt_verified' | 'owner_approved_disambiguation'
  verified_by: string
  verified_at_utc: string
}

export type CoordinateConventionSummary = {
  request_default_latitude_type?: 'planetocentric' | 'planetodetic' | null
  waypoint_source_conventions: Array<'planetocentric' | 'planetodetic' | 'unspecified_legacy'>
  waypoint_conversion_applied: Array<'planetodetic_to_planetocentric_surface_v1' | null>
  mixed_input_conventions: boolean
  canonical_calculation_frame: 'planetocentric_mars2000' | 'unverified_legacy'
  normalized_once: boolean
  normalization_warning?: string | null
  convention_declaration_status: 'explicitly_declared' | 'unspecified_legacy'
  source_convention_provenance?: SourceConventionProvenanceOut | null
  source_convention_independently_verified: boolean
}

export type RouteEvaluateInput = {
  route_name: string
  waypoints: Array<{
    label: string
    lat_deg: number
    lon_deg: number
    latitude_type?: LatitudeConventionLiteral | null
  }>
  latitude_type?: LatitudeConventionLiteral | null
  dtm_item_id?: string | null
  dtm_collection?: 'hirise_dtm' | 'ctx_dtm' | 'mro_hirise_socet_dtms' | 'mro_ctx_controlled_usgs_dtms'
  auto_discover_dtm?: boolean
  sample_interval_m?: number
  nominal_speed_kmh?: number
  slope_concern_deg?: number
  eva_shift_hours?: number
  reserve_pct?: number
}

export type LegEvaluation = {
  leg_index: number
  from_label: string
  to_label: string
  distance_m: number
  initial_bearing_deg: number | null
  calculation_method?: GeodesicMethod
  bearing_status?: BearingStatus
  converged?: boolean
  fallback_used?: boolean
  iterations?: number | null
  requested_samples: number
  in_bounds_samples: number
  valid_samples: number
  nodata_samples: number
  out_of_coverage_samples: number
  coverage_fraction: number
  elevation_gain_m: number | null
  elevation_loss_m: number | null
  min_elevation_m: number | null
  max_elevation_m: number | null
  mean_slope_deg: number | null
  max_slope_deg: number | null
  steep_intervals_count: number
  roughness_rms_m: number | null
  classification: RouteClassification
  uncertainty_notes: string[]
  samples: Array<{
    distance_m: number
    lat_deg: number
    lon_deg: number
    elevation_m: number | null
    in_dtm_bounds: boolean
  }>
  selected_dtm?: {
    item_id: string
    collection: string
    resolution_m: number | null
    overview_factor_used: number
    crs_declared: string | null
    vertical_reference: string
    stac_item_url: string
    selection_mode:
      | 'explicit'
      | 'auto_stac_coherent_hirise'
      | 'auto_stac_ranked_hirise'
      | 'auto_stac_ranked_ctx_fallback'
      | 'auto_stac_partial_fallback'
    footprint_intersection_fraction: number | null
    candidate_count_evaluated: number
  } | null
  coverage_segments?: Array<{
    state: 'valid' | 'nodata' | 'out_of_coverage'
    start_distance_m: number
    end_distance_m: number
    sample_count: number
    dtm_item_id: string | null
  }>
  evidence_basis?: EvidenceCategory
}

export type RouteEvaluationResult = {
  route_name: string
  overall_classification: RouteClassification
  dtm_used: {
    item_id: string
    collection: string
    resolution_m?: number | null
    overview_factor_used?: number
    stac_item_url?: string
    asset_url?: string
    selection_mode?: string
  } | null
  total_distance_m: number
  coverage_fraction: number
  legs: LegEvaluation[]
  cost_breakdown: {
    measured_terrain: Record<string, number | null>
    derived_terrain: Record<string, number | null>
    user_preferences: Record<string, number>
    model_assumptions: string[]
    uncertainty: {
      dtm_posting_m: number | null
      horizontal_control_baseline_m: number
      posting_smoothing_note: string
      incomplete_coverage_warning: string | null
    }
    unavailable_evidence: string[]
  }
  estimated_eva: {
    flat_time_h: number
    terrain_adjusted_time_h: number
    with_contingency_h: number
    estimated_sols: number
    note: string
  }
  processing_ms: number
  processed_at: string
  limitations: string[]
  dtm_candidates_evaluated?: Array<{
    item_id: string
    collection: string
    resolution_m: number | null
    crs_declared: string | null
    stac_item_url: string
    route_intersection_fraction: number
    per_leg_intersection: Record<string, number>
    selected_for_legs: number[]
    skipped_due_to_cap?: boolean
    selection_note: string
  }>
  stac_candidate_stats?: Array<{
    collection: string
    matched: number | null
    returned: number
    truncated: boolean
    query_limit: number
    note: string
  }>
  dtm_cap_skipped_candidates?: string[]
  dataset_transitions?: Array<{
    between_legs: [number, number]
    from_item_id: string | null
    from_collection: string | null
    from_resolution_m: number | null
    to_item_id: string | null
    to_collection: string | null
    to_resolution_m: number | null
    note: string
  }>
  route_totals_comparable?: boolean
  non_comparable_reason?: string | null
  effort_status?: 'measured_terrain_adjusted' | 'assumption_flat_geodesic_only' | 'non_comparable_cross_dtm'
  measured_terrain_effort_index?: number | null
  evidence_basis?: EvidenceCategory
  scientific_records?: ScientificEvidenceRecord[]
  distance_verified_convention?: boolean
  convention_declaration_status?: 'explicitly_declared' | 'unspecified_legacy'
  source_convention_provenance?: SourceConventionProvenanceOut | null
  source_convention_independently_verified?: boolean
  coordinate_convention_summary?: CoordinateConventionSummary | null
}

export interface GeologyIdentifyResult {
  lon_deg: number
  lat_deg: number
  crs_queried: string
  found: boolean
  unit_code: string | null
  unit_description: string | null
  spherical_area_km2: number | null
  layer_name: string
  source_scale: string
  citation: string
  source_url: string
  evidence_basis: EvidenceCategory
  retrieved_at: string
  cache_hit: boolean
  limitations: string[]
  provenance: ScientificEvidenceRecord
}

export interface MarsEphemerisResult {
  algorithm: string
  evidence_basis: EvidenceCategory
  timestamp_utc: string
  julian_date_ut: number
  julian_date_tt: number
  tt_minus_utc_sec: number
  delta_t_j2000_days: number
  mean_anomaly_deg: number
  fictitious_mean_sun_deg: number
  perturbers_pbs_deg: number
  equation_of_center_deg: number
  ls_deg: number
  season_label: string
  msd: number
  sol_number: number
  eot_deg: number
  eot_hours: number
  mst_hours: number
  mst_hms: string
  lmst_hours: number
  lmst_hms: string
  ltst_hours: number
  ltst_hms: string
  solar_declination_deg: number
  subsolar_lat_deg: number
  subsolar_lon_west_deg: number
  subsolar_lon_east_deg: number
  longitude_input_east_deg: number
  longitude_input_west_deg: number
  latitude_input_deg: number | null
  solar_zenith_deg: number | null
  solar_elevation_deg: number | null
  solar_azimuth_deg: number | null
  earth_mars_distance_status: 'unavailable_not_computed'
  earth_mars_light_time_status: 'unavailable_not_computed'
  coordinate_convention: string
  timestamp_assumption: string
  accuracy_note: string
  provenance: ScientificEvidenceRecord
}

export async function identifyGeologyUnit(
  lonDeg: number,
  latDeg: number,
  signal?: AbortSignal,
): Promise<GeologyIdentifyResult> {
  const query = new URLSearchParams({
    lon_deg: lonDeg.toFixed(6),
    lat_deg: latDeg.toFixed(6),
  })
  return apiFetchJson<GeologyIdentifyResult>(`/api/v1/geology/identify?${query.toString()}`, { signal })
}

export type SolCurveMode = 'from_timestamp' | 'local_sol'

export type IlluminationRegime =
  | 'mixed_diurnal_sampled'
  | 'always_above_horizon_sampled'
  | 'always_at_or_below_horizon_sampled'

export type GrazingRefinementStatus =
  | 'not_triggered'
  | 'refined_no_crossing_found'
  | 'refined_additional_crossing_found'
  | 'partially_refined_no_crossing_found'
  | 'partially_refined_additional_crossing_found'

export interface MarsSolCurveSample {
  sample_index: number
  timestamp_utc: string
  sol_progress_hours: number
  is_sol_end_boundary: boolean
  local_sol_number: number
  sol_number: number
  msd: number
  ls_deg: number
  lmst_hours: number
  lmst_hms: string
  ltst_hours: number
  ltst_hms: string
  solar_elevation_deg: number
  solar_zenith_deg: number
  solar_azimuth_deg: number
}

export interface MarsSolCurveIllumination {
  illumination_regime: IlluminationRegime
  classification_basis: 'fixed_288_substep_grid_unobstructed_ellipsoid'
  estimated_sun_above_ellipsoid_mars_hours: number
  duration_basis: 'fixed_grid_estimate_unobstructed_ellipsoid'
  base_grid_substeps: number
  base_grid_point_count: number
  base_grid_step_mars_minutes: number
  base_grid_crossing_count: number
  grazing_horizon_risk: boolean
  grazing_horizon_threshold_deg: number
  grazing_extremum_count: number
  grazing_refined_extremum_count: number
  grazing_unrefined_extremum_count: number
  grazing_refinement_truncated: boolean
  grazing_refined_interval_count: number
  grazing_additional_evaluations: number
  grazing_refinement_status: GrazingRefinementStatus
  grazing_refinement_note?: string
  grazing_boundary_candidate_indices: number[]
  refinement_subintervals_per_interval: number
  refinement_interior_points_per_interval: number
  refinement_step_mars_seconds: number
  refinement_step_earth_seconds: number
  sampling_limitation_note: string
}

export interface MarsSolCurveResult {
  algorithm: string
  evidence_basis: EvidenceCategory
  mode: SolCurveMode
  reference_timestamp_utc: string
  start_utc: string
  end_utc: string
  local_sol_start_number: number
  longitude_input_east_deg: number
  longitude_input_west_deg: number
  latitude_input_deg: number
  sample_count: number
  sol_duration_earth_seconds: number
  x_axis_convention: string
  periodicity_note: string
  reference_snapshot: MarsEphemerisResult
  illumination: MarsSolCurveIllumination
  samples: MarsSolCurveSample[]
  earth_mars_distance_status: 'unavailable_not_computed'
  earth_mars_light_time_status: 'unavailable_not_computed'
  coordinate_convention: string
  timestamp_assumption: string
  accuracy_note: string
  provenance: ScientificEvidenceRecord
}

type Mars24CoordinateInput =
  | PlanetocentricCoord
  | PlanetodeticCoord
  | CesiumRenderingCoord
  | TerrainCrsCoord
  | UnknownCoord

export async function fetchMarsEphemeris(
  params: {
    timestampUtc?: string
    coordinate?: Mars24CoordinateInput
    lonDeg?: number
    latDeg?: number
  } = {},
  signal?: AbortSignal,
): Promise<MarsEphemerisResult> {
  const query = new URLSearchParams()
  if (params.timestampUtc) query.set('timestamp', params.timestampUtc)
  if (params.coordinate !== undefined) {
    const odetic = preparePlanetodeticForMars24(params.coordinate)
    query.set('lon_deg', String(odetic.lonDeg))
    query.set('lat_deg', String(odetic.latDeg))
  } else if (params.lonDeg !== undefined || params.latDeg !== undefined) {
    throw new UnverifiedCoordinateConventionError(
      'Mars24 rejects untagged latDeg/lonDeg; pass a verified PlanetocentricCoord or PlanetodeticCoord.',
    )
  }
  const qs = query.toString()
  return apiFetchJson<MarsEphemerisResult>(qs ? `/api/v1/environment/ephemeris?${qs}` : '/api/v1/environment/ephemeris', { signal })
}

export async function fetchMarsSolCurve(
  params: {
    timestampUtc?: string
    coordinate?: Mars24CoordinateInput
    lonDeg?: number
    latDeg?: number
    samples?: number
    mode?: SolCurveMode
  },
  signal?: AbortSignal,
): Promise<MarsSolCurveResult> {
  if (params.coordinate === undefined) {
    throw new UnverifiedCoordinateConventionError(
      'Mars24 sol curve requires a verified PlanetocentricCoord or PlanetodeticCoord; untagged latDeg/lonDeg rejected.',
    )
  }
  const odetic = preparePlanetodeticForMars24(params.coordinate)
  const query = new URLSearchParams({
    lon_deg: String(odetic.lonDeg),
    lat_deg: String(odetic.latDeg),
    samples: String(params.samples ?? 49),
    mode: params.mode ?? 'local_sol',
  })
  if (params.timestampUtc) query.set('timestamp', params.timestampUtc)
  return apiFetchJson<MarsSolCurveResult>(`/api/v1/environment/ephemeris/sol-curve?${query.toString()}`, {
    signal,
    timeoutMs: 30_000,
  })
}

export interface EarthMarsGeometryResult {
  epoch_utc: string
  epoch_mode: 'default_server_utc' | 'explicit_utc'
  observer_center: '500@399'
  target_body: '499'
  geometry_frame: 'geocentric'
  reference_description: string
  distance_au: number
  distance_km: number
  range_rate_km_s: number
  one_way_light_time_min: number
  one_way_light_time_s: number
  round_trip_light_time_min_symmetric_approx: number
  round_trip_note: string
  time_scale_note: string
  eop_coverage: string | null
  constants_used: { au_km: number; c_km_s: number }
  source_metadata: ScientificSourceMetadata
  provenance: ScientificEvidenceRecord
}

const HORIZONS_STATUS_MESSAGES: Record<number, string> = {
  422: 'Timestamp must be valid ISO-8601 with timezone inside MARSIGHT policy window [1600-01-02T00:00:00Z, 2599-12-31T22:00:00Z].',
  429: 'Rate limit reached for JPL Horizons Earth–Mars geometry. Wait briefly before retrying.',
  503: 'JPL Horizons Earth–Mars geometry is temporarily unavailable or failed validation.',
  504: 'The JPL Horizons upstream request timed out. Wait a moment and retry.',
}

export async function fetchEarthMarsGeometry(
  params: { timestampUtc?: string } = {},
  signal?: AbortSignal,
): Promise<EarthMarsGeometryResult> {
  const query = new URLSearchParams()
  if (params.timestampUtc?.trim()) query.set('timestamp_utc', params.timestampUtc.trim())
  const qs = query.toString()
  return apiFetchJson<EarthMarsGeometryResult>(qs ? `/api/v1/environment/earth-mars?${qs}` : '/api/v1/environment/earth-mars', {
    signal,
    timeoutMs: 20_000,
    statusMessages: HORIZONS_STATUS_MESSAGES,
    networkErrorMessage: 'The MARSIGHT API is currently unavailable. JPL Horizons Earth–Mars geometry cannot be reached.',
  })
}

export type RouteComparisonRow = {
  route_name: string
  overall_classification: RouteClassification
  total_distance_m: number
  coverage_fraction: number
  elevation_gain_m: number | null
  max_slope_deg: number | null
  roughness_rms_m: number | null
  terrain_effort_index: number
  measured_terrain_effort_index?: number | null
  effort_status?: 'measured_terrain_adjusted' | 'assumption_flat_geodesic_only' | 'non_comparable_cross_dtm'
  route_totals_comparable?: boolean
  non_comparable_reason?: string | null
  estimated_hours_with_contingency: number
  dtm_item_id: string | null
  dtm_collection?: string | null
  resolution_m?: number | null
  overview_factor_used?: number | null
  tradeoff_notes: string[]
  distance_verified_convention?: boolean
  convention_declaration_status?: 'explicitly_declared' | 'unspecified_legacy'
  source_convention_provenance?: SourceConventionProvenanceOut | null
  source_convention_independently_verified?: boolean
  coordinate_convention_summary?: CoordinateConventionSummary | null
}

export type RouteComparisonResult = {
  comparisons: RouteComparisonRow[]
  evaluations: RouteEvaluationResult[]
  methodology_note: string
}

export function evaluateRouteTerrain(input: RouteEvaluateInput, signal?: AbortSignal): Promise<RouteEvaluationResult> {
  return apiFetchJson<RouteEvaluationResult>('/api/v1/routes/evaluate', {
    method: 'POST',
    body: input,
    signal,
    timeoutMs: 55_000,
    statusMessages: REMOTE_COG_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain-informed route evaluation cannot be reached.',
  })
}

export function compareRouteAlternatives(
  routes: RouteEvaluateInput[],
  signal?: AbortSignal,
): Promise<RouteComparisonResult> {
  return apiFetchJson<RouteComparisonResult>('/api/v1/routes/compare', {
    method: 'POST',
    body: { routes },
    signal,
    timeoutMs: 60_000,
    statusMessages: REMOTE_COG_MESSAGES,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Candidate route comparison cannot be reached.',
  })
}
