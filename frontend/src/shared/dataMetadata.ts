/**
 * Shared 5-axis scientific data metadata definitions mirroring
 * backend/science_api/data_metadata.py.
 *
 * Preserves all 9 EvidenceCategory values in scientificEvidence.ts and all 8
 * EnvironmentalProvenanceClass values in environmentalProvenance.ts unchanged.
 */

export type FreshnessClass =
  | 'current'
  | 'recent'
  | 'delayed'
  | 'historical'
  | 'not_applicable'
  | 'unknown'

export type ScientificOriginClass =
  | 'observed'
  | 'model_derived'
  | 'derived_from_observations'
  | 'static_reference'
  | 'unknown'

export type AvailabilityStatus = 'available' | 'partial' | 'unavailable' | 'unknown'

export type RetrievalState =
  | 'live_fetch'
  | 'fresh_cache'
  | 'stale_fallback'
  | 'local_computation'

export type TemporalReferenceKind =
  | 'requested_epoch'
  | 'observation_time'
  | 'publication_time'
  | 'catalogue_temporal_range'
  | 'not_applicable'
  | 'unknown'

export type TemporalAnomaly = 'inverted_range' | 'future_timestamp' | 'unparseable'

export type LicenseVerificationStatus = 'verified' | 'not_stated' | 'mixed' | 'unknown'

export type LicenseScope = 'item' | 'collection' | 'agency_terms' | 'none'

export interface LicenseMetadata {
  license_id: string | null
  verification_status: LicenseVerificationStatus
  verified_scope: LicenseScope
  license_url: string | null
  agency_terms_note: string | null
  third_party_branding_note: string | null
  repo_code_license_note: string | null
}

export interface TemporalMetadata {
  reference_kind: TemporalReferenceKind
  authoritative_timestamp: string | null
  requested_epoch_utc: string | null
  observation_start_utc: string | null
  observation_end_utc: string | null
  publication_time_utc: string | null
  catalogue_range_start_raw: string | null
  catalogue_range_end_raw: string | null
  catalogue_datetime_raw: string | null
  catalogue_updated_at: string | null
  retrieved_at: string | null
  anomaly: TemporalAnomaly | null
  note: string | null
}

export interface CacheMetadata {
  cache_age_seconds: number | null
  ttl_seconds: number | null
  max_stale_seconds: number | null
  is_stale_fallback: boolean
}

export interface ScientificSourceMetadata {
  freshness_class: FreshnessClass
  scientific_origin: ScientificOriginClass
  availability: AvailabilityStatus
  availability_note: string | null
  validation_issues: string[]
  retrieval_state: RetrievalState
  temporal: TemporalMetadata
  cache: CacheMetadata
  license: LicenseMetadata
  attribution: string
}

export const FRESHNESS_CLASS_LABELS: Record<FreshnessClass, string> = {
  current: 'Current',
  recent: 'Recent',
  delayed: 'Delayed',
  historical: 'Historical',
  not_applicable: 'Not applicable (epoch/model)',
  unknown: 'Unknown',
}

export const SCIENTIFIC_ORIGIN_LABELS: Record<ScientificOriginClass, string> = {
  observed: 'Observed',
  model_derived: 'Model-derived',
  derived_from_observations: 'Derived from observations',
  static_reference: 'Static reference',
  unknown: 'Unknown',
}

export const AVAILABILITY_STATUS_LABELS: Record<AvailabilityStatus, string> = {
  available: 'Available',
  partial: 'Partial (metadata warning)',
  unavailable: 'Unavailable',
  unknown: 'Unknown',
}

export const RETRIEVAL_STATE_LABELS: Record<RetrievalState, string> = {
  live_fetch: 'Live fetch',
  fresh_cache: 'Fresh cache',
  stale_fallback: 'Stale cache fallback',
  local_computation: 'Local computation',
}

export const LICENSE_VERIFICATION_LABELS: Record<LicenseVerificationStatus, string> = {
  verified: 'Verified (declared)',
  not_stated: 'Not stated',
  mixed: 'Mixed',
  unknown: 'Unknown',
}

export const MARS24_ATTRIBUTION_SUMMARY =
  'Allison (1997); Allison & McEwen (2000); NASA GISS Mars24 algorithm (2015-06-30 revision)'

export const MARS24_LICENSE_DISCLOSURE =
  'Upstream Mars24 license: Not stated (repository MIT license covers MARSIGHT implementation code only).'
