"""Shared orthogonal scientific data metadata model, temporal invariants, and bounded cache.

Preserves existing ScientificEvidenceRecord and all 9 EvidenceCategory values unchanged.
Attaches metadata strictly as additive sibling fields so existing API contracts stay intact.
"""

from __future__ import annotations

from collections import OrderedDict
from datetime import datetime, timedelta, timezone
import json
import threading
import time
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

FreshnessClass = Literal[
    "current",
    "recent",
    "delayed",
    "historical",
    "not_applicable",
    "unknown",
]

ScientificOriginClass = Literal[
    "observed",
    "model_derived",
    "derived_from_observations",
    "static_reference",
    "unknown",
]

AvailabilityStatus = Literal[
    "available",
    "partial",
    "unavailable",
    "unknown",
]

RetrievalState = Literal[
    "live_fetch",
    "fresh_cache",
    "stale_fallback",
    "local_computation",
]

TemporalReferenceKind = Literal[
    "requested_epoch",
    "observation_time",
    "publication_time",
    "catalogue_temporal_range",
    "not_applicable",
    "unknown",
]

TemporalAnomaly = Literal[
    "inverted_range",
    "future_timestamp",
    "unparseable",
]

LicenseVerificationStatus = Literal[
    "verified",
    "not_stated",
    "mixed",
    "unknown",
]

LicenseScope = Literal[
    "item",
    "collection",
    "agency_terms",
    "none",
]

FUTURE_SKEW_TOLERANCE = timedelta(minutes=5)

THEMIS_ATTRIBUTION = (
    "NASA Mars Odyssey THEMIS (producer); USGS Astrogeology Science Center (processor and STAC host)"
)
HORIZONS_ATTRIBUTION = (
    "NASA/JPL Solar System Dynamics Group, Horizons On-Line Ephemeris System (DE441 / mar099)"
)
MARS24_ATTRIBUTION = (
    "Allison, M. (1997), Geophys. Res. Lett. 24, 1967-1970; "
    "Allison, M. & McEwen, M. (2000), Planet. Space Sci. 48, 215-235; "
    "NASA GISS Mars24 algorithm (2015-06-30 revision)"
)
MARS24_REPO_CODE_LICENSE_NOTE = (
    "MARSIGHT implementation code is covered by the repository MIT License; "
    "upstream NASA GISS Mars24 software/redistribution license terms are not stated in repository metadata."
)
MARSIGHT_NON_AFFILIATION_NOTE = (
    "MARSIGHT is an independent project and is not affiliated with or endorsed by NASA."
)


class LicenseMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    license_id: str | None = None
    verification_status: LicenseVerificationStatus = "unknown"
    verified_scope: LicenseScope = "none"
    license_url: str | None = None
    agency_terms_note: str | None = None
    third_party_branding_note: str | None = None
    repo_code_license_note: str | None = None


