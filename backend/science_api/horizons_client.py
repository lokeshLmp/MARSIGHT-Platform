"""JPL Horizons geocentric Earth-Mars geometry client and FastAPI endpoint.

Uses the fixed official NASA/JPL Horizons API endpoint for geocentric Earth (500@399)
to Mars (499) apparent range, range-rate, and 1-way down-leg light-time.

Deliberately kept separate from NASA GISS Mars24 local solar-time calculations.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
import math
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
import httpx
from pydantic import BaseModel, ConfigDict

from .data_metadata import (
    BoundedByteTtlCache,
    HORIZONS_ATTRIBUTION,
    ScientificSourceMetadata,
    build_horizons_metadata,
)
from .evidence import ScientificEvidenceRecord

logger = logging.getLogger("marsight.horizons")

HORIZONS_API_URL = "https://ssd.jpl.nasa.gov/api/horizons.api"
HORIZONS_DOC_URL = "https://ssd-api.jpl.nasa.gov/doc/horizons.html"
OBSERVER_CENTER = "500@399"
TARGET_BODY = "499"

AU_KM = 149_597_870.700
C_KM_S = 299_792.458
LIGHT_TIME_CROSS_CHECK_TOL_MIN = 0.05

# Conservative round-hour whole-minute application policy strictly inside the
# live-observed JPL Horizons mar099 kernel span (A.D. 1600-JAN-01 23:58:09.5423 UT
# to A.D. 2599-DEC-31 23:58:50.8164 UT), accounting for STOP_TIME = START_TIME + 1h.
# Upper headroom (~58 min 51 s) is an application policy choice, not a technical minimum.
SAFE_EPOCH_MIN = datetime(1600, 1, 2, 0, 0, tzinfo=timezone.utc)
SAFE_EPOCH_MAX = datetime(2599, 12, 31, 22, 0, tzinfo=timezone.utc)

HORIZONS_CONNECT_TIMEOUT_SEC = 5.0
HORIZONS_READ_TIMEOUT_SEC = 10.0
HORIZONS_MAX_RESPONSE_BYTES = 262_144  # 256 KB cap

DEFAULT_EPOCH_TTL_SEC = 300.0
EXPLICIT_EPOCH_TTL_SEC = 3600.0
MAX_STALE_FALLBACK_SEC = 86_400.0
HORIZONS_CACHE_MAX_ENTRIES = 128
HORIZONS_CACHE_MAX_BYTES = 1_048_576  # 1 MB cap

_MONTH_ABBR = (
    "",
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
)

router = APIRouter(prefix="/api/v1/environment", tags=["ephemeris & environment"])


class HorizonsUnavailable(Exception):
    """Raised when JPL Horizons cannot be reached or returns invalid data."""

    def __init__(self, message: str, *, is_timeout: bool = False) -> None:
        super().__init__(message)
        self.is_timeout = is_timeout


class EarthMarsGeometryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    epoch_utc: str
    epoch_mode: Literal["default_server_utc", "explicit_utc"]
    observer_center: Literal["500@399"] = "500@399"
    target_body: Literal["499"] = "499"
    geometry_frame: Literal["geocentric"] = "geocentric"
    reference_description: str = (
        "Geocentric Earth center (DE441) to Mars center (mar099), "
        "apparent range (light-time aberrated); NOT topocentric."
    )
    distance_au: float
    distance_km: float
    range_rate_km_s: float
    one_way_light_time_min: float
    one_way_light_time_s: float
    round_trip_light_time_min_symmetric_approx: float
    round_trip_note: str = (
        "Symmetric approximation (2 × 1-way down-leg light-time); "
        "does not account for target motion during the return leg."
    )
    time_scale_note: str
    eop_coverage: str | None = None
    constants_used: dict[str, float]
    source_metadata: ScientificSourceMetadata
    provenance: ScientificEvidenceRecord


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_epoch_iso(dt_utc: datetime) -> str:
    return dt_utc.strftime("%Y-%m-%dT%H:%M:00Z")


def _format_horizons_time(dt_utc: datetime) -> str:
    return dt_utc.strftime("%Y-%m-%d %H:%M")


def _expected_csv_date_tag(dt_utc: datetime) -> str:
    return f"{dt_utc.year:04d}-{_MONTH_ABBR[dt_utc.month]}-{dt_utc.day:02d} {dt_utc.hour:02d}:{dt_utc.minute:02d}"


def normalize_horizons_epoch(
    raw: str | None,
    *,
    now_utc: datetime | None = None,
) -> tuple[datetime, Literal["default_server_utc", "explicit_utc"]]:
    """Validate and floor requested timestamp to whole-minute UTC inside policy window."""
    if raw is None or not raw.strip():
        base = now_utc if now_utc is not None else _utc_now()
        if base.tzinfo is None:
            base = base.replace(tzinfo=timezone.utc)
        else:
            base = base.astimezone(timezone.utc)
        floored = base.replace(second=0, microsecond=0)
        epoch_mode: Literal["default_server_utc", "explicit_utc"] = "default_server_utc"
    else:
        text = raw.strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError as exc:
            raise ValueError("timestamp_utc must be a valid ISO-8601 datetime with timezone.") from exc
        if parsed.tzinfo is None:
            raise ValueError("timestamp_utc must include an explicit timezone offset or trailing 'Z'.")
        utc_dt = parsed.astimezone(timezone.utc)
        floored = utc_dt.replace(second=0, microsecond=0)
        epoch_mode = "explicit_utc"

    if floored < SAFE_EPOCH_MIN or floored > SAFE_EPOCH_MAX:
        raise ValueError(
            "timestamp_utc is outside MARSIGHT's conservative whole-minute policy window "
            f"[{_format_epoch_iso(SAFE_EPOCH_MIN)}, {_format_epoch_iso(SAFE_EPOCH_MAX)}]."
        )
    return floored, epoch_mode


def _time_scale_note_for(dt_utc: datetime) -> str:
    if dt_utc.year < 1962:
        return (
            "Horizons labels epochs prior to 1962 in UT1 (mean solar time), not civil UTC. "
            "Policy window [1600-01-02T00:00:00Z, 2599-12-31T22:00:00Z] is strictly inside the mar099 span."
        )
    return (
        "Horizons labels post-1962 epochs in civil UTC (within 0.9 s of UT1 via integer leap seconds since 1972). "
        "For future UTC dates past the next Jan/Jul 1, Horizons holds the last known leap second constant; "
        "MARSIGHT does not invent future leap-second schedules."
    )


def _extract_eop_coverage(result_text: str) -> str | None:
    for line in result_text.splitlines():
        if line.strip().startswith("EOP coverage"):
            parts = line.split(":", 1)
            if len(parts) == 2 and parts[1].strip():
                return parts[1].strip()
    return None


def parse_horizons_response(payload: Any, expected_epoch_utc: datetime) -> dict[str, Any]:
    """Strictly parse and physically validate a JPL Horizons JSON response payload."""
    if not isinstance(payload, dict):
        raise HorizonsUnavailable("Horizons response was not a JSON object.")

    err_val = payload.get("error")
    if isinstance(err_val, str) and err_val.strip():
        raise HorizonsUnavailable("Horizons API reported an error.")

    result_text = payload.get("result")
    if not isinstance(result_text, str) or not result_text.strip():
        raise HorizonsUnavailable("Horizons response omitted ephemeris result text.")

    soe_idx = result_text.find("$$SOE")
    eoe_idx = result_text.find("$$EOE")
    if soe_idx == -1 or eoe_idx == -1 or eoe_idx <= soe_idx:
        raise HorizonsUnavailable("Horizons response lacked valid $$SOE/$$EOE markers.")

    preamble_lines = [line.strip() for line in result_text[:soe_idx].splitlines() if line.strip()]
    header_line = next(
        (line for line in reversed(preamble_lines) if "delta" in line and "deldot" in line and "1-way_down_LT" in line),
        None,
    )
    if header_line is None:
        raise HorizonsUnavailable("Horizons CSV header missing expected columns (delta, deldot, 1-way_down_LT).")

    header_cols = [col.strip() for col in header_line.split(",")]
    try:
        idx_delta = header_cols.index("delta")
        idx_deldot = header_cols.index("deldot")
        idx_lt = header_cols.index("1-way_down_LT")
    except ValueError as exc:
        raise HorizonsUnavailable("Horizons CSV header columns did not match expected names.") from exc

    body = result_text[soe_idx + len("$$SOE") : eoe_idx]
    data_lines = [line.strip() for line in body.splitlines() if line.strip()]
    if not data_lines:
        raise HorizonsUnavailable("Horizons ephemeris block contained no data rows.")

    first_row = [cell.strip() for cell in data_lines[0].split(",")]
    if len(first_row) <= max(idx_delta, idx_deldot, idx_lt):
        raise HorizonsUnavailable("Horizons data row had fewer columns than expected.")

    expected_tag = _expected_csv_date_tag(expected_epoch_utc)
    actual_tag = first_row[0]
    if not actual_tag.startswith(expected_tag):
        raise HorizonsUnavailable("Horizons returned row epoch did not match queried UTC minute.")

    def _parse_finite(raw_val: str, field_name: str) -> float:
        if not raw_val or raw_val.lower() in ("n.a.", "na", "nan", "inf", "-inf"):
            raise HorizonsUnavailable(f"Horizons value for {field_name} was non-finite or unavailable.")
        try:
            num = float(raw_val)
        except ValueError as exc:
            raise HorizonsUnavailable(f"Horizons value for {field_name} was not numeric.") from exc
        if not math.isfinite(num):
            raise HorizonsUnavailable(f"Horizons value for {field_name} was not finite.")
        return num

    distance_au = _parse_finite(first_row[idx_delta], "delta")
    range_rate_km_s = _parse_finite(first_row[idx_deldot], "deldot")
    one_way_lt_min = _parse_finite(first_row[idx_lt], "1-way_down_LT")

    if not (0.30 <= distance_au <= 2.80):
        raise HorizonsUnavailable("Horizons Earth-Mars distance fell outside physical plausibility bounds.")
    if not (2.0 <= one_way_lt_min <= 25.0):
        raise HorizonsUnavailable("Horizons one-way light-time fell outside physical plausibility bounds.")
    if abs(range_rate_km_s) > 50.0:
        raise HorizonsUnavailable("Horizons Earth-Mars range-rate fell outside physical plausibility bounds.")

    distance_km = distance_au * AU_KM
    expected_lt_min = distance_km / C_KM_S / 60.0
    if abs(expected_lt_min - one_way_lt_min) > LIGHT_TIME_CROSS_CHECK_TOL_MIN:
        raise HorizonsUnavailable("Horizons light-time failed AU/c physical cross-check.")

    return {
        "distance_au": distance_au,
        "distance_km": distance_km,
        "range_rate_km_s": range_rate_km_s,
        "one_way_light_time_min": one_way_lt_min,
        "one_way_light_time_s": one_way_lt_min * 60.0,
        "round_trip_light_time_min_symmetric_approx": 2.0 * one_way_lt_min,
        "eop_coverage": _extract_eop_coverage(result_text),
    }


def _read_bounded_json(client: httpx.Client, url: str, params: dict[str, str]) -> Any:
    """Stream-read up to HORIZONS_MAX_RESPONSE_BYTES with redirects disabled."""
    try:
        with client.stream("GET", url, params=params) as response:
            if 300 <= response.status_code < 400:
                raise HorizonsUnavailable("Horizons upstream returned a disallowed redirect.")
            if response.status_code >= 400:
                raise HorizonsUnavailable(f"Horizons upstream returned HTTP {response.status_code}.")
            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_bytes():
                total += len(chunk)
                if total > HORIZONS_MAX_RESPONSE_BYTES:
                    raise HorizonsUnavailable("Horizons response exceeded the 256 KB safety limit.")
                chunks.append(chunk)
            raw_bytes = b"".join(chunks)
    except httpx.TimeoutException as exc:
        raise HorizonsUnavailable("JPL Horizons request timed out.", is_timeout=True) from exc
    except httpx.HTTPError as exc:
        raise HorizonsUnavailable(f"JPL Horizons request failed ({type(exc).__name__}).") from exc

    try:
        return json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise HorizonsUnavailable("JPL Horizons returned invalid JSON.") from exc


class HorizonsClient:
    """Bounded, redirect-safe synchronous client for JPL Horizons Earth-Mars geometry."""

    def __init__(
        self,
        client: httpx.Client | None = None,
        cache: BoundedByteTtlCache | None = None,
    ) -> None:
        self._client = client or httpx.Client(
            timeout=httpx.Timeout(HORIZONS_READ_TIMEOUT_SEC, connect=HORIZONS_CONNECT_TIMEOUT_SEC),
            headers={"User-Agent": "MARSIGHT-backend/0.1 (research prototype)", "Accept": "application/json"},
            follow_redirects=False,
        )
        self._cache = cache or BoundedByteTtlCache(
            max_entries=HORIZONS_CACHE_MAX_ENTRIES,
            max_bytes=HORIZONS_CACHE_MAX_BYTES,
        )

    def close(self) -> None:
        self._client.close()

    def cache_stats(self) -> dict[str, int]:
        return self._cache.stats()

    def _build_response(
        self,
        parsed: dict[str, Any],
        epoch_dt: datetime,
        epoch_mode: Literal["default_server_utc", "explicit_utc"],
        retrieved_at: datetime,
        *,
        retrieval_state: Literal["live_fetch", "fresh_cache", "stale_fallback"],
        cache_age_seconds: float | None,
        ttl_seconds: float,
    ) -> EarthMarsGeometryResponse:
        epoch_iso = _format_epoch_iso(epoch_dt)
        time_scale_note = _time_scale_note_for(epoch_dt)
        is_stale = retrieval_state == "stale_fallback"
        source_metadata = build_horizons_metadata(
            epoch_iso,
            retrieved_at,
            retrieval_state=retrieval_state,
            availability="available",
            availability_note=(
                "Serving previously validated cached Horizons result because live upstream failed."
                if is_stale
                else None
            ),
            cache_age_seconds=round(cache_age_seconds, 3) if cache_age_seconds is not None else None,
            ttl_seconds=ttl_seconds,
            max_stale_seconds=MAX_STALE_FALLBACK_SEC,
            is_stale_fallback=is_stale,
        )
        provenance = ScientificEvidenceRecord(
            category="derived_deterministic_calculation",
            source=HORIZONS_DOC_URL,
            product_or_collection_id="JPL-Horizons-DE441-mar099-500@399-499",
            spatial_coverage="Geocentric Earth center (500@399) to Mars center (499); NOT topocentric",
            resolution="Whole-minute UTC epoch; ephemeris source DE441 / mar099",
            date_value=epoch_iso,
            date_verified=True,
            crs="Geocentric observer frame (CENTER=500@399); Mars target body 499",
            vertical_reference="Not applicable (center-to-center planetary geometry)",
            processing_method=(
                "Queried official NASA/JPL Horizons observer ephemeris (QUANTITIES=20,21, CSV_FORMAT=YES), "
                "validated header/epoch/plausibility and AU/c light-time cross-check (0.05 min tolerance)."
            ),
            limitations=[
                "Geocentric Earth center to Mars center, NOT a topocentric ground-station observation.",
                "Round-trip light-time is a symmetric approximation (2 × 1-way down-leg light-time).",
                time_scale_note,
                "API JSON response does not declare an SPDX license identifier (license verification: not_stated).",
            ],
            missing_data_state="none",
        )
        return EarthMarsGeometryResponse(
            epoch_utc=epoch_iso,
            epoch_mode=epoch_mode,
            distance_au=parsed["distance_au"],
            distance_km=round(parsed["distance_km"], 3),
            range_rate_km_s=parsed["range_rate_km_s"],
            one_way_light_time_min=parsed["one_way_light_time_min"],
            one_way_light_time_s=round(parsed["one_way_light_time_s"], 4),
            round_trip_light_time_min_symmetric_approx=parsed["round_trip_light_time_min_symmetric_approx"],
            time_scale_note=time_scale_note,
            eop_coverage=parsed.get("eop_coverage"),
            constants_used={"au_km": AU_KM, "c_km_s": C_KM_S},
            source_metadata=source_metadata,
            provenance=provenance,
        )

    def fetch_earth_mars(
        self,
        epoch_dt: datetime,
        epoch_mode: Literal["default_server_utc", "explicit_utc"],
        *,
        now_utc: datetime | None = None,
        now_monotonic: float | None = None,
    ) -> EarthMarsGeometryResponse:
        epoch_iso = _format_epoch_iso(epoch_dt)
        cache_key = ("horizons_earth_mars_v1", OBSERVER_CENTER, TARGET_BODY, epoch_iso)
        ttl_sec = DEFAULT_EPOCH_TTL_SEC if epoch_mode == "default_server_utc" else EXPLICIT_EPOCH_TTL_SEC

        fresh = self._cache.get_fresh(cache_key, now_monotonic=now_monotonic)
        if fresh is not None:
            cached_val, age_sec, orig_retrieved_at, entry_ttl_sec = fresh
            logger.info("horizons epoch=%s retrieval_state=fresh_cache age_s=%.1f", epoch_iso, age_sec)
            return self._build_response(
                cached_val,
                epoch_dt,
                epoch_mode,
                orig_retrieved_at,
                retrieval_state="fresh_cache",
                cache_age_seconds=age_sec,
                ttl_seconds=entry_ttl_sec,
            )

        stop_dt = epoch_dt + timedelta(hours=1)
        params = {
            "format": "json",
            "COMMAND": f"'{TARGET_BODY}'",
            "OBJ_DATA": "'NO'",
            "MAKE_EPHEM": "'YES'",
            "EPHEM_TYPE": "'OBSERVER'",
            "CENTER": f"'{OBSERVER_CENTER}'",
            "START_TIME": f"'{_format_horizons_time(epoch_dt)}'",
            "STOP_TIME": f"'{_format_horizons_time(stop_dt)}'",
            "STEP_SIZE": "'1h'",
            "QUANTITIES": "'20,21'",
            "CSV_FORMAT": "'YES'",
        }

        started = time.perf_counter()
        try:
            payload = _read_bounded_json(self._client, HORIZONS_API_URL, params)
            parsed = parse_horizons_response(payload, epoch_dt)
        except HorizonsUnavailable as exc:
            elapsed_ms = (time.perf_counter() - started) * 1000.0
            logger.warning(
                "horizons epoch=%s upstream_error timeout=%s elapsed_ms=%.1f",
                epoch_iso,
                exc.is_timeout,
                elapsed_ms,
            )
            stale = self._cache.get_stale(cache_key, now_monotonic=now_monotonic)
            if stale is not None:
                stale_val, age_sec, orig_retrieved_at, entry_ttl_sec = stale
                logger.info("horizons epoch=%s retrieval_state=stale_fallback age_s=%.1f", epoch_iso, age_sec)
                return self._build_response(
                    stale_val,
                    epoch_dt,
                    epoch_mode,
                    orig_retrieved_at,
                    retrieval_state="stale_fallback",
                    cache_age_seconds=age_sec,
                    ttl_seconds=entry_ttl_sec,
                )
            raise

        fetched_at = now_utc if now_utc is not None else _utc_now()
        self._cache.set(
            cache_key,
            parsed,
            ttl_sec=ttl_sec,
            max_stale_sec=MAX_STALE_FALLBACK_SEC,
            retrieved_at=fetched_at,
            now_monotonic=now_monotonic,
        )
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        logger.info("horizons epoch=%s retrieval_state=live_fetch elapsed_ms=%.1f", epoch_iso, elapsed_ms)
        return self._build_response(
            parsed,
            epoch_dt,
            epoch_mode,
            fetched_at,
            retrieval_state="live_fetch",
            cache_age_seconds=None,
            ttl_seconds=ttl_sec,
        )


_horizons_singleton: dict[str, HorizonsClient] = {}


def get_horizons_client() -> HorizonsClient:
    if "client" not in _horizons_singleton:
        _horizons_singleton["client"] = HorizonsClient()
    return _horizons_singleton["client"]


def close_horizons_client() -> None:
    client = _horizons_singleton.pop("client", None)
    if client is not None:
        client.close()


@router.get(
    "/earth-mars",
    response_model=EarthMarsGeometryResponse,
    summary="Geocentric Earth-Mars apparent range, range-rate, and 1-way down-leg light-time (NASA/JPL Horizons)",
)
def get_earth_mars_geometry(
    timestamp_utc: str | None = Query(
        default=None,
        description=(
            "Optional ISO-8601 timestamp with timezone offset or trailing 'Z'. "
            "Floored to whole-minute UTC inside conservative policy window [1600-01-02T00:00:00Z, 2599-12-31T22:00:00Z]. "
            "Defaults to current UTC rounded down to the minute."
        ),
    ),
    client: HorizonsClient = Depends(get_horizons_client),
) -> EarthMarsGeometryResponse:
    try:
        epoch_dt, epoch_mode = normalize_horizons_epoch(timestamp_utc)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    try:
        return client.fetch_earth_mars(epoch_dt, epoch_mode)
    except HorizonsUnavailable as exc:
        if exc.is_timeout:
            raise HTTPException(504, "JPL Horizons upstream request timed out.") from exc
        raise HTTPException(503, f"JPL Horizons Earth-Mars geometry unavailable: {exc}") from exc
