"""Strict Pydantic v2 schemas for G4-B Active Mars Missions Intelligence."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


OperationalStatus = Literal[
    "operational",
    "extended_mission",
    "ended",
    "inactive",
    "status_unknown",
]

MissionType = Literal["rover", "orbiter", "lander", "helicopter"]

ObservationFreshness = Literal[
    "newly_published",
    "delayed",
    "historical",
    "archive",
    "unknown",
]

MissionDataAvailability = Literal[
    "available",
    "partially_available",
    "no_data_returned",
    "temporarily_unavailable",
    "unsupported",
    "unknown",
]

RetrievalMode = Literal[
    "live_fetch",
    "fresh_cache",
    "stale_fallback",
    "catalogue_only",
]


class StrictMissionModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MissionInstrument(StrictMissionModel):
    code: str
    name: str
    category: str
    description: str


class MissionResourceLink(StrictMissionModel):
    label: str
    url: str
    resource_kind: Literal["official_site", "data_portal", "raw_images", "pds_archive", "status_source", "stac_collection"]


class MissionRecord(StrictMissionModel):
    mission_id: str
    name: str
    spacecraft_name: str
    operator: str
    mission_type: MissionType
    description: str
    launch_date: str | None = None
    arrival_date: str | None = None
    end_date: str | None = None
    location_label: str
    operational_status: OperationalStatus
    operational_status_note: str
    status_verification_date: str
    status_source_url: str
    official_url: str
    data_portal_url: str
    observation_feed_supported: bool
    observation_source_id: str | None = None
    data_availability: MissionDataAvailability
    data_freshness: ObservationFreshness
    freshness_note: str
    marsight_catalogue_collection: str | None = None
    instruments: list[MissionInstrument] = Field(default_factory=list)
    resources: list[MissionResourceLink] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    attribution: str


class ObservationImageFiles(StrictMissionModel):
    small: str | None = None
    medium: str | None = None
    large: str | None = None
    full_res: str | None = None


class ObservationCoordinates(StrictMissionModel):
    lat_deg: float
    lon_deg: float
    coordinate_convention: Literal["planetocentric_mars2000", "planetodetic_mars2000"]


class MissionObservation(StrictMissionModel):
    observation_id: str
    mission_id: str
    title: str
    caption: str | None = None
    instrument_code: str | None = None
    instrument_filter: str | None = None
    observation_category: str
    sol: int | None = None
    acquisition_timestamp_raw: str | None = None
    acquisition_timestamp_utc: str | None = None
    mars_local_solar_time_raw: str | None = None
    publication_timestamp_utc: str | None = None
    source_updated_at: str | None = None
    sample_type: str | None = None
    site_id: str | None = None
    drive_id: str | None = None
    coordinates: ObservationCoordinates | None = None
    coordinate_convention: str | None = None
    coordinate_note: str
    source_url: str | None = None
    image_files: ObservationImageFiles = Field(default_factory=ObservationImageFiles)
    credit: str | None = None
    freshness: ObservationFreshness
    provenance_source: str
    limitations: list[str] = Field(default_factory=list)


class MissionSourceHealth(StrictMissionModel):
    source_id: str
    label: str
    mission_ids: list[str]
    adapter_supported: bool
    availability: MissionDataAvailability
    freshness: ObservationFreshness
    retrieval_mode: RetrievalMode
    last_successful_retrieval_utc: str | None = None
    last_error_summary: str | None = None
    cache_ttl_seconds: int | None = None
    max_stale_seconds: int | None = None
    endpoint_description: str
    limitations: list[str] = Field(default_factory=list)


class MissionsListResponse(StrictMissionModel):
    missions: list[MissionRecord]
    total_count: int
    catalogue_verified_date: str
    disclaimer: str


class MissionDetailResponse(StrictMissionModel):
    mission: MissionRecord
    source_health: MissionSourceHealth | None = None
    disclaimer: str


class MissionObservationsResponse(StrictMissionModel):
    mission_id: str
    mission_name: str
    availability: MissionDataAvailability
    availability_note: str
    freshness: ObservationFreshness
    retrieval_mode: RetrievalMode
    retrieved_at_utc: str | None = None
    cache_age_seconds: float | None = None
    cache_ttl_seconds: int | None = None
    is_stale_fallback: bool = False
    error_message: str | None = None
    page: int
    page_size: int
    total_matching_results: int | None = None
    total_mission_images: int | None = None
    has_more: bool = False
    filters_applied: dict[str, str | int | None] = Field(default_factory=dict)
    unsupported_filters_note: str | None = None
    observations: list[MissionObservation] = Field(default_factory=list)
    provenance_source: str | None = None
    limitations: list[str] = Field(default_factory=list)
    disclaimer: str


class MissionSourcesStatusResponse(StrictMissionModel):
    sources: list[MissionSourceHealth]
    checked_at_utc: str
    disclaimer: str