class TemporalMetadata(BaseModel):
    """Distinct temporal metadata fields with structural reference_kind invariants.

    `reference_kind` classifies `authoritative_timestamp` exclusively when a single
    authoritative instant is asserted; when no single instant is asserted it identifies
    the primary temporal construct (`observation_time` interval or `catalogue_temporal_range`).
    Independent metadata fields (`catalogue_updated_at`, `publication_time_utc`,
    `retrieved_at`) may coexist without sharing `reference_kind`.
    """

    model_config = ConfigDict(extra="forbid")

    reference_kind: TemporalReferenceKind
    authoritative_timestamp: str | None = None
    requested_epoch_utc: str | None = None
    observation_start_utc: str | None = None
    observation_end_utc: str | None = None
    publication_time_utc: str | None = None
    catalogue_range_start_raw: str | None = None
    catalogue_range_end_raw: str | None = None
    catalogue_datetime_raw: str | None = None
    catalogue_updated_at: str | None = None
    retrieved_at: datetime | None = None
    anomaly: TemporalAnomaly | None = None
    note: str | None = None

    @model_validator(mode="after")
    def _validate_temporal_invariants(self) -> "TemporalMetadata":
        kind = self.reference_kind
        if kind == "observation_time":
            if (
                self.authoritative_timestamp is None
                and self.observation_start_utc is None
                and self.observation_end_utc is None
            ):
                raise ValueError(
                    "reference_kind='observation_time' requires at least one of "
                    "authoritative_timestamp, observation_start_utc, or observation_end_utc."
                )
        elif kind == "catalogue_temporal_range":
            if (
                self.authoritative_timestamp is not None
                or self.observation_start_utc is not None
                or self.observation_end_utc is not None
            ):
                raise ValueError(
                    "reference_kind='catalogue_temporal_range' requires authoritative_timestamp, "
                    "observation_start_utc, and observation_end_utc to be None."
                )
        elif kind == "requested_epoch":
            if self.requested_epoch_utc is None:
                raise ValueError("reference_kind='requested_epoch' requires requested_epoch_utc.")
            if self.authoritative_timestamp != self.requested_epoch_utc:
                raise ValueError(
                    "reference_kind='requested_epoch' requires authoritative_timestamp == requested_epoch_utc."
                )
            if self.observation_start_utc is not None or self.observation_end_utc is not None:
                raise ValueError(
                    "reference_kind='requested_epoch' requires observation_start_utc and observation_end_utc to be None."
                )
        elif kind == "publication_time":
            if self.publication_time_utc is None:
                raise ValueError("reference_kind='publication_time' requires publication_time_utc.")
            if self.authoritative_timestamp != self.publication_time_utc:
                raise ValueError(
                    "reference_kind='publication_time' requires authoritative_timestamp == publication_time_utc."
                )
        elif kind in ("not_applicable", "unknown"):
            if self.authoritative_timestamp is not None:
                raise ValueError(
                    f"reference_kind='{kind}' requires authoritative_timestamp to be None."
                )
        return self


class CacheMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cache_age_seconds: float | None = Field(default=None, ge=0.0)
    ttl_seconds: float | None = Field(default=None, ge=0.0)
    max_stale_seconds: float | None = Field(default=None, ge=0.0)
    is_stale_fallback: bool = False


class ScientificSourceMetadata(BaseModel):
    """Additive sibling metadata block preserving ScientificEvidenceRecord unchanged."""

    model_config = ConfigDict(extra="forbid")

    freshness_class: FreshnessClass
    scientific_origin: ScientificOriginClass
    availability: AvailabilityStatus
    availability_note: str | None = None
    validation_issues: list[str] = Field(default_factory=list)
    retrieval_state: RetrievalState
    temporal: TemporalMetadata
    cache: CacheMetadata = Field(default_factory=CacheMetadata)
    license: LicenseMetadata
    attribution: str


def _parse_iso_utc(raw: str | None) -> tuple[datetime | None, bool]:
    """Parse an ISO-8601 timestamp string into aware UTC; returns (dt, ok)."""
    if raw is None:
        return None, True
    text = raw.strip()
    if not text:
        return None, False
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None, False
    if parsed.tzinfo is None:
        return None, False
    return parsed.astimezone(timezone.utc), True


