/**
 * G4-B Active Mars Missions Intelligence API client & formatting helpers.
 *
 * Mirrors backend/science_api/missions_models.py strictly.
 * Never labels delayed public browse observations as "LIVE".
 */

import { apiFetchJson } from '../shared/apiClient.ts'

export type OperationalStatus =
  | 'operational'
  | 'extended_mission'
  | 'ended'
  | 'inactive'
  | 'status_unknown'

export type MissionType = 'rover' | 'orbiter' | 'lander' | 'helicopter'

export type ObservationFreshness =
  | 'newly_published'
  | 'delayed'
  | 'historical'
  | 'archive'
  | 'unknown'

export type MissionDataAvailability =
  | 'available'
  | 'partially_available'
  | 'no_data_returned'
  | 'temporarily_unavailable'
  | 'unsupported'
  | 'unknown'

export type RetrievalMode =
  | 'live_fetch'
  | 'fresh_cache'
  | 'stale_fallback'
  | 'catalogue_only'

export interface MissionInstrument {
  code: string
  name: string
  category: string
  description: string
}

export interface MissionResourceLink {
  label: string
  url: string
  resource_kind:
    | 'official_site'
    | 'data_portal'
    | 'raw_images'
    | 'pds_archive'
    | 'status_source'
    | 'stac_collection'
}

export interface MissionRecord {
  mission_id: string
  name: string
  spacecraft_name: string
  operator: string
  mission_type: MissionType
  description: string
  launch_date: string | null
  arrival_date: string | null
  end_date: string | null
  location_label: string
  operational_status: OperationalStatus
  operational_status_note: string
  status_verification_date: string
  status_source_url: string
  official_url: string
  data_portal_url: string
  observation_feed_supported: boolean
  observation_source_id: string | null
  data_availability: MissionDataAvailability
  data_freshness: ObservationFreshness
  freshness_note: string
  marsight_catalogue_collection: string | null
  instruments: MissionInstrument[]
  resources: MissionResourceLink[]
  limitations: string[]
  attribution: string
}

export interface ObservationImageFiles {
  small: string | null
  medium: string | null
  large: string | null
  full_res: string | null
}

export interface ObservationCoordinates {
  lat_deg: number
  lon_deg: number
  coordinate_convention: 'planetocentric_mars2000' | 'planetodetic_mars2000'
}

export interface MissionObservation {
  observation_id: string
  mission_id: string
  title: string
  caption: string | null
  instrument_code: string | null
  instrument_filter: string | null
  observation_category: string
  sol: number | null
  acquisition_timestamp_raw: string | null
  acquisition_timestamp_utc: string | null
  mars_local_solar_time_raw: string | null
  publication_timestamp_utc: string | null
  source_updated_at: string | null
  sample_type: string | null
  site_id: string | null
  drive_id: string | null
  coordinates: ObservationCoordinates | null
  coordinate_convention: string | null
  coordinate_note: string
  source_url: string | null
  image_files: ObservationImageFiles
  credit: string | null
  freshness: ObservationFreshness
  provenance_source: string
  limitations: string[]
}

export interface MissionSourceHealth {
  source_id: string
  label: string
  mission_ids: string[]
  adapter_supported: boolean
  availability: MissionDataAvailability
  freshness: ObservationFreshness
  retrieval_mode: RetrievalMode
  last_successful_retrieval_utc: string | null
  last_error_summary: string | null
  cache_ttl_seconds: number | null
  max_stale_seconds: number | null
  endpoint_description: string
  limitations: string[]
}

export interface MissionsListResponse {
  missions: MissionRecord[]
  total_count: number
  catalogue_verified_date: string
  disclaimer: string
}

export interface MissionDetailResponse {
  mission: MissionRecord
  source_health: MissionSourceHealth | null
  disclaimer: string
}

export interface MissionObservationsResponse {
  mission_id: string
  mission_name: string
  availability: MissionDataAvailability
  availability_note: string
  freshness: ObservationFreshness
  retrieval_mode: RetrievalMode
  retrieved_at_utc: string | null
  cache_age_seconds: number | null
  cache_ttl_seconds: number | null
  is_stale_fallback: boolean
  error_message: string | null
  page: number
  page_size: number
  total_matching_results: number | null
  total_mission_images: number | null
  has_more: boolean
  filters_applied: Record<string, string | number | null>
  unsupported_filters_note: string | null
  observations: MissionObservation[]
  provenance_source: string | null
  limitations: string[]
  disclaimer: string
}

export interface MissionSourcesStatusResponse {
  sources: MissionSourceHealth[]
  checked_at_utc: string
  disclaimer: string
}

export const OPERATIONAL_STATUS_LABELS: Record<OperationalStatus, string> = {
  operational: 'Operational',
  extended_mission: 'Extended mission',
  ended: 'Mission ended',
  inactive: 'Inactive',
  status_unknown: 'Status unknown',
}

export const OPERATIONAL_STATUS_SYMBOLS: Record<OperationalStatus, string> = {
  operational: '●',
  extended_mission: '●',
  ended: '■',
  inactive: '○',
  status_unknown: '?',
}

