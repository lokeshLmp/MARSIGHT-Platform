/**
 * G4-D Mars Environment Intelligence API client & formatting helpers.
 *
 * Mirrors backend/science_api/environment_models.py strictly.
 * Never claims outreach feeds, historical baselines, or cached values are live telemetry.
 */

import { apiFetchJson } from '../shared/apiClient.ts'

export type EnvironmentDomain =
  | 'atmosphere'
  | 'weather_dust'
  | 'radiation_space'
  | 'rover_surface'
  | 'orbital_context'
  | 'synthesis'

export type MeasurementClassification =
  | 'direct_instrument_observation'
  | 'calibrated_processed_product'
  | 'model_derived_estimate'
  | 'historical_summary'
  | 'documentation_only'

export type EnvironmentFreshness =
  | 'delayed_public_feed'
  | 'stale_upstream_feed'
  | 'historical'
  | 'archive'
  | 'reference_constant'
  | 'unknown'

export type EnvironmentAccessStatus =
  | 'verified_api'
  | 'official_external_catalogue'
  | 'official_download_resource'
  | 'historical_reference'
  | 'empty_upstream_feed'
  | 'temporarily_unavailable'
  | 'deferred'

export type EnvRetrievalMode = 'direct_fetch' | 'fresh_cache' | 'stale_fallback' | 'catalogue_only'

export type EnvCacheStatus =
  | 'bypassed_direct_fetch'
  | 'fresh_local_cache'
  | 'stale_cache_fallback'
  | 'unavailable'

export interface EnvironmentSourceRecord {
  source_id: string
  name: string
  short_name: string
  organization: string
  url: string
  access_method: 'public_json_api' | 'internal_existing_api' | 'external_pds_archive' | 'published_reference' | 'deferred_not_integrated'
  access_status: EnvironmentAccessStatus
  is_free: boolean
  machine_readable: boolean
  operational_or_archival: 'delayed_public_feed' | 'stale_public_feed' | 'archival_dataset' | 'reference_publication' | 'deferred'
  temporal_coverage: string
  spatial_coverage: string
  variables: string[]
  update_frequency: string | null
  licensing_note: string
  limitations: string[]
}

export interface EnvironmentObservationRecord {
  observation_id: string
  domain: EnvironmentDomain
  variable: string
  value_display: string
  numeric_value: number | null
  numeric_min: number | null
  numeric_max: number | null
  unit: string
  uncertainty: string | null
  acquisition_timestamp_label: string
  retrieved_at_utc: string | null
  spatial_location: string
  instrument: string | null
  mission_id: string | null
  mission_name: string | null
  source_id: string
  source_organization: string
  dataset_id: string | null
  source_url: string
  measurement_classification: MeasurementClassification
  processing_level: string
  quality_flags: string[]
  temporal_coverage: string
  freshness: EnvironmentFreshness
  limitations: string[]
}

export interface RoverWeatherSolRecord {
  sol: number | null
  terrestrial_date: string | null
  ls_deg: number | null
  season_label: string | null
  min_air_temp_c: number | null
  max_air_temp_c: number | null
  min_ground_temp_c: number | null
  max_ground_temp_c: number | null
  pressure_pa: number | null
  pressure_qualifier: string | null
  atmo_opacity_label: string | null
  uv_irradiance_index: string | null
  sunrise_local: string | null
  sunset_local: string | null
  missing_fields: string[]
}

export interface RoverWeatherSummaryStats {
  total_sols_in_feed: number
  returned_sols_count: number
  latest_sol: number | null
  latest_terrestrial_date: string | null
  earliest_terrestrial_date: string | null
  pressure_pa_min: number | null
  pressure_pa_max: number | null
  pressure_pa_mean: number | null
  pressure_valid_count: number
  air_temp_c_min: number | null
  air_temp_c_max: number | null
  air_temp_valid_count: number
  is_upstream_stale: boolean
  observation_age_days: number | null
  stale_threshold_days: number
  timestamp_precision_note: string
  staleness_note: string | null
}

