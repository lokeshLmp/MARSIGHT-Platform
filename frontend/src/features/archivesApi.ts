/**
 * G4-C Mars Mission Archives Intelligence API client & formatting helpers.
 *
 * Mirrors backend/science_api/archives_models.py strictly.
 * Never claims archival data or NASA Image Library items are live spacecraft telemetry.
 */

import { apiFetchJson } from '../shared/apiClient.ts'

export type ArchiveAccessStatus =
  | 'verified_api'
  | 'official_external_catalogue'
  | 'official_download_resource'
  | 'historical_info_only'
  | 'temporarily_unavailable'
  | 'not_verified'
  | 'access_restricted'

export type ArchiveProductCategory =
  | 'imagery'
  | 'dtm_topography'
  | 'spectrometry'
  | 'radar'
  | 'atmosphere_meteorology'
  | 'geophysics'
  | 'geology_sample_science'
  | 'engineering_edl'
  | 'mission_documentation'

export type ArchiveEvidenceClassification =
  | 'primary_calibrated_archive'
  | 'controlled_derived_product'
  | 'raw_browse_product'
  | 'secondary_historical_media'
  | 'engineering_reference'
  | 'mission_record'

export type ArchiveFreshness =
  | 'historical'
  | 'archive'
  | 'delayed'
  | 'catalogue_snapshot'
  | 'unknown'

export type ArchiveMissionStatus =
  | 'completed'
  | 'ended'
  | 'failed_at_landing'
  | 'failed_after_landing'
  | 'extended_mission'
  | 'operational'
  | 'status_unknown'

export type ArchiveMissionType =
  | 'orbiter'
  | 'lander'
  | 'rover'
  | 'orbiter_lander'
  | 'helicopter'
  | 'microprobe'

export type ArchiveMilestoneKind =
  | 'launch'
  | 'arrival'
  | 'operations'
  | 'milestone'
  | 'completion'
  | 'discovery_or_update'
  | 'archive_publication'

export interface ArchiveSourceOrganization {
  source_id: string
  name: string
  short_name: string
  base_url: string
  integration_method: 'live_json_api' | 'stac_discovery' | 'curated_external_link' | 'official_documentation'
  access_status: ArchiveAccessStatus
  evidence_reliability: 'primary_scientific_archive' | 'curated_agency_catalogue' | 'secondary_media_library'
  description: string
  limitations: string[]
}

export interface ArchiveMilestone {
  date_label: string
  date_iso: string | null
  milestone_kind: ArchiveMilestoneKind
  title: string
  detail: string
  source_url: string
}

export interface ArchiveInstrument {
  instrument_id: string
  code: string
  name: string
  mission_id: string
  mission_name: string
  instrument_type: string
  scientific_purpose: string
  archive_available: boolean
  associated_dataset_ids: string[]
  note: string | null
}

export interface ArchiveDatasetRecord {
  archive_id: string
  dataset_id: string | null
  mission_id: string
  mission_name: string
  title: string
  instrument_ids: string[]
  product_category: ArchiveProductCategory
  description: string
  observation_period_label: string
  spatial_coverage_label: string | null
  access_status: ArchiveAccessStatus
  evidence_classification: ArchiveEvidenceClassification
  freshness: ArchiveFreshness
  source_id: string
  source_organization: string
  external_url: string
  official_source_url: string
  source_updated_label: string | null
  retrieved_at_utc: string | null
  marsight_catalogue_collection: string | null
  uncertainty_note: string | null
  limitations: string[]
}

export interface ArchiveMissionRecord {
  mission_id: string
  name: string
  spacecraft_name: string
  agency: string
  mission_type: ArchiveMissionType
  mission_status: ArchiveMissionStatus
  active_mission_ref: string | null
  launch_date: string | null
  arrival_date: string | null
  end_date: string | null
  location_label: string
  summary: string
  scientific_objectives: string[]
  archive_outcome_note: string
  official_url: string
  status_source_url: string
  status_verification_date: string
  milestones: ArchiveMilestone[]
  instruments: ArchiveInstrument[]
  dataset_ids: string[]
  limitations: string[]
  attribution: string
}

export interface ArchiveMediaItem {
  nasa_id: string
  title: string
  description: string | null
  center: string | null
  library_catalog_date_raw: string | null
  library_catalog_date_utc: string | null
  thumbnail_url: string | null
  source_page_url: string | null
  media_type: string
  evidence_classification: ArchiveEvidenceClassification
  limitations: string[]
}

export interface ArchiveOverviewCounts {
  total_missions: number
  historical_or_ended_missions: number
  active_extended_missions_with_archives: number
  failed_missions_with_records: number
  total_instruments: number
  instruments_with_verified_archives: number
  total_datasets: number
  total_source_organizations: number
  datasets_by_category: Record<string, number>
  datasets_by_access_status: Record<string, number>
  missions_by_agency: Record<string, number>
}

