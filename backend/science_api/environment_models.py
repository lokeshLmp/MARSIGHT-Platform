"""Strict Pydantic v2 schemas for G4-D Mars Environment Intelligence."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


EnvironmentDomain = Literal[
    "atmosphere",
    "weather_dust",
    "radiation_space",
    "rover_surface",
    "orbital_context",
    "synthesis",
]

MeasurementClassification = Literal[
    "direct_instrument_observation",
    "calibrated_processed_product",
    "model_derived_estimate",
    "historical_summary",
    "documentation_only",
]

EnvironmentFreshness = Literal[
    "delayed_public_feed",
    "stale_upstream_feed",
    "historical",
    "archive",
    "reference_constant",
    "unknown",
]

EnvironmentAccessStatus = Literal[
    "verified_api",
    "official_external_catalogue",
    "official_download_resource",
    "historical_reference",
    "empty_upstream_feed",
    "temporarily_unavailable",
    "deferred",
]

RetrievalMode = Literal["direct_fetch", "fresh_cache", "stale_fallback", "catalogue_only"]

CacheStatus = Literal[
    "bypassed_direct_fetch",
    "fresh_local_cache",
    "stale_cache_fallback",
    "unavailable",
]


class StrictEnvironmentModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EnvironmentSourceRecord(StrictEnvironmentModel):
    source_id: str
    name: str
    short_name: str
    organization: str
    url: str
    access_method: Literal["public_json_api", "internal_existing_api", "external_pds_archive", "published_reference", "deferred_not_integrated"]
    access_status: EnvironmentAccessStatus
    is_free: bool = True
    machine_readable: bool
    operational_or_archival: Literal["delayed_public_feed", "stale_public_feed", "archival_dataset", "reference_publication", "deferred"]
    temporal_coverage: str
    spatial_coverage: str
    variables: list[str] = Field(default_factory=list)
    update_frequency: str | None = None
    licensing_note: str
    limitations: list[str] = Field(default_factory=list)


class EnvironmentObservationRecord(StrictEnvironmentModel):
    observation_id: str
    domain: EnvironmentDomain
    variable: str
    value_display: str
    numeric_value: float | None = None
    numeric_min: float | None = None
    numeric_max: float | None = None
    unit: str
    uncertainty: str | None = None
    acquisition_timestamp_label: str
    retrieved_at_utc: str | None = None
    spatial_location: str
    instrument: str | None = None
    mission_id: str | None = None
    mission_name: str | None = None
    source_id: str
    source_organization: str
    dataset_id: str | None = None
    source_url: str
    measurement_classification: MeasurementClassification
    processing_level: str
    quality_flags: list[str] = Field(default_factory=list)
    temporal_coverage: str
    freshness: EnvironmentFreshness
    limitations: list[str] = Field(default_factory=list)


class RoverWeatherSolRecord(StrictEnvironmentModel):
    sol: int | None = None
    terrestrial_date: str | None = None
    ls_deg: float | None = None
    season_label: str | None = None
    min_air_temp_c: float | None = None
    max_air_temp_c: float | None = None
    min_ground_temp_c: float | None = None
    max_ground_temp_c: float | None = None
    pressure_pa: float | None = None
    pressure_qualifier: str | None = None
    atmo_opacity_label: str | None = None
    uv_irradiance_index: str | None = None
    sunrise_local: str | None = None
    sunset_local: str | None = None
    missing_fields: list[str] = Field(default_factory=list)


class RoverWeatherSummaryStats(StrictEnvironmentModel):
    total_sols_in_feed: int
    returned_sols_count: int
    latest_sol: int | None = None
    latest_terrestrial_date: str | None = None
    earliest_terrestrial_date: str | None = None
    pressure_pa_min: float | None = None
    pressure_pa_max: float | None = None
    pressure_pa_mean: float | None = None
    pressure_valid_count: int = 0
    air_temp_c_min: float | None = None
    air_temp_c_max: float | None = None
    air_temp_valid_count: int = 0
    is_upstream_stale: bool = False
    observation_age_days: int | None = None
    stale_threshold_days: int = 30
    timestamp_precision_note: str = (
        "Upstream terrestrial_date is a bare YYYY-MM-DD date with no explicit timezone; "
        "age is computed against UTC date (±1 day ambiguity)."
    )
    staleness_note: str | None = None


class EnvironmentRoverWeatherResponse(StrictEnvironmentModel):
    mission_id: str
    mission_name: str
    instrument: str
    location_label: str
    source_id: str
    source_url: str
    source_organization: str
    measurement_classification: MeasurementClassification
    freshness: EnvironmentFreshness
    access_status: EnvironmentAccessStatus
    retrieval_mode: RetrievalMode
    retrieval_succeeded: bool = True
    cache_status: CacheStatus = "bypassed_direct_fetch"
    retrieved_at_utc: str | None = None
    cache_age_seconds: float | None = None
    is_stale_fallback: bool = False
    error_message: str | None = None
    upstream_disclaimer: str | None = None
    units: dict[str, str]
    summary: RoverWeatherSummaryStats | None = None
    sols: list[RoverWeatherSolRecord] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    disclaimer: str


class EnvironmentSynthesisItem(StrictEnvironmentModel):
    synthesis_id: str
    domain: EnvironmentDomain
    title: str
    summary: str
    planning_relevance: str
    supporting_observation_ids: list[str] = Field(default_factory=list)
    supporting_source_ids: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class EnvironmentOverviewCounts(StrictEnvironmentModel):
    total_sources: int
    verified_api_sources: int
    external_archive_sources: int
    deferred_sources: int
    total_catalogue_observations: int
    observations_by_domain: dict[str, int]
    observations_by_classification: dict[str, int]
    total_synthesis_items: int


class EnvironmentOverviewResponse(StrictEnvironmentModel):
    catalogue_verified_date: str
    counts: EnvironmentOverviewCounts
    existing_internal_endpoints: dict[str, str]
    disclaimer: str


class EnvironmentSourcesResponse(StrictEnvironmentModel):
    sources: list[EnvironmentSourceRecord]
    catalogue_verified_date: str
    disclaimer: str


class EnvironmentObservationsResponse(StrictEnvironmentModel):
    observations: list[EnvironmentObservationRecord]
    total_matching: int
    page: int
    page_size: int
    has_more: bool
    disclaimer: str


class EnvironmentObservationDetailResponse(StrictEnvironmentModel):
    observation: EnvironmentObservationRecord
    source: EnvironmentSourceRecord
    disclaimer: str


class EnvironmentSynthesisResponse(StrictEnvironmentModel):
    items: list[EnvironmentSynthesisItem]
    total_count: int
    disclaimer: str