export interface EnvironmentRoverWeatherResponse {
  mission_id: string
  mission_name: string
  instrument: string
  location_label: string
  source_id: string
  source_url: string
  source_organization: string
  measurement_classification: MeasurementClassification
  freshness: EnvironmentFreshness
  access_status: EnvironmentAccessStatus
  retrieval_mode: EnvRetrievalMode
  retrieval_succeeded: boolean
  cache_status: EnvCacheStatus
  retrieved_at_utc: string | null
  cache_age_seconds: number | null
  is_stale_fallback: boolean
  error_message: string | null
  upstream_disclaimer: string | null
  units: Record<string, string>
  summary: RoverWeatherSummaryStats | null
  sols: RoverWeatherSolRecord[]
  limitations: string[]
  disclaimer: string
}

export interface EnvironmentSynthesisItem {
  synthesis_id: string
  domain: EnvironmentDomain
  title: string
  summary: string
  planning_relevance: string
  supporting_observation_ids: string[]
  supporting_source_ids: string[]
  limitations: string[]
}

export interface EnvironmentOverviewCounts {
  total_sources: number
  verified_api_sources: number
  external_archive_sources: number
  deferred_sources: number
  total_catalogue_observations: number
  observations_by_domain: Record<string, number>
  observations_by_classification: Record<string, number>
  total_synthesis_items: number
}

export interface EnvironmentOverviewResponse {
  catalogue_verified_date: string
  counts: EnvironmentOverviewCounts
  existing_internal_endpoints: Record<string, string>
  disclaimer: string
}

export interface EnvironmentSourcesResponse {
  sources: EnvironmentSourceRecord[]
  catalogue_verified_date: string
  disclaimer: string
}

export interface EnvironmentObservationsResponse {
  observations: EnvironmentObservationRecord[]
  total_matching: number
  page: number
  page_size: number
  has_more: boolean
  disclaimer: string
}

export interface EnvironmentSynthesisResponse {
  items: EnvironmentSynthesisItem[]
  total_count: number
  disclaimer: string
}

export const ENV_DOMAIN_LABELS: Record<EnvironmentDomain, string> = {
  atmosphere: 'Atmosphere',
  weather_dust: 'Weather & dust',
  radiation_space: 'Radiation & space',
  rover_surface: 'Rover surface',
  orbital_context: 'Orbital context',
  synthesis: 'Synthesis',
}

export const ENV_CLASSIFICATION_LABELS: Record<MeasurementClassification, string> = {
  direct_instrument_observation: 'Direct instrument observation',
  calibrated_processed_product: 'Calibrated / processed product',
  model_derived_estimate: 'Model-derived estimate',
  historical_summary: 'Historical / outreach summary',
  documentation_only: 'Documentation / archive index',
}

export const ENV_FRESHNESS_LABELS: Record<EnvironmentFreshness, string> = {
  delayed_public_feed: 'Delayed public feed',
  stale_upstream_feed: 'Stale upstream feed',
  historical: 'Historical baseline',
  archive: 'External archive',
  reference_constant: 'Published reference',
  unknown: 'Unknown freshness',
}

export const ENV_ACCESS_LABELS: Record<EnvironmentAccessStatus, string> = {
  verified_api: 'Reachable JSON endpoint',
  official_external_catalogue: 'External catalogue',
  official_download_resource: 'External PDS archive',
  historical_reference: 'Published reference',
  empty_upstream_feed: 'Empty upstream feed',
  temporarily_unavailable: 'Temporarily unavailable',
  deferred: 'Deferred',
}

export const ENV_SOURCE_FEED_STATUS_LABELS: Record<EnvironmentSourceRecord['operational_or_archival'], string> = {
  delayed_public_feed: 'Delayed feed (snapshot)',
  stale_public_feed: 'Stale at catalogue check',
  archival_dataset: 'Archival dataset',
  reference_publication: 'Reference publication',
  deferred: 'Deferred',
}

const ALLOWED_ENV_HOSTS = new Set([
  'mars.nasa.gov',
  'nssdc.gsfc.nasa.gov',
  'pds-ppi.igpp.ucla.edu',
  'pds-atmospheres.nmsu.edu',
  'pds-geosciences.wustl.edu',
  'ccmc.gsfc.nasa.gov',
  'science.nasa.gov',
  'psa.esa.int',
])

