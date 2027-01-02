"""Bounded NASA/JPL/CAB Mars weather adapter and FastAPI router for G4-D Environment Intelligence."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import math
import re
import threading
import time
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query
import httpx

from .data_metadata import BoundedByteTtlCache
from .environment_catalogue import (
    ENVIRONMENT_DISCLAIMER,
    ENVIRONMENT_OBSERVATIONS,
    ENVIRONMENT_OBSERVATION_BY_ID,
    ENVIRONMENT_SOURCES,
    ENVIRONMENT_SOURCE_BY_ID,
    ENVIRONMENT_SYNTHESIS,
    ENVIRONMENT_VERIFIED_DATE,
    EXISTING_INTERNAL_ENDPOINTS,
)
from .environment_models import (
    EnvironmentDomain,
    EnvironmentObservationDetailResponse,
    EnvironmentObservationsResponse,
    EnvironmentOverviewCounts,
    EnvironmentOverviewResponse,
    EnvironmentRoverWeatherResponse,
    EnvironmentSourcesResponse,
    EnvironmentSynthesisResponse,
    MeasurementClassification,
    RoverWeatherSolRecord,
    RoverWeatherSummaryStats,
)

logger = logging.getLogger("marsight.environment")

NASA_WEATHER_BASE_URL = "https://mars.nasa.gov/rss/api/"
_ALLOWED_WEATHER_CATEGORIES = frozenset({"msl", "mars2020"})
_ALLOWED_ENV_HOSTS = frozenset({
    "mars.nasa.gov",
    "nssdc.gsfc.nasa.gov",
    "pds-ppi.igpp.ucla.edu",
    "pds-atmospheres.nmsu.edu",
    "pds-geosciences.wustl.edu",
    "ccmc.gsfc.nasa.gov",
    "science.nasa.gov",
    "psa.esa.int",
})
_MISSION_WEATHER_CONFIG: dict[str, dict[str, Any]] = {
    "msl-curiosity": {
        "category": "msl",
        "mission_name": "Mars Science Laboratory / Curiosity",
        "instrument": "REMS (Rover Environmental Monitoring Station)",
        "location_label": "Gale Crater rover-local",
        "source_id": "nasa_jpl_msl_rems_weather",
        "source_url": "https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json",
        "source_organization": "NASA / JPL / Centro de Astrobiologia (CAB)",
        "max_bytes": 3_145_728,  # 3 MiB cap (MSL REMS JSON payload is ~1.73 MiB)
        "units": {
            "pressure_pa": "Pa",
            "min_air_temp_c": "°C",
            "max_air_temp_c": "°C",
            "min_ground_temp_c": "°C",
            "max_ground_temp_c": "°C",
            "ls_deg": "deg",
        },
        "limitations": [
            "Outreach-only summary provided by CAB — NOT calibrated PDS REMS science records.",
            "Rover body, shade, orientation, and dust influence sensor readings.",
            "REMS sampling is non-continuous across sols; missing values ('--') are returned as null.",
        ],
    },
    "mars2020-perseverance": {
        "category": "mars2020",
        "mission_name": "Mars 2020 / Perseverance",
        "instrument": "MEDA (Mars Environmental Dynamics Analyzer)",
        "location_label": "Jezero Crater rover-local",
        "source_id": "nasa_jpl_m2020_meda_weather",
        "source_url": "https://mars.nasa.gov/rss/api/?feed=weather&category=mars2020&feedtype=json",
        "source_organization": "NASA / JPL / Centro de Astrobiologia (CAB)",
        "max_bytes": 262_144,  # 256 KiB cap
        "units": {
            "pressure_pa": "Pa",
            "min_air_temp_c": "°C",
            "max_air_temp_c": "°C",
            "ls_deg": "deg",
        },
        "limitations": [
            "Public outreach weather feed (NOT calibrated PDS4 MEDA science bundles).",
            "Missing values encoded as '--' are returned strictly as null.",
        ],
    },
}

ENV_CONNECT_TIMEOUT_SEC = 5.0
ENV_READ_TIMEOUT_SEC = 12.0
ENV_CACHE_TTL_SEC = 1800.0  # 30 min fresh TTL
ENV_MAX_STALE_SEC = 21600.0  # 6 h stale fallback
ENV_CACHE_MAX_ENTRIES = 8
ENV_CACHE_MAX_BYTES = 4_194_304
STALE_FEED_DAYS_THRESHOLD = 30
MAX_CACHED_SOLS = 365

router = APIRouter(prefix="/api/v1/environment/intelligence", tags=["mars environment intelligence"])


class EnvironmentSourceUnavailable(Exception):
    """Raised when an allowlisted weather endpoint fails or returns malformed data."""


def _safe_env_https_url(raw: Any) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or "\\" in cleaned or any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        return None
    try:
        parsed = urlparse(cleaned)
        port = parsed.port
    except ValueError:
        return None
    if parsed.scheme.lower() != "https" or port not in (None, 443):
        return None
    if parsed.username or parsed.password:
        return None
    host = (parsed.hostname or "").lower()
    if host not in _ALLOWED_ENV_HOSTS:
        return None
    return cleaned


def _parse_opt_float(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = float(raw)
        return val if math.isfinite(val) else None
    if isinstance(raw, str):
        cleaned = raw.strip()
        if not cleaned or cleaned in {"--", "N/A", "null", "UNK"}:
            return None
        try:
            val = float(cleaned)
        except ValueError:
            return None
        return val if math.isfinite(val) else None
    return None


def _parse_opt_int(raw: Any) -> int | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw if 0 <= raw <= 100_000 else None
    if isinstance(raw, str):
        cleaned = raw.strip()
        if cleaned.isdigit():
            val = int(cleaned)
            return val if 0 <= val <= 100_000 else None
    return None


def _parse_opt_str(raw: Any, max_len: int = 120) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned or cleaned in {"--", "N/A", "UNK"}:
        return None
    return cleaned[:max_len]


def _normalize_weather_sol(raw: dict[str, Any], *, is_rems: bool) -> RoverWeatherSolRecord | None:
    if not isinstance(raw, dict):
        return None
    sol = _parse_opt_int(raw.get("sol"))
    t_date = _parse_opt_str(raw.get("terrestrial_date"), 32)
    if sol is None and t_date is None:
        return None

    ls_deg = _parse_opt_float(raw.get("ls"))
    season_label = _parse_opt_str(raw.get("season"), 48)
    min_air = _parse_opt_float(raw.get("min_temp"))
    max_air = _parse_opt_float(raw.get("max_temp"))
    pressure_pa = _parse_opt_float(raw.get("pressure"))
    # Reject physically implausible negative pressure values
    if pressure_pa is not None and pressure_pa <= 0:
        pressure_pa = None
    # Reject impossible temperatures below absolute zero
    if min_air is not None and min_air < -273.15:
        min_air = None
    if max_air is not None and max_air < -273.15:
        max_air = None

    min_gts = _parse_opt_float(raw.get("min_gts_temp")) if is_rems else None
    max_gts = _parse_opt_float(raw.get("max_gts_temp")) if is_rems else None
    if min_gts is not None and min_gts < -273.15:
        min_gts = None
    if max_gts is not None and max_gts < -273.15:
        max_gts = None

    missing: list[str] = []
    for fname, val in (
        ("pressure_pa", pressure_pa),
        ("min_air_temp_c", min_air),
        ("max_air_temp_c", max_air),
        ("ls_deg", ls_deg),
    ):
        if val is None:
            missing.append(fname)

    return RoverWeatherSolRecord(
        sol=sol,
        terrestrial_date=t_date,
        ls_deg=ls_deg,
        season_label=season_label,
        min_air_temp_c=min_air,
        max_air_temp_c=max_air,
        min_ground_temp_c=min_gts,
        max_ground_temp_c=max_gts,
        pressure_pa=pressure_pa,
        pressure_qualifier=_parse_opt_str(raw.get("pressure_string"), 32) if is_rems else None,
        atmo_opacity_label=_parse_opt_str(raw.get("atmo_opacity"), 48) if is_rems else None,
        uv_irradiance_index=_parse_opt_str(raw.get("local_uv_irradiance_index"), 48) if is_rems else None,
        sunrise_local=_parse_opt_str(raw.get("sunrise"), 24),
        sunset_local=_parse_opt_str(raw.get("sunset"), 24),
        missing_fields=missing,
    )


_DATE_YYYY_MM_DD_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIMESTAMP_PRECISION_NOTE = (
    "Upstream terrestrial_date is a bare YYYY-MM-DD date with no explicit timezone; "
    "age is computed against UTC calendar date (±1 day ambiguity)."
)


def _compute_staleness(latest_date_str: str | None, now_utc: datetime) -> tuple[bool, int | None, str | None]:
    """Classify upstream observation freshness strictly from the observation date, never retrieval time."""
    if not isinstance(latest_date_str, str) or not latest_date_str.strip():
        return True, None, "Latest terrestrial date missing from upstream feed; treated as stale."
    cleaned = latest_date_str.strip()
    if not _DATE_YYYY_MM_DD_RE.match(cleaned):
        return (
            True,
            None,
            f"Unparseable or invalid latest terrestrial date: {latest_date_str!r}; treated as stale.",
        )
    try:
        latest_date = datetime.strptime(cleaned, "%Y-%m-%d").date()
    except ValueError:
        return (
            True,
            None,
            f"Unparseable or invalid latest terrestrial date: {latest_date_str!r}; treated as stale.",
        )
    age_days = (now_utc.date() - latest_date).days
    if age_days < -1:
        return (
            True,
            age_days,
            f"Upstream observation date {cleaned} is {abs(age_days)} days in the future relative to UTC now; "
            "treated as unverified/stale.",
        )
    if age_days > STALE_FEED_DAYS_THRESHOLD:
        return (
            True,
            age_days,
            f"Upstream feed is stale: latest sol date {cleaned} is {age_days} days old "
            f"(threshold: >{STALE_FEED_DAYS_THRESHOLD} days; not current Mars weather).",
        )
    return False, age_days, None


def _compute_summary(
    all_sols_count: int,
    subset: list[RoverWeatherSolRecord],
    *,
    latest_sol_record: RoverWeatherSolRecord | None,
    earliest_date: str | None,
    now_utc: datetime,
) -> RoverWeatherSummaryStats:
    pressures = [s.pressure_pa for s in subset if s.pressure_pa is not None]
    temps: list[float] = []
    for s in subset:
        if s.min_air_temp_c is not None:
            temps.append(s.min_air_temp_c)
        if s.max_air_temp_c is not None:
            temps.append(s.max_air_temp_c)
    latest_date = latest_sol_record.terrestrial_date if latest_sol_record else None
    is_stale, age_days, stale_note = _compute_staleness(latest_date, now_utc)
    return RoverWeatherSummaryStats(
        total_sols_in_feed=all_sols_count,
        returned_sols_count=len(subset),
        latest_sol=latest_sol_record.sol if latest_sol_record else None,
        latest_terrestrial_date=latest_date,
        earliest_terrestrial_date=earliest_date,
        pressure_pa_min=min(pressures) if pressures else None,
        pressure_pa_max=max(pressures) if pressures else None,
        pressure_pa_mean=round(sum(pressures) / len(pressures), 2) if pressures else None,
        pressure_valid_count=len(pressures),
        air_temp_c_min=min(temps) if temps else None,
        air_temp_c_max=max(temps) if temps else None,
        air_temp_valid_count=len(temps),
        is_upstream_stale=is_stale,
        observation_age_days=age_days,
        stale_threshold_days=STALE_FEED_DAYS_THRESHOLD,
        timestamp_precision_note=_TIMESTAMP_PRECISION_NOTE,
        staleness_note=stale_note,
    )


class NasaMarsWeatherAdapter:
    """Bounded, allowlisted adapter for NASA/JPL/CAB REMS & MEDA public weather JSON feeds."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client: httpx.Client | None = None
        self._cache = BoundedByteTtlCache(
            max_entries=ENV_CACHE_MAX_ENTRIES,
            max_bytes=ENV_CACHE_MAX_BYTES,
        )

    def _get_client(self) -> httpx.Client:
        with self._lock:
            if self._client is None or self._client.is_closed:
                self._client = httpx.Client(
                    timeout=httpx.Timeout(
                        connect=ENV_CONNECT_TIMEOUT_SEC,
                        read=ENV_READ_TIMEOUT_SEC,
                        write=5.0,
                        pool=5.0,
                    ),
                    follow_redirects=False,
                    headers={"User-Agent": "MARSIGHT-Platform/0.1 (public scientific research)"},
                )
            return self._client

    def close(self) -> None:
        with self._lock:
            if self._client is not None and not self._client.is_closed:
                self._client.close()
            self._client = None

    def _fetch_json_bounded(self, category: str, *, max_bytes: int) -> dict[str, Any]:
        if category not in _ALLOWED_WEATHER_CATEGORIES:
            raise ValueError(f"Unallowlisted weather category: {category!r}")
        params = {"feed": "weather", "category": category, "feedtype": "json"}
        client = self._get_client()
        last_exc: Exception | None = None
        for attempt in range(2):
            try:
                with client.stream("GET", NASA_WEATHER_BASE_URL, params=params) as resp:
                    if resp.status_code >= 500:
                        last_exc = EnvironmentSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                        if attempt == 0:
                            time.sleep(0.25)
                            continue
                        raise last_exc
                    if resp.status_code != 200:
                        raise EnvironmentSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                    chunks: list[bytes] = []
                    total = 0
                    for chunk in resp.iter_bytes():
                        total += len(chunk)
                        if total > max_bytes:
                            raise EnvironmentSourceUnavailable(
                                f"Upstream payload exceeded {max_bytes // 1024} KiB safety limit"
                            )
                        chunks.append(chunk)
                try:
                    data = json.loads(b"".join(chunks).decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise EnvironmentSourceUnavailable("Upstream returned malformed JSON") from exc
                if not isinstance(data, dict):
                    raise EnvironmentSourceUnavailable("Upstream JSON root must be an object")
                return data
            except httpx.TimeoutException as exc:
                last_exc = EnvironmentSourceUnavailable("Upstream request timed out")
                if attempt == 0:
                    time.sleep(0.25)
                    continue
                raise last_exc from exc
            except httpx.HTTPError as exc:
                raise EnvironmentSourceUnavailable("Upstream network request failed") from exc
        raise last_exc or EnvironmentSourceUnavailable("Upstream fetch failed")

    def _load_normalized_feed(
        self,
        mission_id: str,
        cfg: dict[str, Any],
    ) -> tuple[dict[str, Any], str, float, bool, str | None]:
        """Return (compact_dict, retrieval_mode, cache_age_sec, is_stale_fallback, error_msg)."""
        category: str = cfg["category"]
        cache_key = ("weather", category)
        now_mono = time.monotonic()

        fresh = self._cache.get_fresh(cache_key, now_monotonic=now_mono)
        if fresh is not None:
            val, age, _, _ = fresh
            return val, "fresh_cache", round(age, 2), False, None

        try:
            raw = self._fetch_json_bounded(category, max_bytes=cfg["max_bytes"])
        except EnvironmentSourceUnavailable as exc:
            logger.warning("Mars weather source %s unavailable: %s", category, exc)
            stale = self._cache.get_stale(cache_key, now_monotonic=now_mono)
            if stale is not None:
                val, age, _, _ = stale
                return (
                    val,
                    "stale_fallback",
                    round(age, 2),
                    True,
                    f"Upstream retrieval failed ({exc}); serving stale local cache from {int(age)} s ago.",
                )
            raise

        is_rems = category == "msl"
        raw_list = raw.get("soles") if is_rems else raw.get("sols")
        if not isinstance(raw_list, list):
            raise EnvironmentSourceUnavailable("Upstream JSON missing expected 'soles'/'sols' list")

        parsed: list[RoverWeatherSolRecord] = []
        for entry in raw_list:
            rec = _normalize_weather_sol(entry, is_rems=is_rems)
            if rec is not None:
                parsed.append(rec)

        # Deduplicate by sol (or terrestrial_date when sol is absent) and sort newest-first.
        seen: set[str] = set()
        deduped: list[RoverWeatherSolRecord] = []
        for rec in sorted(parsed, key=lambda r: (r.sol if r.sol is not None else -1, r.terrestrial_date or ""), reverse=True):
            key = f"sol:{rec.sol}" if rec.sol is not None else f"date:{rec.terrestrial_date}"
            if key in seen:
                continue
            seen.add(key)
            deduped.append(rec)

        earliest_date = deduped[-1].terrestrial_date if deduped else None
        # Store only the most recent MAX_CACHED_SOLS compactly in memory.
        retained = deduped[:MAX_CACHED_SOLS]

        disclaimer_raw: str | None = None
        if is_rems and isinstance(raw.get("descriptions"), dict):
            raw_d = raw["descriptions"].get("disclaimer_en")
            if isinstance(raw_d, str):
                cleaned_d = " ".join(raw_d.split())
                disclaimer_raw = cleaned_d[:1400] if cleaned_d else None

        retrieved_dt = datetime.now(timezone.utc)
        compact = {
            "total_sols_in_feed": len(deduped),
            "earliest_date_in_feed": earliest_date,
            "retrieved_at_utc": retrieved_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "upstream_disclaimer": disclaimer_raw,
            "sols": [s.model_dump() for s in retained],
        }
        self._cache.set(
            cache_key,
            compact,
            ttl_sec=ENV_CACHE_TTL_SEC,
            max_stale_sec=ENV_MAX_STALE_SEC,
            retrieved_at=retrieved_dt,
            now_monotonic=now_mono,
        )
        return compact, "direct_fetch", 0.0, False, None

    def get_rover_weather(
        self,
        mission_id: str,
        *,
        limit: int = 30,
        offset: int = 0,
        sol_min: int | None = None,
        sol_max: int | None = None,
    ) -> EnvironmentRoverWeatherResponse:
        cfg = _MISSION_WEATHER_CONFIG[mission_id]
        try:
            compact, mode, cache_age, is_stale_fb, err_msg = self._load_normalized_feed(mission_id, cfg)
        except EnvironmentSourceUnavailable as exc:
            return EnvironmentRoverWeatherResponse(
                mission_id=mission_id,
                mission_name=cfg["mission_name"],
                instrument=cfg["instrument"],
                location_label=cfg["location_label"],
                source_id=cfg["source_id"],
                source_url=cfg["source_url"],
                source_organization=cfg["source_organization"],
                measurement_classification="historical_summary",
                freshness="unknown",
                access_status="temporarily_unavailable",
                retrieval_mode="direct_fetch",
                retrieval_succeeded=False,
                cache_status="unavailable",
                retrieved_at_utc=None,
                cache_age_seconds=None,
                is_stale_fallback=False,
                error_message=str(exc),
                upstream_disclaimer=None,
                units=cfg["units"],
                summary=None,
                sols=[],
                limitations=list(cfg["limitations"]),
                disclaimer=ENVIRONMENT_DISCLAIMER,
            )

        all_retained = [RoverWeatherSolRecord(**item) for item in compact["sols"]]
        latest_record = all_retained[0] if all_retained else None

        filtered = all_retained
        if sol_min is not None:
            filtered = [s for s in filtered if s.sol is not None and s.sol >= sol_min]
        if sol_max is not None:
            filtered = [s for s in filtered if s.sol is not None and s.sol <= sol_max]

        sliced = filtered[offset : offset + limit]
        now_utc = datetime.now(timezone.utc)
        summary = _compute_summary(
            compact["total_sols_in_feed"],
            sliced,
            latest_sol_record=latest_record,
            earliest_date=compact.get("earliest_date_in_feed"),
            now_utc=now_utc,
        )
        freshness = "stale_upstream_feed" if summary.is_upstream_stale else "delayed_public_feed"
        access_status = "temporarily_unavailable" if is_stale_fb else "verified_api"
        cache_status = (
            "stale_cache_fallback"
            if is_stale_fb
            else "fresh_local_cache"
            if mode == "fresh_cache"
            else "bypassed_direct_fetch"
        )
        return EnvironmentRoverWeatherResponse(
            mission_id=mission_id,
            mission_name=cfg["mission_name"],
            instrument=cfg["instrument"],
            location_label=cfg["location_label"],
            source_id=cfg["source_id"],
            source_url=cfg["source_url"],
            source_organization=cfg["source_organization"],
            measurement_classification="historical_summary",
            freshness=freshness,
            access_status=access_status,
            retrieval_mode=mode,  # type: ignore[arg-type]
            retrieval_succeeded=not is_stale_fb,
            cache_status=cache_status,  # type: ignore[arg-type]
            retrieved_at_utc=compact["retrieved_at_utc"],
            cache_age_seconds=cache_age,
            is_stale_fallback=is_stale_fb,
            error_message=err_msg,
            upstream_disclaimer=compact.get("upstream_disclaimer"),
            units=cfg["units"],
            summary=summary,
            sols=sliced,
            limitations=list(cfg["limitations"]),
            disclaimer=ENVIRONMENT_DISCLAIMER,
        )


_DEFAULT_WEATHER_ADAPTER = NasaMarsWeatherAdapter()


def get_weather_adapter() -> NasaMarsWeatherAdapter:
    return _DEFAULT_WEATHER_ADAPTER


def close_environment_client() -> None:
    _DEFAULT_WEATHER_ADAPTER.close()


@router.get("/overview", response_model=EnvironmentOverviewResponse, summary="Derived overview of Mars Environment Intelligence")
def get_environment_overview() -> EnvironmentOverviewResponse:
    by_domain: dict[str, int] = {}
    by_class: dict[str, int] = {}
    for obs in ENVIRONMENT_OBSERVATIONS:
        by_domain[obs.domain] = by_domain.get(obs.domain, 0) + 1
        by_class[obs.measurement_classification] = by_class.get(obs.measurement_classification, 0) + 1
    counts = EnvironmentOverviewCounts(
        total_sources=len(ENVIRONMENT_SOURCES),
        verified_api_sources=sum(1 for s in ENVIRONMENT_SOURCES if s.access_status == "verified_api"),
        external_archive_sources=sum(1 for s in ENVIRONMENT_SOURCES if s.access_status == "official_download_resource"),
        deferred_sources=sum(1 for s in ENVIRONMENT_SOURCES if s.access_status in {"deferred", "empty_upstream_feed"}),
        total_catalogue_observations=len(ENVIRONMENT_OBSERVATIONS),
        observations_by_domain=dict(sorted(by_domain.items())),
        observations_by_classification=dict(sorted(by_class.items())),
        total_synthesis_items=len(ENVIRONMENT_SYNTHESIS),
    )
    return EnvironmentOverviewResponse(
        catalogue_verified_date=ENVIRONMENT_VERIFIED_DATE,
        counts=counts,
        existing_internal_endpoints=dict(EXISTING_INTERNAL_ENDPOINTS),
        disclaimer=ENVIRONMENT_DISCLAIMER,
    )


@router.get("/sources", response_model=EnvironmentSourcesResponse, summary="List verified, archival, and deferred Mars environment sources")
def list_environment_sources() -> EnvironmentSourcesResponse:
    return EnvironmentSourcesResponse(
        sources=list(ENVIRONMENT_SOURCES),
        catalogue_verified_date=ENVIRONMENT_VERIFIED_DATE,
        disclaimer=ENVIRONMENT_DISCLAIMER,
    )


@router.get("/observations", response_model=EnvironmentObservationsResponse, summary="Filter catalogue environmental observations and reference baselines")
def list_environment_observations(
    domain: EnvironmentDomain | None = Query(default=None),
    classification: MeasurementClassification | None = Query(default=None),
    mission_id: str | None = Query(default=None, max_length=60),
    source_id: str | None = Query(default=None, max_length=60),
    q: str | None = Query(default=None, max_length=100),
    page: int = Query(default=0, ge=0, le=100),
    page_size: int = Query(default=24, ge=1, le=48),
) -> EnvironmentObservationsResponse:
    items = list(ENVIRONMENT_OBSERVATIONS)
    if domain is not None:
        items = [o for o in items if o.domain == domain]
    if classification is not None:
        items = [o for o in items if o.measurement_classification == classification]
    if mission_id and mission_id.strip():
        items = [o for o in items if o.mission_id == mission_id.strip()]
    if source_id and source_id.strip():
        items = [o for o in items if o.source_id == source_id.strip()]
    if q and q.strip():
        needle = q.strip().lower()
        items = [
            o for o in items
            if needle in o.variable.lower()
            or needle in o.value_display.lower()
            or needle in o.spatial_location.lower()
            or (o.instrument and needle in o.instrument.lower())
        ]
    total = len(items)
    start = page * page_size
    end = start + page_size
    return EnvironmentObservationsResponse(
        observations=items[start:end],
        total_matching=total,
        page=page,
        page_size=page_size,
        has_more=end < total,
        disclaimer=ENVIRONMENT_DISCLAIMER,
    )


@router.get("/observations/{observation_id}", response_model=EnvironmentObservationDetailResponse, summary="Get provenance detail for one environmental observation")
def get_environment_observation_detail(observation_id: str) -> EnvironmentObservationDetailResponse:
    obs = ENVIRONMENT_OBSERVATION_BY_ID.get(observation_id)
    if obs is None:
        raise HTTPException(status_code=404, detail=f"Unknown observation_id: {observation_id!r}")
    src = ENVIRONMENT_SOURCE_BY_ID[obs.source_id]
    return EnvironmentObservationDetailResponse(
        observation=obs,
        source=src,
        disclaimer=ENVIRONMENT_DISCLAIMER,
    )


@router.get("/rover-weather/{mission_id}", response_model=EnvironmentRoverWeatherResponse, summary="Retrieve bounded REMS or MEDA public weather summary sols")
def get_rover_weather(
    mission_id: str,
    limit: int = Query(default=30, ge=1, le=180),
    offset: int = Query(default=0, ge=0, le=MAX_CACHED_SOLS),
    sol_min: int | None = Query(default=None, ge=0, le=20_000),
    sol_max: int | None = Query(default=None, ge=0, le=20_000),
    adapter: NasaMarsWeatherAdapter = Depends(get_weather_adapter),
) -> EnvironmentRoverWeatherResponse:
    if mission_id not in _MISSION_WEATHER_CONFIG:
        raise HTTPException(
            status_code=404,
            detail=f"Unsupported rover weather mission_id: {mission_id!r}. Supported: msl-curiosity, mars2020-perseverance.",
        )
    if sol_min is not None and sol_max is not None and sol_min > sol_max:
        raise HTTPException(status_code=422, detail="sol_min must be less than or equal to sol_max.")
    return adapter.get_rover_weather(
        mission_id,
        limit=limit,
        offset=offset,
        sol_min=sol_min,
        sol_max=sol_max,
    )


@router.get("/synthesis", response_model=EnvironmentSynthesisResponse, summary="Evidence-linked Mars environmental synthesis")
def get_environment_synthesis(
    domain: EnvironmentDomain | None = Query(default=None),
) -> EnvironmentSynthesisResponse:
    items = list(ENVIRONMENT_SYNTHESIS)
    if domain is not None:
        items = [s for s in items if s.domain == domain]
    return EnvironmentSynthesisResponse(
        items=items,
        total_count=len(items),
        disclaimer=ENVIRONMENT_DISCLAIMER,
    )