export interface ArchiveOverviewResponse {
  catalogue_verified_date: string
  counts: ArchiveOverviewCounts
  sources: ArchiveSourceOrganization[]
  disclaimer: string
}

export interface ArchiveMissionsListResponse {
  missions: ArchiveMissionRecord[]
  total_matching: number
  page: number
  page_size: number
  has_more: boolean
  catalogue_verified_date: string
  disclaimer: string
}

export interface ArchiveMissionDetailResponse {
  mission: ArchiveMissionRecord
  datasets: ArchiveDatasetRecord[]
  disclaimer: string
}

export interface ArchiveInstrumentsListResponse {
  instruments: ArchiveInstrument[]
  total_matching: number
  page: number
  page_size: number
  has_more: boolean
  disclaimer: string
}

export interface ArchiveDatasetsListResponse {
  datasets: ArchiveDatasetRecord[]
  total_matching: number
  page: number
  page_size: number
  has_more: boolean
  disclaimer: string
}

export interface ArchiveMediaSearchResponse {
  query: string
  mission_id: string | null
  access_status: ArchiveAccessStatus
  retrieval_mode: 'live_fetch' | 'fresh_cache' | 'stale_fallback'
  retrieved_at_utc: string | null
  cache_age_seconds: number | null
  is_stale_fallback: boolean
  error_message: string | null
  total_hits: number | null
  page: number
  page_size: number
  has_more: boolean
  items: ArchiveMediaItem[]
  provenance_source: string
  evidence_note: string
  disclaimer: string
}

export const ARCHIVE_ACCESS_LABELS: Record<ArchiveAccessStatus, string> = {
  verified_api: 'Verified API',
  official_external_catalogue: 'External catalogue',
  official_download_resource: 'External download',
  historical_info_only: 'Historical docs only',
  temporarily_unavailable: 'Temporarily unavailable',
  not_verified: 'Not verified',
  access_restricted: 'Access restricted',
}

export const ARCHIVE_CATEGORY_LABELS: Record<ArchiveProductCategory, string> = {
  imagery: 'Imagery',
  dtm_topography: 'DTM & topography',
  spectrometry: 'Spectrometry',
  radar: 'Radar sounding',
  atmosphere_meteorology: 'Atmosphere & meteorology',
  geophysics: 'Geophysics',
  geology_sample_science: 'Geology & sample science',
  engineering_edl: 'Engineering & EDL',
  mission_documentation: 'Mission documentation',
}

export const ARCHIVE_EVIDENCE_LABELS: Record<ArchiveEvidenceClassification, string> = {
  primary_calibrated_archive: 'Primary calibrated archive',
  controlled_derived_product: 'Controlled derived product',
  raw_browse_product: 'Raw browse product',
  secondary_historical_media: 'Secondary historical media',
  engineering_reference: 'Engineering reference',
  mission_record: 'Mission record',
}

export const ARCHIVE_MISSION_STATUS_LABELS: Record<ArchiveMissionStatus, string> = {
  completed: 'Completed',
  ended: 'Mission ended',
  failed_at_landing: 'Failed at landing',
  failed_after_landing: 'No signal after landing',
  extended_mission: 'Extended mission',
  operational: 'Operational',
  status_unknown: 'Status unknown',
}

export const ARCHIVE_MISSION_STATUS_SYMBOLS: Record<ArchiveMissionStatus, string> = {
  completed: '■',
  ended: '■',
  failed_at_landing: '×',
  failed_after_landing: '×',
  extended_mission: '●',
  operational: '●',
  status_unknown: '?',
}

export const ARCHIVE_RELIABILITY_LABELS: Record<ArchiveSourceOrganization['evidence_reliability'], string> = {
  primary_scientific_archive: 'Primary scientific archive',
  curated_agency_catalogue: 'Official agency catalogue',
  secondary_media_library: 'Secondary media library',
}

export const ARCHIVE_MILESTONE_LABELS: Record<ArchiveMilestoneKind, string> = {
  launch: 'Launch',
  arrival: 'Arrival',
  operations: 'Operations',
  milestone: 'Milestone',
  completion: 'Completion',
  discovery_or_update: 'Discovery / update',
  archive_publication: 'Archive publication',
}

const ALLOWED_ARCHIVE_HOSTS = new Set([
  'pds.nasa.gov',
  'pds-geosciences.wustl.edu',
  'pds-imaging.jpl.nasa.gov',
  'pds-atmospheres.nmsu.edu',
  'psa.esa.int',
  'www.esa.int',
  'science.nasa.gov',
  'mars.nasa.gov',
  'stac.astrogeology.usgs.gov',
  'photojournal.jpl.nasa.gov',
  'images.nasa.gov',
  'images-assets.nasa.gov',
])

