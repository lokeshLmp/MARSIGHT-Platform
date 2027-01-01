"""Strict Pydantic v2 schemas for G4-C Mars Mission Archives Intelligence."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


ArchiveAccessStatus = Literal[
    "verified_api",
    "official_external_catalogue",
    "official_download_resource",
    "historical_info_only",
    "temporarily_unavailable",
    "not_verified",
    "access_restricted",
]

ArchiveProductCategory = Literal[
    "imagery",
    "dtm_topography",
    "spectrometry",
    "radar",
    "atmosphere_meteorology",
    "geophysics",
    "geology_sample_science",
    "engineering_edl",
    "mission_documentation",
]

ArchiveEvidenceClassification = Literal[
    "primary_calibrated_archive",
    "controlled_derived_product",
    "raw_browse_product",
    "secondary_historical_media",
    "engineering_reference",
    "mission_record",
]

ArchiveFreshness = Literal[
    "historical",
    "archive",
    "delayed",
    "catalogue_snapshot",
    "unknown",
]

ArchiveMissionStatus = Literal[
    "completed",
    "ended",
    "failed_at_landing",
    "failed_after_landing",
    "extended_mission",
    "operational",
    "status_unknown",
]

ArchiveMissionType = Literal[
    "orbiter",
    "lander",
    "rover",
    "orbiter_lander",
    "helicopter",
    "microprobe",
]

ArchiveMilestoneKind = Literal[
    "launch",
    "arrival",
    "operations",
    "milestone",
    "completion",
    "discovery_or_update",
    "archive_publication",
]


class StrictArchiveModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ArchiveSourceOrganization(StrictArchiveModel):
    source_id: str
    name: str
    short_name: str
    base_url: str
    integration_method: Literal["live_json_api", "stac_discovery", "curated_external_link", "official_documentation"]
    access_status: ArchiveAccessStatus
    evidence_reliability: Literal["primary_scientific_archive", "curated_agency_catalogue", "secondary_media_library"]
    description: str
    limitations: list[str] = Field(default_factory=list)


class ArchiveMilestone(StrictArchiveModel):
    date_label: str
    date_iso: str | None = None
    milestone_kind: ArchiveMilestoneKind
    title: str
    detail: str
    source_url: str


class ArchiveInstrument(StrictArchiveModel):
    instrument_id: str
    code: str
    name: str
    mission_id: str
    mission_name: str
    instrument_type: str
    scientific_purpose: str
    archive_available: bool
    associated_dataset_ids: list[str] = Field(default_factory=list)
    note: str | None = None


class ArchiveDatasetRecord(StrictArchiveModel):
    archive_id: str
    dataset_id: str | None = None
    mission_id: str
    mission_name: str
    title: str
    instrument_ids: list[str] = Field(default_factory=list)
    product_category: ArchiveProductCategory
    description: str
    observation_period_label: str
    spatial_coverage_label: str | None = None
    access_status: ArchiveAccessStatus
    evidence_classification: ArchiveEvidenceClassification
    freshness: ArchiveFreshness
    source_id: str
    source_organization: str
    external_url: str
    official_source_url: str
    source_updated_label: str | None = None
    retrieved_at_utc: str | None = None
    marsight_catalogue_collection: str | None = None
    uncertainty_note: str | None = None
    limitations: list[str] = Field(default_factory=list)


class ArchiveMissionRecord(StrictArchiveModel):
    mission_id: str
    name: str
    spacecraft_name: str
    agency: str
    mission_type: ArchiveMissionType
    mission_status: ArchiveMissionStatus
    active_mission_ref: str | None = None
    launch_date: str | None = None
    arrival_date: str | None = None
    end_date: str | None = None
    location_label: str
    summary: str
    scientific_objectives: list[str] = Field(default_factory=list)
    archive_outcome_note: str
    official_url: str
    status_source_url: str
    status_verification_date: str
    milestones: list[ArchiveMilestone] = Field(default_factory=list)
    instruments: list[ArchiveInstrument] = Field(default_factory=list)
    dataset_ids: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    attribution: str


class ArchiveMediaItem(StrictArchiveModel):
    nasa_id: str
    title: str
    description: str | None = None
    center: str | None = None
    library_catalog_date_raw: str | None = None
    library_catalog_date_utc: str | None = None
    thumbnail_url: str | None = None
    source_page_url: str | None = None
    media_type: str = "image"
    evidence_classification: ArchiveEvidenceClassification = "secondary_historical_media"
    limitations: list[str] = Field(default_factory=list)


class ArchiveOverviewCounts(StrictArchiveModel):
    total_missions: int
    historical_or_ended_missions: int
    active_extended_missions_with_archives: int
    failed_missions_with_records: int
    total_instruments: int
    instruments_with_verified_archives: int
    total_datasets: int
    total_source_organizations: int
    datasets_by_category: dict[str, int]
    datasets_by_access_status: dict[str, int]
    missions_by_agency: dict[str, int]


class ArchiveOverviewResponse(StrictArchiveModel):
    catalogue_verified_date: str
    counts: ArchiveOverviewCounts
    sources: list[ArchiveSourceOrganization]
    disclaimer: str


class ArchiveMissionsListResponse(StrictArchiveModel):
    missions: list[ArchiveMissionRecord]
    total_matching: int
    page: int
    page_size: int
    has_more: bool
    catalogue_verified_date: str
    disclaimer: str


class ArchiveMissionDetailResponse(StrictArchiveModel):
    mission: ArchiveMissionRecord
    datasets: list[ArchiveDatasetRecord]
    disclaimer: str


class ArchiveInstrumentsListResponse(StrictArchiveModel):
    instruments: list[ArchiveInstrument]
    total_matching: int
    page: int
    page_size: int
    has_more: bool
    disclaimer: str


class ArchiveDatasetsListResponse(StrictArchiveModel):
    datasets: list[ArchiveDatasetRecord]
    total_matching: int
    page: int
    page_size: int
    has_more: bool
    disclaimer: str


class ArchiveDatasetDetailResponse(StrictArchiveModel):
    dataset: ArchiveDatasetRecord
    mission: ArchiveMissionRecord
    source: ArchiveSourceOrganization
    disclaimer: str


class ArchiveSourcesListResponse(StrictArchiveModel):
    sources: list[ArchiveSourceOrganization]
    catalogue_verified_date: str
    disclaimer: str


class ArchiveMediaSearchResponse(StrictArchiveModel):
    query: str
    mission_id: str | None = None
    access_status: ArchiveAccessStatus
    retrieval_mode: Literal["live_fetch", "fresh_cache", "stale_fallback"]
    retrieved_at_utc: str | None = None
    cache_age_seconds: float | None = None
    is_stale_fallback: bool = False
    error_message: str | None = None
    total_hits: int | None = None
    page: int
    page_size: int
    has_more: bool
    items: list[ArchiveMediaItem] = Field(default_factory=list)
    provenance_source: str
    evidence_note: str
    disclaimer: str
