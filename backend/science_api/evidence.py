"""Shared scientific evidence categories and structured provenance records."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

EvidenceCategory = Literal[
    "measured_orbital_observation",
    "measured_terrain_product",
    "derived_terrain_measurement",
    "derived_deterministic_calculation",
    "interpreted_geological_mapping",
    "historical_measurement",
    "climatological_range",
    "engineering_assumption",
    "unavailable",
]

EVIDENCE_CATEGORY_LABELS: dict[EvidenceCategory, str] = {
    "measured_orbital_observation": "Measured orbital observation",
    "measured_terrain_product": "Measured terrain product",
    "derived_terrain_measurement": "Derived terrain measurement",
    "derived_deterministic_calculation": "Derived deterministic calculation",
    "interpreted_geological_mapping": "Interpreted geological mapping",
    "historical_measurement": "Historical measurement",
    "climatological_range": "Climatological range",
    "engineering_assumption": "Engineering assumption",
    "unavailable": "Unavailable",
}


class ScientificEvidenceRecord(BaseModel):
    """Structured provenance record attached to scientific outputs and datasets."""

    model_config = ConfigDict(extra="forbid")

    category: EvidenceCategory
    source: str
    product_or_collection_id: str | None = None
    spatial_coverage: str
    resolution: str | None = None
    date_value: str | None = None
    date_verified: bool = False
    crs: str | None = None
    vertical_reference: str | None = None
    processing_method: str
    limitations: list[str] = Field(default_factory=list)
    missing_data_state: str = "none"