export function isSafeArchiveUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return false
    if (parsed.port !== '' && parsed.port !== '443') return false
    if (parsed.username || parsed.password) return false
    return ALLOWED_ARCHIVE_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function formatArchiveRetrievalMode(mode: ArchiveMediaSearchResponse['retrieval_mode']): string {
  if (mode === 'fresh_cache') return 'Cached (fresh)'
  if (mode === 'stale_fallback') return 'Stale cache fallback'
  return 'Fetched from NASA Images API'
}

export function fetchArchivesOverview(signal?: AbortSignal): Promise<ArchiveOverviewResponse> {
  return apiFetchJson<ArchiveOverviewResponse>('/api/v1/archives/overview', { signal, timeoutMs: 12_000 })
}

export function fetchArchiveMissions(
  params?: {
    q?: string
    agency?: string
    missionType?: string
    missionStatus?: string
    instrument?: string
    availability?: string
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal,
): Promise<ArchiveMissionsListResponse> {
  const qs = new URLSearchParams()
  if (params?.q?.trim()) qs.set('q', params.q.trim())
  if (params?.agency?.trim()) qs.set('agency', params.agency.trim())
  if (params?.missionType?.trim()) qs.set('mission_type', params.missionType.trim())
  if (params?.missionStatus?.trim()) qs.set('mission_status', params.missionStatus.trim())
  if (params?.instrument?.trim()) qs.set('instrument', params.instrument.trim())
  if (params?.availability?.trim()) qs.set('availability', params.availability.trim())
  qs.set('page', String(Math.max(0, Math.floor(params?.page ?? 0))))
  qs.set('page_size', String(Math.min(48, Math.max(1, Math.floor(params?.pageSize ?? 24)))))
  return apiFetchJson<ArchiveMissionsListResponse>(`/api/v1/archives/missions?${qs.toString()}`, {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchArchiveMissionDetail(missionId: string, signal?: AbortSignal): Promise<ArchiveMissionDetailResponse> {
  return apiFetchJson<ArchiveMissionDetailResponse>(`/api/v1/archives/missions/${encodeURIComponent(missionId)}`, {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchArchiveInstruments(
  params?: { q?: string; missionId?: string; archiveAvailable?: boolean | null; page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<ArchiveInstrumentsListResponse> {
  const qs = new URLSearchParams()
  if (params?.q?.trim()) qs.set('q', params.q.trim())
  if (params?.missionId?.trim()) qs.set('mission_id', params.missionId.trim())
  if (params?.archiveAvailable !== null && params?.archiveAvailable !== undefined) {
    qs.set('archive_available', String(params.archiveAvailable))
  }
  qs.set('page', String(Math.max(0, Math.floor(params?.page ?? 0))))
  qs.set('page_size', String(Math.min(48, Math.max(1, Math.floor(params?.pageSize ?? 48)))))
  return apiFetchJson<ArchiveInstrumentsListResponse>(`/api/v1/archives/instruments?${qs.toString()}`, {
    signal,
    timeoutMs: 12_000,
  })
}

export function fetchArchiveDatasets(
  params?: {
    q?: string
    missionId?: string
    productCategory?: string
    sourceId?: string
    accessStatus?: string
    evidenceClassification?: string
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal,
): Promise<ArchiveDatasetsListResponse> {
  const qs = new URLSearchParams()
  if (params?.q?.trim()) qs.set('q', params.q.trim())
  if (params?.missionId?.trim()) qs.set('mission_id', params.missionId.trim())
  if (params?.productCategory?.trim()) qs.set('product_category', params.productCategory.trim())
  if (params?.sourceId?.trim()) qs.set('source_id', params.sourceId.trim())
  if (params?.accessStatus?.trim()) qs.set('access_status', params.accessStatus.trim())
  if (params?.evidenceClassification?.trim()) qs.set('evidence_classification', params.evidenceClassification.trim())
  qs.set('page', String(Math.max(0, Math.floor(params?.page ?? 0))))
  qs.set('page_size', String(Math.min(48, Math.max(1, Math.floor(params?.pageSize ?? 48)))))
  return apiFetchJson<ArchiveDatasetsListResponse>(`/api/v1/archives/datasets?${qs.toString()}`, {
    signal,
    timeoutMs: 12_000,
  })
}

export function searchArchiveMedia(
  query: string,
  opts?: { missionId?: string | null; page?: number; pageSize?: number },
  signal?: AbortSignal,
): Promise<ArchiveMediaSearchResponse> {
  const qs = new URLSearchParams()
  qs.set('q', query.trim())
  if (opts?.missionId?.trim()) qs.set('mission_id', opts.missionId.trim())
  qs.set('page', String(Math.max(0, Math.floor(opts?.page ?? 0))))
  qs.set('page_size', String(Math.min(24, Math.max(1, Math.floor(opts?.pageSize ?? 12)))))
  return apiFetchJson<ArchiveMediaSearchResponse>(`/api/v1/archives/media?${qs.toString()}`, {
    signal,
    timeoutMs: 18_000,
  })
}