export function isSafeEnvironmentUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return false
    if (parsed.port !== '' && parsed.port !== '443') return false
    if (parsed.username || parsed.password) return false
    return ALLOWED_ENV_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function formatEnvRetrievalMode(mode: EnvRetrievalMode): string {
  if (mode === 'fresh_cache') return 'Served from local cache'
  if (mode === 'stale_fallback') return 'Stale local cache fallback'
  if (mode === 'catalogue_only') return 'Catalogue metadata only'
  return 'Retrieved from source'
}

export function formatEnvCacheStatus(status: EnvCacheStatus): string {
  if (status === 'fresh_local_cache') return 'Local cache hit (within TTL)'
  if (status === 'stale_cache_fallback') return 'Stale local cache fallback'
  if (status === 'unavailable') return 'No cached copy available'
  return 'Direct source fetch (cache refreshed)'
}

export function formatEnvMetric(value: number | null | undefined, unit: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'N/A'
  return `${value} ${unit}`
}

export function fetchEnvironmentOverview(signal?: AbortSignal): Promise<EnvironmentOverviewResponse> {
  return apiFetchJson<EnvironmentOverviewResponse>('/api/v1/environment/intelligence/overview', {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchEnvironmentSources(signal?: AbortSignal): Promise<EnvironmentSourcesResponse> {
  return apiFetchJson<EnvironmentSourcesResponse>('/api/v1/environment/intelligence/sources', {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchEnvironmentObservations(
  params?: { domain?: string; classification?: string; missionId?: string; q?: string; page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<EnvironmentObservationsResponse> {
  const qs = new URLSearchParams()
  if (params?.domain?.trim()) qs.set('domain', params.domain.trim())
  if (params?.classification?.trim()) qs.set('classification', params.classification.trim())
  if (params?.missionId?.trim()) qs.set('mission_id', params.missionId.trim())
  if (params?.q?.trim()) qs.set('q', params.q.trim())
  qs.set('page', String(Math.max(0, Math.floor(params?.page ?? 0))))
  qs.set('page_size', String(Math.min(48, Math.max(1, Math.floor(params?.pageSize ?? 24)))))
  return apiFetchJson<EnvironmentObservationsResponse>(
    `/api/v1/environment/intelligence/observations?${qs.toString()}`,
    { signal, timeoutMs: 12_000 },
  )
}

export function fetchRoverWeather(
  missionId: 'msl-curiosity' | 'mars2020-perseverance',
  opts?: { limit?: number; offset?: number; solMin?: number | null; solMax?: number | null },
  signal?: AbortSignal,
): Promise<EnvironmentRoverWeatherResponse> {
  const qs = new URLSearchParams()
  qs.set('limit', String(Math.min(180, Math.max(1, Math.floor(opts?.limit ?? 30)))))
  qs.set('offset', String(Math.max(0, Math.floor(opts?.offset ?? 0))))
  if (opts?.solMin != null && Number.isInteger(opts.solMin) && opts.solMin >= 0) {
    qs.set('sol_min', String(opts.solMin))
  }
  if (opts?.solMax != null && Number.isInteger(opts.solMax) && opts.solMax >= 0) {
    qs.set('sol_max', String(opts.solMax))
  }
  return apiFetchJson<EnvironmentRoverWeatherResponse>(
    `/api/v1/environment/intelligence/rover-weather/${encodeURIComponent(missionId)}?${qs.toString()}`,
    { signal, timeoutMs: 20_000 },
  )
}

export function fetchEnvironmentSynthesis(
  domain?: string,
  signal?: AbortSignal,
): Promise<EnvironmentSynthesisResponse> {
  const qs = domain?.trim() ? `?domain=${encodeURIComponent(domain.trim())}` : ''
  return apiFetchJson<EnvironmentSynthesisResponse>(`/api/v1/environment/intelligence/synthesis${qs}`, {
    signal,
    timeoutMs: 12_000,
  })
}