def _raw_str_or_none(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return str(value)


_UNKNOWN_LICENSE_PLACEHOLDERS = frozenset({"unknown", "unverified"})
_NOT_STATED_LICENSE_PLACEHOLDERS = frozenset({
    "tbd",
    "none",
    "n/a",
    "na",
    "null",
    "unspecified",
    "not stated",
    "not_stated",
    "not applicable",
    "pending",
})


def _item_license_from_stac_properties(
    props: dict[str, Any],
    *,
    agency_terms_note: str | None = None,
) -> LicenseMetadata:
    """Inspect properties.license strictly per item without inheriting collection defaults."""
    raw_license = props.get("license")
    if isinstance(raw_license, str):
        cleaned = raw_license.strip()
        lowered = cleaned.lower()
        if cleaned:
            if lowered in _UNKNOWN_LICENSE_PLACEHOLDERS:
                return LicenseMetadata(
                    license_id=None,
                    verification_status="unknown",
                    verified_scope="none",
                    license_url=None,
                    agency_terms_note=f"STAC item properties.license contains placeholder value '{cleaned}'; not verified.",
                    third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
                )
            if lowered in _NOT_STATED_LICENSE_PLACEHOLDERS:
                return LicenseMetadata(
                    license_id=None,
                    verification_status="not_stated",
                    verified_scope="none",
                    license_url=None,
                    agency_terms_note=f"STAC item properties.license contains non-license placeholder '{cleaned}'; not verified.",
                    third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
                )
            return LicenseMetadata(
                license_id=cleaned,
                verification_status="verified",
                verified_scope="item",
                license_url=None,
                agency_terms_note=(
                    agency_terms_note
                    or "Explicit machine-readable SPDX declaration in STAC item properties.license; no rel='license' deed link was observed."
                ),
                third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
            )
    return LicenseMetadata(
        license_id=None,
        verification_status="not_stated",
        verified_scope="none",
        license_url=None,
        agency_terms_note=agency_terms_note or "STAC item properties.license is omitted or empty.",
        third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
    )


def _evaluate_stac_temporal_metadata(
    props: dict[str, Any],
    retrieved_at: datetime,
) -> tuple[TemporalMetadata, list[str], AvailabilityStatus]:
    """Extract raw STAC catalogue temporal fields and detect anomalies without repairing them."""
    start_raw = _raw_str_or_none(props.get("start_datetime"))
    end_raw = _raw_str_or_none(props.get("end_datetime"))
    dt_raw = _raw_str_or_none(props.get("datetime"))
    updated_raw = _raw_str_or_none(props.get("updated"))
    created_raw = _raw_str_or_none(props.get("created"))
    catalogue_updated_raw = updated_raw if updated_raw is not None else created_raw

    retrieved_utc = retrieved_at.astimezone(timezone.utc) if retrieved_at.tzinfo else retrieved_at.replace(tzinfo=timezone.utc)

    issues: list[str] = []
    detected_anomalies: set[TemporalAnomaly] = set()

    has_range_or_dt = any(v is not None for v in (start_raw, end_raw, dt_raw))
    if not has_range_or_dt:
        issues.append("temporal_missing: STAC item omits start_datetime, end_datetime, and datetime.")

    start_dt, start_ok = _parse_iso_utc(start_raw)
    end_dt, end_ok = _parse_iso_utc(end_raw)
    dt_val, dt_ok = _parse_iso_utc(dt_raw)
    updated_dt, updated_ok = _parse_iso_utc(updated_raw)
    created_dt, created_ok = _parse_iso_utc(created_raw)

    if start_raw is not None and not start_ok:
        detected_anomalies.add("unparseable")
        issues.append(f"temporal_unparseable: start_datetime='{start_raw}' could not be parsed as timezone-aware ISO-8601.")
    if end_raw is not None and not end_ok:
        detected_anomalies.add("unparseable")
        issues.append(f"temporal_unparseable: end_datetime='{end_raw}' could not be parsed as timezone-aware ISO-8601.")
    if dt_raw is not None and not dt_ok:
        detected_anomalies.add("unparseable")
        issues.append(f"temporal_unparseable: datetime='{dt_raw}' could not be parsed as timezone-aware ISO-8601.")
    if updated_raw is not None and not updated_ok:
        detected_anomalies.add("unparseable")
        issues.append(f"temporal_unparseable: updated='{updated_raw}' could not be parsed as timezone-aware ISO-8601.")
    if created_raw is not None and not created_ok:
        detected_anomalies.add("unparseable")
        issues.append(f"temporal_unparseable: created='{created_raw}' could not be parsed as timezone-aware ISO-8601.")

    if start_dt is not None and end_dt is not None and start_dt > end_dt:
        detected_anomalies.add("inverted_range")
        issues.append(
            f"temporal_inverted_range: start_datetime ({start_raw}) is later than end_datetime ({end_raw}); preserved unmodified."
        )
    if created_dt is not None and updated_dt is not None and created_dt > updated_dt:
        detected_anomalies.add("inverted_range")
        issues.append(
            f"temporal_updated_before_created: created ({created_raw}) is later than updated ({updated_raw}); preserved unmodified."
        )

    for label, parsed in (
        ("updated", updated_dt),
        ("created", created_dt),
        ("start_datetime", start_dt),
        ("end_datetime", end_dt),
        ("datetime", dt_val),
    ):
        if parsed is not None and parsed > retrieved_utc + FUTURE_SKEW_TOLERANCE:
            detected_anomalies.add("future_timestamp")
            issues.append(
                f"temporal_future_timestamp: {label} exceeds retrieved_at by more than {int(FUTURE_SKEW_TOLERANCE.total_seconds() // 60)} minutes."
            )

    # Deterministic primary anomaly precedence while validation_issues retains every finding.
    anomaly: TemporalAnomaly | None = (
        "unparseable"
        if "unparseable" in detected_anomalies
        else "inverted_range"
        if "inverted_range" in detected_anomalies
        else "future_timestamp"
        if "future_timestamp" in detected_anomalies
        else None
    )

    reference_kind: TemporalReferenceKind = "catalogue_temporal_range" if has_range_or_dt else "unknown"
    availability: AvailabilityStatus = "partial" if issues else "available"
    note = (
        "Published STAC catalogue temporal fields are preserved verbatim and are NOT verified observation acquisition timestamps."
    )

    temporal = TemporalMetadata(
        reference_kind=reference_kind,
        authoritative_timestamp=None,
        requested_epoch_utc=None,
        observation_start_utc=None,
        observation_end_utc=None,
        publication_time_utc=None,
        catalogue_range_start_raw=start_raw,
        catalogue_range_end_raw=end_raw,
        catalogue_datetime_raw=dt_raw,
        catalogue_updated_at=catalogue_updated_raw,
        retrieved_at=retrieved_utc,
        anomaly=anomaly,
        note=note,
    )
    return temporal, issues, availability


def build_themis_item_metadata(
    props: dict[str, Any],
    retrieved_at: datetime,
    *,
    retrieval_state: RetrievalState = "live_fetch",
    cache_age_seconds: float | None = None,
    ttl_seconds: float | None = None,
) -> ScientificSourceMetadata:
    """Build strict 5-axis metadata for one mo_themis_controlled_mosaics STAC item."""
    temporal, issues, availability = _evaluate_stac_temporal_metadata(props, retrieved_at)
    license_meta = _item_license_from_stac_properties(
        props,
        agency_terms_note=(
            "Explicit machine-readable SPDX declaration in STAC item properties.license; "
            "no rel='license' legal deed link was observed."
            if isinstance(props.get("license"), str) and props.get("license", "").strip()
            else "STAC item properties.license is omitted; no collection-level license is inherited implicitly."
        ),
    )
    avail_note = (
        "Item record is accessible for discovery, but published metadata failed validation checks."
        if availability == "partial"
        else None
    )
    return ScientificSourceMetadata(
        freshness_class="unknown",
        scientific_origin="derived_from_observations",
        availability=availability,
        availability_note=avail_note,
        validation_issues=issues,
        retrieval_state=retrieval_state,
        temporal=temporal,
        cache=CacheMetadata(
            cache_age_seconds=cache_age_seconds,
            ttl_seconds=ttl_seconds,
            is_stale_fallback=False,
        ),
        license=license_meta,
        attribution=THEMIS_ATTRIBUTION,
    )


def build_stac_item_metadata(
    collection: str,
    props: dict[str, Any],
    retrieved_at: datetime,
    *,
    themis_collection_id: str = "mo_themis_controlled_mosaics",
    attribution: str | None = None,
    retrieval_state: RetrievalState = "live_fetch",
    cache_age_seconds: float | None = None,
    ttl_seconds: float | None = None,
) -> ScientificSourceMetadata:
    """Build additive 5-axis metadata for a STAC discovery item."""
    if collection == themis_collection_id:
        return build_themis_item_metadata(
            props,
            retrieved_at,
            retrieval_state=retrieval_state,
            cache_age_seconds=cache_age_seconds,
            ttl_seconds=ttl_seconds,
        )
    temporal, issues, availability = _evaluate_stac_temporal_metadata(props, retrieved_at)
    license_meta = _item_license_from_stac_properties(props)
    return ScientificSourceMetadata(
        freshness_class="unknown",
        scientific_origin="derived_from_observations",
        availability=availability,
        availability_note=(
            "Item record is accessible for discovery, but published metadata has temporal warnings."
            if availability == "partial"
            else None
        ),
        validation_issues=issues,
        retrieval_state=retrieval_state,
        temporal=temporal,
        cache=CacheMetadata(
            cache_age_seconds=cache_age_seconds,
            ttl_seconds=ttl_seconds,
            is_stale_fallback=False,
        ),
        license=license_meta,
        attribution=attribution or "USGS Astrogeology Science Center (STAC host/processor); NASA Mars Reconnaissance Orbiter",
    )


def build_mars24_metadata(requested_epoch_utc: str) -> ScientificSourceMetadata:
    """Build 5-axis metadata for deterministic local NASA GISS Mars24 calculation."""
    return ScientificSourceMetadata(
        freshness_class="not_applicable",
        scientific_origin="model_derived",
        availability="available",
        availability_note=None,
        validation_issues=[],
        retrieval_state="local_computation",
        temporal=TemporalMetadata(
            reference_kind="requested_epoch",
            authoritative_timestamp=requested_epoch_utc,
            requested_epoch_utc=requested_epoch_utc,
            retrieved_at=None,
            note="Deterministic local computation epoch; not an external telemetry observation or HTTP retrieval time.",
        ),
        cache=CacheMetadata(),
        license=LicenseMetadata(
            license_id=None,
            verification_status="not_stated",
            verified_scope="none",
            license_url=None,
            agency_terms_note=(
                "Scientific algorithm citations are preserved in attribution, but upstream NASA GISS Mars24 "
                "software/redistribution license terms are not stated in repository metadata."
            ),
            third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
            repo_code_license_note=MARS24_REPO_CODE_LICENSE_NOTE,
        ),
        attribution=MARS24_ATTRIBUTION,
    )


def build_horizons_metadata(
    epoch_utc: str,
    retrieved_at: datetime,
    *,
    retrieval_state: RetrievalState = "live_fetch",
    availability: AvailabilityStatus = "available",
    availability_note: str | None = None,
    validation_issues: list[str] | None = None,
    cache_age_seconds: float | None = None,
    ttl_seconds: float | None = None,
    max_stale_seconds: float | None = None,
    is_stale_fallback: bool = False,
) -> ScientificSourceMetadata:
    """Build 5-axis metadata for JPL Horizons geocentric Earth-Mars geometry."""
    retrieved_utc = retrieved_at.astimezone(timezone.utc) if retrieved_at.tzinfo else retrieved_at.replace(tzinfo=timezone.utc)
    freshness: FreshnessClass = "not_applicable" if availability == "available" else "unknown"
    return ScientificSourceMetadata(
        freshness_class=freshness,
        scientific_origin="model_derived",
        availability=availability,
        availability_note=availability_note,
        validation_issues=list(validation_issues or ()),
        retrieval_state=retrieval_state,
        temporal=TemporalMetadata(
            reference_kind="requested_epoch",
            authoritative_timestamp=epoch_utc,
            requested_epoch_utc=epoch_utc,
            retrieved_at=retrieved_utc,
            note="Normalized UTC ephemeris epoch (whole-minute precision). Retrieved_at records upstream fetch time separately.",
        ),
        cache=CacheMetadata(
            cache_age_seconds=cache_age_seconds,
            ttl_seconds=ttl_seconds,
            max_stale_seconds=max_stale_seconds,
            is_stale_fallback=is_stale_fallback,
        ),
        license=LicenseMetadata(
            license_id=None,
            verification_status="not_stated",
            verified_scope="none",
            license_url="https://ssd-api.jpl.nasa.gov/doc/horizons.html",
            agency_terms_note=(
                "JPL Horizons API JSON response identifies NASA/JPL Horizons API source metadata "
                "but does not declare an SPDX license identifier."
            ),
            third_party_branding_note=MARSIGHT_NON_AFFILIATION_NOTE,
        ),
        attribution=HORIZONS_ATTRIBUTION,
    )


class _CacheEntry:
    __slots__ = ("value", "size_bytes", "stored_monotonic", "ttl_sec", "max_stale_sec", "retrieved_at")

    def __init__(
        self,
        value: dict[str, Any],
        size_bytes: int,
        stored_monotonic: float,
        ttl_sec: float,
        max_stale_sec: float,
        retrieved_at: datetime,
    ) -> None:
        self.value = value
        self.size_bytes = size_bytes
        self.stored_monotonic = stored_monotonic
        self.ttl_sec = ttl_sec
        self.max_stale_sec = max_stale_sec
        self.retrieved_at = retrieved_at


class BoundedByteTtlCache:
    """Thread-safe LRU cache bounded by BOTH entry count AND serialized UTF-8 byte size."""

    def __init__(self, max_entries: int = 128, max_bytes: int = 1_048_576) -> None:
        self._max_entries = max(1, int(max_entries))
        self._max_bytes = max(1, int(max_bytes))
        self._lock = threading.Lock()
        self._store: OrderedDict[tuple[Any, ...], _CacheEntry] = OrderedDict()
        self._total_bytes = 0
        self.hits = 0
        self.stale_hits = 0
        self.misses = 0

    def _estimate_bytes(self, value: dict[str, Any]) -> int:
        return len(json.dumps(value, separators=(",", ":"), default=str).encode("utf-8"))

    def get_fresh(
        self,
        key: tuple[Any, ...],
        now_monotonic: float | None = None,
    ) -> tuple[dict[str, Any], float, datetime, float] | None:
        now = time.monotonic() if now_monotonic is None else now_monotonic
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                self.misses += 1
                return None
            age = max(0.0, now - entry.stored_monotonic)
            if age >= entry.ttl_sec:
                if age >= entry.max_stale_sec:
                    self._total_bytes -= entry.size_bytes
                    del self._store[key]
                self.misses += 1
                return None
            self._store.move_to_end(key)
            self.hits += 1
            return entry.value, age, entry.retrieved_at, entry.ttl_sec

    def get_stale(
        self,
        key: tuple[Any, ...],
        now_monotonic: float | None = None,
    ) -> tuple[dict[str, Any], float, datetime, float] | None:
        now = time.monotonic() if now_monotonic is None else now_monotonic
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                return None
            age = max(0.0, now - entry.stored_monotonic)
            if age >= entry.max_stale_sec:
                self._total_bytes -= entry.size_bytes
                del self._store[key]
                return None
            self._store.move_to_end(key)
            self.stale_hits += 1
            return entry.value, age, entry.retrieved_at, entry.ttl_sec

    def set(
        self,
        key: tuple[Any, ...],
        value: dict[str, Any],
        *,
        ttl_sec: float,
        max_stale_sec: float,
        retrieved_at: datetime,
        now_monotonic: float | None = None,
    ) -> bool:
        if ttl_sec <= 0 and max_stale_sec <= 0:
            return False
        size_bytes = self._estimate_bytes(value)
        if size_bytes > self._max_bytes:
            return False
        now = time.monotonic() if now_monotonic is None else now_monotonic
        with self._lock:
            existing = self._store.pop(key, None)
            if existing is not None:
                self._total_bytes -= existing.size_bytes
            self._store[key] = _CacheEntry(
                value=value,
                size_bytes=size_bytes,
                stored_monotonic=now,
                ttl_sec=max(0.0, float(ttl_sec)),
                max_stale_sec=max(float(ttl_sec), float(max_stale_sec)),
                retrieved_at=retrieved_at,
            )
            self._total_bytes += size_bytes
            while len(self._store) > self._max_entries or self._total_bytes > self._max_bytes:
                _, evicted = self._store.popitem(last=False)
                self._total_bytes -= evicted.size_bytes
        return True

    def stats(self) -> dict[str, int]:
        with self._lock:
            return {
                "entries": len(self._store),
                "bytes": self._total_bytes,
                "max_entries": self._max_entries,
                "max_bytes": self._max_bytes,
                "hits": self.hits,
                "stale_hits": self.stale_hits,
                "misses": self.misses,
            }

    def clear(self) -> None:
        with self._lock:
            self._store.clear()
            self._total_bytes = 0