export const FRESHNESS_LABELS: Record<ObservationFreshness, string> = {
  newly_published: 'Newly published',
  delayed: 'Delayed mission data',
  historical: 'Historical observation',
  archive: 'Public archive',
  unknown: 'Unknown freshness',
}

export const AVAILABILITY_LABELS: Record<MissionDataAvailability, string> = {
  available: 'Available',
  partially_available: 'Partial / stale cache',
  no_data_returned: 'No data returned',
  temporarily_unavailable: 'Source unavailable',
  unsupported: 'Catalogue only',
  unknown: 'Not queried yet',
}

export const OBSERVATION_CATEGORY_LABELS: Record<string, string> = {
  engineering_camera: 'Engineering camera',
  science_camera: 'Science camera',
  microscopic_or_context_camera: 'Microscopic / context',
  descent_camera: 'Descent camera',
  mission_camera: 'Mission camera',
  unspecified: 'Unspecified',
}

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'mars.nasa.gov',
  'science.nasa.gov',
  'photojournal.jpl.nasa.gov',
  'pds.nasa.gov',
  'pds-geosciences.wustl.edu',
  'pds-imaging.jpl.nasa.gov',
  'pds-atmospheres.nmsu.edu',
  'stac.astrogeology.usgs.gov',
  'www.esa.int',
  'archives.esac.esa.int',
])

export function isSafeMissionUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return false
    if (parsed.port !== '' && parsed.port !== '443') return false
    if (parsed.username || parsed.password) return false
    return ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function pickSafeThumbnailUrl(files: ObservationImageFiles | null | undefined): string | null {
  if (!files) return null
  for (const candidate of [files.medium, files.small, files.large, files.full_res]) {
    if (isSafeMissionUrl(candidate)) return candidate
  }
  return null
}

export function formatObservationTimestamps(obs: MissionObservation): {
  acquisitionLabel: string
  marsSolTimeLabel: string
  receivedLabel: string
} {
  const acquisitionLabel = obs.acquisition_timestamp_utc
    ? `${obs.acquisition_timestamp_utc} (UTC)`
    : obs.acquisition_timestamp_raw
      ? `${obs.acquisition_timestamp_raw} (timezone unspecified in feed)`
      : 'Not provided by source'
  const marsSolTimeLabel = obs.mars_local_solar_time_raw ?? 'Not provided'
  const receivedLabel = obs.publication_timestamp_utc
    ? `${obs.publication_timestamp_utc}`
    : 'Not provided'
  return { acquisitionLabel, marsSolTimeLabel, receivedLabel }
}

export function formatRetrievalModeLabel(mode: RetrievalMode): string {
  if (mode === 'fresh_cache') return 'Cached (fresh)'
  if (mode === 'stale_fallback') return 'Stale cache fallback'
  if (mode === 'catalogue_only') return 'Catalogue metadata only'
  return 'Fetched from source'
}

export function fetchMissions(
  params?: { operationalStatus?: OperationalStatus | 'all'; missionType?: MissionType | 'all' },
  signal?: AbortSignal,
): Promise<MissionsListResponse> {
  const qs = new URLSearchParams()
  if (params?.operationalStatus && params.operationalStatus !== 'all') {
    qs.set('operational_status', params.operationalStatus)
  }
  if (params?.missionType && params.missionType !== 'all') {
    qs.set('mission_type', params.missionType)
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return apiFetchJson<MissionsListResponse>(`/api/v1/missions${suffix}`, { signal, timeoutMs: 12_000 })
}

export function fetchMissionDetail(missionId: string, signal?: AbortSignal): Promise<MissionDetailResponse> {
  return apiFetchJson<MissionDetailResponse>(`/api/v1/missions/${encodeURIComponent(missionId)}`, {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchMissionSourcesStatus(signal?: AbortSignal): Promise<MissionSourcesStatusResponse> {
  return apiFetchJson<MissionSourcesStatusResponse>('/api/v1/missions/sources/status', {
    signal,
    timeoutMs: 12_000,
  })
}

export interface MissionObservationsQuery {
  page?: number
  pageSize?: number
  solMin?: number | null
  solMax?: number | null
  instrument?: string | null
  category?: string | null
}

export function fetchMissionObservations(
  missionId: string,
  query: MissionObservationsQuery,
  signal?: AbortSignal,
): Promise<MissionObservationsResponse> {
  const qs = new URLSearchParams()
  qs.set('page', String(Math.max(0, Math.floor(query.page ?? 0))))
  qs.set('page_size', String(Math.min(24, Math.max(1, Math.floor(query.pageSize ?? 12)))))
  if (query.solMin != null && Number.isInteger(query.solMin) && query.solMin >= 0) {
    qs.set('sol_min', String(query.solMin))
  }
  if (query.solMax != null && Number.isInteger(query.solMax) && query.solMax >= 0) {
    qs.set('sol_max', String(query.solMax))
  }
  if (query.instrument && query.instrument.trim()) {
    qs.set('instrument', query.instrument.trim())
  }
  if (query.category && query.category.trim()) {
    qs.set('category', query.category.trim())
  }
  return apiFetchJson<MissionObservationsResponse>(
    `/api/v1/missions/${encodeURIComponent(missionId)}/observations?${qs.toString()}`,
    { signal, timeoutMs: 18_000 },
  )
}
