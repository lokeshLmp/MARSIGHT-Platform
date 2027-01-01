"""Reusable NASA/JPL Mars raw-image adapter, bounded cache, and FastAPI routes for G4-B."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import re
import threading
import time
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query
import httpx

from .data_metadata import BoundedByteTtlCache
from .missions_catalogue import (
    CATALOGUE_VERIFIED_DATE,
    MISSION_BY_ID,
    MISSION_CATALOGUE,
    MISSIONS_DISCLAIMER,
)
from .missions_models import (
    MissionDataAvailability,
    MissionDetailResponse,
    MissionObservation,
    MissionObservationsResponse,
    MissionRecord,
    MissionSourceHealth,
    MissionSourcesStatusResponse,
    MissionType,
    MissionsListResponse,
    ObservationImageFiles,
    OperationalStatus,
)

logger = logging.getLogger("marsight.missions")

NASA_RAW_IMAGES_BASE_URL = "https://mars.nasa.gov/rss/api/"
_ALLOWED_RSS_CATEGORIES = frozenset({"mars2020", "msl"})
_ALLOWED_MEDIA_HOSTS = frozenset({"mars.nasa.gov", "photojournal.jpl.nasa.gov", "science.nasa.gov"})
_SAFE_INSTRUMENT_RE = re.compile(r"^[A-Za-z0-9_ -]{1,64}$")
_SAFE_CATEGORY_RE = re.compile(r"^[A-Za-z0-9_ -]{1,48}$")
_EXPLICIT_TZ_RE = re.compile(r"(Z|[+-]\d{2}:\d{2})$", re.IGNORECASE)

MISSIONS_CONNECT_TIMEOUT_SEC = 5.0
MISSIONS_READ_TIMEOUT_SEC = 10.0
MISSIONS_MAX_RESPONSE_BYTES = 2_097_152  # 2 MiB hard cap
MISSIONS_CACHE_TTL_SEC = 300.0
MISSIONS_MAX_STALE_SEC = 1800.0
MISSIONS_CACHE_MAX_ENTRIES = 96
MISSIONS_CACHE_MAX_BYTES = 4_194_304  # 4 MiB cap
MAX_PAGE = 500
MAX_PAGE_SIZE = 24
DEFAULT_PAGE_SIZE = 12

router = APIRouter(prefix="/api/v1/missions", tags=["active mars missions"])


class MissionSourceUnavailable(Exception):
    """Raised when an allowlisted upstream mission source fails or returns malformed data."""

    def __init__(self, message: str, *, is_timeout: bool = False) -> None:
        super().__init__(message)
        self.is_timeout = is_timeout


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_https_url(raw: Any) -> str | None:
    """Allow only HTTPS URLs pointing at explicitly allowlisted NASA/JPL public hosts."""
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
    if parsed.scheme.lower() != "https":
        return None
    if port not in (None, 443):
        return None
    host = (parsed.hostname or "").lower()
    if host not in _ALLOWED_MEDIA_HOSTS:
        return None
    if parsed.username or parsed.password:
        return None
    return cleaned


def _clean_optional_str(value: Any, max_len: int = 1200) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    return cleaned[:max_len]


def _classify_instrument_category(instrument_code: str | None) -> str:
    if not instrument_code:
        return "unspecified"
    up = instrument_code.upper()
    if "HAZ" in up or "NAV" in up:
        return "engineering_camera"
    if "WATSON" in up or "MAHLI" in up or "MCC" in up or "RMI" in up:
        return "microscopic_or_context_camera"
    if "MAST" in up or "MCZ" in up:
        return "science_camera"
    if "MARDI" in up:
        return "descent_camera"
    return "mission_camera"


def normalize_nasa_raw_image(mission_id: str, raw: dict[str, Any]) -> MissionObservation | None:
    """Normalize one NASA/JPL raw-image RSS record without inventing timestamps or coordinates."""
    if not isinstance(raw, dict):
        return None
    obs_id = _clean_optional_str(raw.get("imageid"), 160)
    if not obs_id:
        return None

    camera = raw.get("camera") if isinstance(raw.get("camera"), dict) else {}
    instrument_code = _clean_optional_str(camera.get("instrument"), 80)
    instrument_filter = _clean_optional_str(camera.get("filter_name"), 40)
    if instrument_filter and instrument_filter.upper() == "UNK":
        instrument_filter = None

    raw_sol = raw.get("sol")
    sol: int | None = None
    if isinstance(raw_sol, int) and not isinstance(raw_sol, bool) and 0 <= raw_sol <= 100_000:
        sol = raw_sol
    elif isinstance(raw_sol, str) and raw_sol.strip().isdigit():
        parsed_sol = int(raw_sol.strip())
        if 0 <= parsed_sol <= 100_000:
            sol = parsed_sol

    # Preserve acquisition timestamp verbatim; ONLY populate *_utc when explicit timezone exists.
    acq_raw = _clean_optional_str(raw.get("date_taken_utc"), 64)
    acq_utc = acq_raw if (acq_raw and _EXPLICIT_TZ_RE.search(acq_raw)) else None

    recv_raw = _clean_optional_str(raw.get("date_received"), 64)
    pub_utc = recv_raw if (recv_raw and _EXPLICIT_TZ_RE.search(recv_raw)) else None

    img_raw = raw.get("image_files") if isinstance(raw.get("image_files"), dict) else {}
    image_files = ObservationImageFiles(
        small=_safe_https_url(img_raw.get("small")),
        medium=_safe_https_url(img_raw.get("medium")),
        large=_safe_https_url(img_raw.get("large")),
        full_res=_safe_https_url(img_raw.get("full_res")),
    )

    site_raw = raw.get("site")
    drive_raw = raw.get("drive")
    site_id = str(site_raw).strip() if site_raw not in (None, "") else None
    drive_id = str(drive_raw).strip() if drive_raw not in (None, "") else None

    title = _clean_optional_str(raw.get("title"), 240) or f"{mission_id} raw image {obs_id}"
    caption = _clean_optional_str(raw.get("caption"), 1200)
    credit = _clean_optional_str(raw.get("credit"), 120) or "NASA/JPL-Caltech"

    return MissionObservation(
        observation_id=obs_id,
        mission_id=mission_id,
        title=title,
        caption=caption,
        instrument_code=instrument_code,
        instrument_filter=instrument_filter,
        observation_category=_classify_instrument_category(instrument_code),
        sol=sol,
        acquisition_timestamp_raw=acq_raw,
        acquisition_timestamp_utc=acq_utc,
        mars_local_solar_time_raw=_clean_optional_str(raw.get("date_taken_mars"), 64),
        publication_timestamp_utc=pub_utc,
        source_updated_at=None,
        sample_type=_clean_optional_str(raw.get("sample_type"), 48),
        site_id=site_id,
        drive_id=drive_id,
        coordinates=None,
        coordinate_convention=None,
        coordinate_note=(
            "NASA/JPL raw-image RSS feed does not supply verified Mars 2000 geographic coordinates; "
            "metadata only (not plotted on MarsGlobe)."
        ),
        source_url=_safe_https_url(raw.get("link")),
        image_files=image_files,
        credit=credit,
        freshness="delayed",
        provenance_source="NASA/JPL Public Raw Images RSS JSON API (mars.nasa.gov/rss/api/)",
        limitations=[
            "Delayed public browse product — NOT a live spacecraft camera feed.",
            "Raw EDR browse image may contain calibration artifacts.",
            "No verified geographic lat/lon provided by this feed.",
        ],
    )


def _dedupe_observations(items: list[MissionObservation]) -> list[MissionObservation]:
    seen: set[tuple[str, str]] = set()
    out: list[MissionObservation] = []
    for item in items:
        key = (item.mission_id, item.observation_id)
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
    return out


def _build_rss_params(
    category: str,
    *,
    page: int,
    page_size: int,
    sol_min: int | None = None,
    sol_max: int | None = None,
    instrument: str | None = None,
) -> dict[str, str]:
    if category not in _ALLOWED_RSS_CATEGORIES:
        raise ValueError(f"Unsupported RSS mission category: {category!r}")
    params: dict[str, str] = {
        "feed": "raw_images",
        "category": category,
        "feedtype": "json",
        "num": str(page_size),
        "page": str(page),
        "order": "sol desc",
    }
    if sol_min is not None:
        params["condition_2"] = f"{sol_min}:sol:gte"
    if sol_max is not None:
        params["condition_3"] = f"{sol_max}:sol:lte"
    if instrument:
        params["search"] = instrument
    return params


class NasaRawImagesAdapter:
    """Allowlisted, bounded, thread-safe adapter for NASA/JPL raw-image RSS JSON feeds."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client: httpx.Client | None = None
        self._cache = BoundedByteTtlCache(
            max_entries=MISSIONS_CACHE_MAX_ENTRIES,
            max_bytes=MISSIONS_CACHE_MAX_BYTES,
        )
        self._source_state: dict[str, dict[str, Any]] = {
            "nasa_jpl_mars2020_raw_images": {
                "availability": "unknown",
                "last_ok": None,
                "last_error": None,
                "retrieval_mode": "catalogue_only",
            },
            "nasa_jpl_msl_raw_images": {
                "availability": "unknown",
                "last_ok": None,
                "last_error": None,
                "retrieval_mode": "catalogue_only",
            },
        }

    def _get_client(self) -> httpx.Client:
        with self._lock:
            if self._client is None or self._client.is_closed:
                self._client = httpx.Client(
                    timeout=httpx.Timeout(
                        connect=MISSIONS_CONNECT_TIMEOUT_SEC,
                        read=MISSIONS_READ_TIMEOUT_SEC,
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

    def _record_state(
        self,
        source_id: str,
        *,
        availability: MissionDataAvailability,
        retrieval_mode: str,
        last_ok: str | None = None,
        last_error: str | None = None,
    ) -> None:
        with self._lock:
            cur = self._source_state.setdefault(source_id, {})
            cur["availability"] = availability
            cur["retrieval_mode"] = retrieval_mode
            if last_ok is not None:
                cur["last_ok"] = last_ok
            cur["last_error"] = last_error

    def _fetch_json_bounded(self, params: dict[str, str]) -> dict[str, Any]:
        client = self._get_client()
        last_exc: Exception | None = None
        for attempt in range(2):  # at most 1 controlled retry on transient timeout / 5xx
            try:
                with client.stream("GET", NASA_RAW_IMAGES_BASE_URL, params=params) as resp:
                    if resp.status_code >= 500:
                        last_exc = MissionSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                        if attempt == 0:
                            time.sleep(0.25)
                            continue
                        raise last_exc
                    if resp.status_code != 200:
                        raise MissionSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                    chunks: list[bytes] = []
                    total = 0
                    for chunk in resp.iter_bytes():
                        total += len(chunk)
                        if total > MISSIONS_MAX_RESPONSE_BYTES:
                            raise MissionSourceUnavailable("Upstream payload exceeded 2 MiB safety limit")
                        chunks.append(chunk)
                raw_bytes = b"".join(chunks)
                try:
                    data = json.loads(raw_bytes.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise MissionSourceUnavailable("Upstream returned malformed JSON") from exc
                if not isinstance(data, dict) or not isinstance(data.get("images"), list):
                    raise MissionSourceUnavailable("Upstream JSON missing 'images' list")
                return data
            except httpx.TimeoutException as exc:
                last_exc = MissionSourceUnavailable("Upstream request timed out", is_timeout=True)
                if attempt == 0:
                    time.sleep(0.25)
                    continue
                raise last_exc from exc
            except httpx.HTTPError as exc:
                raise MissionSourceUnavailable("Upstream network request failed") from exc
        raise last_exc or MissionSourceUnavailable("Upstream fetch failed")

    def fetch_observations(
        self,
        mission: MissionRecord,
        *,
        rss_category: str,
        page: int,
        page_size: int,
        sol_min: int | None = None,
        sol_max: int | None = None,
        instrument: str | None = None,
        observation_category: str | None = None,
    ) -> MissionObservationsResponse:
        source_id = mission.observation_source_id or f"nasa_jpl_{rss_category}_raw_images"
        params = _build_rss_params(
            rss_category,
            page=page,
            page_size=page_size,
            sol_min=sol_min,
            sol_max=sol_max,
            instrument=instrument,
        )
        cache_key = (
            mission.mission_id,
            rss_category,
            page,
            page_size,
            sol_min,
            sol_max,
            instrument or "",
            observation_category or "",
        )
        filters_applied: dict[str, str | int | None] = {
            "sol_min": sol_min,
            "sol_max": sol_max,
            "instrument": instrument,
            "category": observation_category,
        }
        now_mono = time.monotonic()

        fresh_hit = self._cache.get_fresh(cache_key, now_monotonic=now_mono)
        if fresh_hit is not None:
            cached_val, age_sec, _, _ = fresh_hit
            payload: dict[str, Any] = dict(cached_val)
            payload["retrieval_mode"] = "fresh_cache"
            payload["cache_age_seconds"] = round(age_sec, 2)
            payload["is_stale_fallback"] = False
            self._record_state(
                source_id,
                availability=payload["availability"],
                retrieval_mode="fresh_cache",
                last_ok=payload.get("retrieved_at_utc"),
                last_error=None,
            )
            return MissionObservationsResponse(**payload)

        try:
            raw = self._fetch_json_bounded(params)
        except MissionSourceUnavailable as exc:
            logger.warning("Mission source %s unavailable: %s", source_id, exc)
            stale_hit = self._cache.get_stale(cache_key, now_monotonic=now_mono)
            if stale_hit is not None:
                stale_val, age_sec, _, _ = stale_hit
                stale_payload: dict[str, Any] = dict(stale_val)
                stale_payload["retrieval_mode"] = "stale_fallback"
                stale_payload["cache_age_seconds"] = round(age_sec, 2)
                stale_payload["is_stale_fallback"] = True
                stale_payload["availability"] = "partially_available"
                stale_payload["availability_note"] = (
                    f"Upstream temporarily unavailable ({exc}); serving cached response "
                    f"from {int(age_sec)} s ago. Cached data is NOT live."
                )
                stale_payload["error_message"] = str(exc)
                self._record_state(
                    source_id,
                    availability="partially_available",
                    retrieval_mode="stale_fallback",
                    last_ok=stale_payload.get("retrieved_at_utc"),
                    last_error=str(exc),
                )
                return MissionObservationsResponse(**stale_payload)

            self._record_state(
                source_id,
                availability="temporarily_unavailable",
                retrieval_mode="live_fetch",
                last_error=str(exc),
            )
            return MissionObservationsResponse(
                mission_id=mission.mission_id,
                mission_name=mission.name,
                availability="temporarily_unavailable",
                availability_note=(
                    "Upstream observation source failed or timed out. This does NOT indicate "
                    "that the mission is inactive or that no observations exist."
                ),
                freshness="unknown",
                retrieval_mode="live_fetch",
                retrieved_at_utc=None,
                cache_age_seconds=None,
                cache_ttl_seconds=int(MISSIONS_CACHE_TTL_SEC),
                is_stale_fallback=False,
                error_message=str(exc),
                page=page,
                page_size=page_size,
                total_matching_results=None,
                total_mission_images=None,
                has_more=False,
                filters_applied=filters_applied,
                unsupported_filters_note=(
                    "Server-side UTC date-range filtering is not supported by NASA's raw-image RSS API; "
                    "use sol_min/sol_max and instrument filters."
                ),
                observations=[],
                provenance_source="NASA/JPL Public Raw Images RSS JSON API (mars.nasa.gov/rss/api/)",
                limitations=list(mission.limitations),
                disclaimer=MISSIONS_DISCLAIMER,
            )

        normalized = [
            obs
            for item in raw.get("images", [])
            if (obs := normalize_nasa_raw_image(mission.mission_id, item)) is not None
        ]
        normalized = _dedupe_observations(normalized)
        if observation_category:
            cat_lower = observation_category.lower()
            normalized = [obs for obs in normalized if obs.observation_category.lower() == cat_lower]

        raw_total_results = raw.get("total_results")
        raw_total_images = raw.get("total_images")
        total_results = (
            raw_total_results
            if isinstance(raw_total_results, int) and not isinstance(raw_total_results, bool) and raw_total_results >= 0
            else None
        )
        total_images = (
            raw_total_images
            if isinstance(raw_total_images, int) and not isinstance(raw_total_images, bool) and raw_total_images >= 0
            else None
        )
        retrieved_dt = datetime.now(timezone.utc)
        retrieved_at = retrieved_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        availability: MissionDataAvailability = "available" if len(normalized) > 0 else "no_data_returned"
        availability_note = (
            f"Returned {len(normalized)} delayed public raw browse observation(s) from NASA/JPL."
            if normalized
            else "Upstream query succeeded and returned zero matching observations for the applied filters."
        )
        has_more = total_results is not None and (page + 1) * page_size < total_results

        resp_dict: dict[str, Any] = {
            "mission_id": mission.mission_id,
            "mission_name": mission.name,
            "availability": availability,
            "availability_note": availability_note,
            "freshness": "delayed",
            "retrieval_mode": "live_fetch",
            "retrieved_at_utc": retrieved_at,
            "cache_age_seconds": 0.0,
            "cache_ttl_seconds": int(MISSIONS_CACHE_TTL_SEC),
            "is_stale_fallback": False,
            "error_message": None,
            "page": page,
            "page_size": page_size,
            "total_matching_results": total_results,
            "total_mission_images": total_images,
            "has_more": has_more,
            "filters_applied": filters_applied,
            "unsupported_filters_note": (
                "Server-side UTC date-range filtering is not supported by NASA's raw-image RSS API; "
                "use sol_min/sol_max and instrument filters."
                + (" Category filtering is applied to the returned upstream page only." if observation_category else "")
            ),
            "observations": [o.model_dump() for o in normalized],
            "provenance_source": "NASA/JPL Public Raw Images RSS JSON API (mars.nasa.gov/rss/api/)",
            "limitations": list(mission.limitations),
            "disclaimer": MISSIONS_DISCLAIMER,
        }
        self._cache.set(
            cache_key,
            resp_dict,
            ttl_sec=MISSIONS_CACHE_TTL_SEC,
            max_stale_sec=MISSIONS_MAX_STALE_SEC,
            retrieved_at=retrieved_dt,
            now_monotonic=now_mono,
        )
        self._record_state(
            source_id,
            availability=availability,
            retrieval_mode="live_fetch",
            last_ok=retrieved_at,
            last_error=None,
        )
        return MissionObservationsResponse(**resp_dict)

    def get_source_health(self, source_id: str) -> MissionSourceHealth | None:
        with self._lock:
            st = dict(self._source_state.get(source_id) or {})
        if source_id == "nasa_jpl_mars2020_raw_images":
            return MissionSourceHealth(
                source_id=source_id,
                label="NASA/JPL Perseverance Raw Images RSS JSON",
                mission_ids=["mars2020-perseverance"],
                adapter_supported=True,
                availability=st.get("availability", "unknown"),
                freshness="delayed",
                retrieval_mode=st.get("retrieval_mode", "catalogue_only"),
                last_successful_retrieval_utc=st.get("last_ok"),
                last_error_summary=st.get("last_error"),
                cache_ttl_seconds=int(MISSIONS_CACHE_TTL_SEC),
                max_stale_seconds=int(MISSIONS_MAX_STALE_SEC),
                endpoint_description="Fixed allowlisted GET https://mars.nasa.gov/rss/api/?feed=raw_images&category=mars2020",
                limitations=[
                    "Delayed public browse feed (NOT live telemetry).",
                    "Does not provide verified Mars 2000 lat/lon coordinates.",
                ],
            )
        if source_id == "nasa_jpl_msl_raw_images":
            return MissionSourceHealth(
                source_id=source_id,
                label="NASA/JPL Curiosity Raw Images RSS JSON",
                mission_ids=["msl-curiosity"],
                adapter_supported=True,
                availability=st.get("availability", "unknown"),
                freshness="delayed",
                retrieval_mode=st.get("retrieval_mode", "catalogue_only"),
                last_successful_retrieval_utc=st.get("last_ok"),
                last_error_summary=st.get("last_error"),
                cache_ttl_seconds=int(MISSIONS_CACHE_TTL_SEC),
                max_stale_seconds=int(MISSIONS_MAX_STALE_SEC),
                endpoint_description="Fixed allowlisted GET https://mars.nasa.gov/rss/api/?feed=raw_images&category=msl",
                limitations=[
                    "Delayed public browse feed (NOT live telemetry).",
                    "Does not provide verified Mars 2000 lat/lon coordinates.",
                ],
            )
        if source_id == "usgs_stac_mro_catalogue":
            return MissionSourceHealth(
                source_id=source_id,
                label="USGS Astrogeology STAC (MRO HiRISE/CTX DTMs)",
                mission_ids=["mro"],
                adapter_supported=False,
                availability="unsupported",
                freshness="archive",
                retrieval_mode="catalogue_only",
                endpoint_description="Accessed via MARSIGHT Resource Catalogue (/datasets) — controlled archival products.",
                limitations=["No live downlink observation feed integrated in G4-B."],
            )
        if source_id == "usgs_stac_themis_archive":
            return MissionSourceHealth(
                source_id=source_id,
                label="USGS Astrogeology STAC (THEMIS Controlled Mosaics)",
                mission_ids=["mars-odyssey"],
                adapter_supported=False,
                availability="unsupported",
                freshness="historical",
                retrieval_mode="catalogue_only",
                endpoint_description="Opt-in archive collection mo_themis_controlled_mosaics (mission ended 2026-12-07).",
                limitations=["Historical archive only; qualitative imagery, not elevation DTMs."],
            )
        return None


_DEFAULT_ADAPTER = NasaRawImagesAdapter()


def get_missions_adapter() -> NasaRawImagesAdapter:
    return _DEFAULT_ADAPTER


def close_missions_client() -> None:
    _DEFAULT_ADAPTER.close()


_MISSION_RSS_CATEGORY: dict[str, str] = {
    "mars2020-perseverance": "mars2020",
    "msl-curiosity": "msl",
}


@router.get("", response_model=MissionsListResponse, summary="List verified Mars mission catalogue entries")
def list_missions(
    operational_status: OperationalStatus | None = Query(default=None),
    mission_type: MissionType | None = Query(default=None),
    adapter: NasaRawImagesAdapter = Depends(get_missions_adapter),
) -> MissionsListResponse:
    items: list[MissionRecord] = []
    for m in MISSION_CATALOGUE:
        if m.observation_feed_supported and m.observation_source_id:
            health = adapter.get_source_health(m.observation_source_id)
            if health is not None:
                m = m.model_copy(update={"data_availability": health.availability})
        items.append(m)
    if operational_status is not None:
        items = [m for m in items if m.operational_status == operational_status]
    if mission_type is not None:
        items = [m for m in items if m.mission_type == mission_type]
    return MissionsListResponse(
        missions=items,
        total_count=len(items),
        catalogue_verified_date=CATALOGUE_VERIFIED_DATE,
        disclaimer=MISSIONS_DISCLAIMER,
    )


@router.get("/sources/status", response_model=MissionSourcesStatusResponse, summary="Report mission observation source health")
def get_mission_sources_status(
    adapter: NasaRawImagesAdapter = Depends(get_missions_adapter),
) -> MissionSourcesStatusResponse:
    source_ids = (
        "nasa_jpl_mars2020_raw_images",
        "nasa_jpl_msl_raw_images",
        "usgs_stac_mro_catalogue",
        "usgs_stac_themis_archive",
    )
    sources = [s for sid in source_ids if (s := adapter.get_source_health(sid)) is not None]
    return MissionSourcesStatusResponse(
        sources=sources,
        checked_at_utc=_utc_now_iso(),
        disclaimer=MISSIONS_DISCLAIMER,
    )


@router.get("/{mission_id}", response_model=MissionDetailResponse, summary="Get full metadata for one Mars mission")
def get_mission_detail(
    mission_id: str,
    adapter: NasaRawImagesAdapter = Depends(get_missions_adapter),
) -> MissionDetailResponse:
    mission = MISSION_BY_ID.get(mission_id)
    if mission is None:
        raise HTTPException(status_code=404, detail=f"Unknown mission_id: {mission_id!r}")
    health = adapter.get_source_health(mission.observation_source_id) if mission.observation_source_id else None
    if mission.observation_feed_supported and health is not None:
        mission = mission.model_copy(update={"data_availability": health.availability})
    return MissionDetailResponse(
        mission=mission,
        source_health=health,
        disclaimer=MISSIONS_DISCLAIMER,
    )


@router.get(
    "/{mission_id}/observations",
    response_model=MissionObservationsResponse,
    summary="Query bounded public observations for a Mars mission",
)
def get_mission_observations(
    mission_id: str,
    page: int = Query(default=0, ge=0, le=MAX_PAGE),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
    sol: int | None = Query(default=None, ge=0, le=20_000),
    sol_min: int | None = Query(default=None, ge=0, le=20_000),
    sol_max: int | None = Query(default=None, ge=0, le=20_000),
    instrument: str | None = Query(default=None, max_length=64),
    category: str | None = Query(default=None, max_length=48),
    adapter: NasaRawImagesAdapter = Depends(get_missions_adapter),
) -> MissionObservationsResponse:
    mission = MISSION_BY_ID.get(mission_id)
    if mission is None:
        raise HTTPException(status_code=404, detail=f"Unknown mission_id: {mission_id!r}")

    if sol is not None:
        if sol_min is not None or sol_max is not None:
            raise HTTPException(status_code=422, detail="Supply either 'sol' or 'sol_min'/'sol_max', not both.")
        eff_sol_min = sol
        eff_sol_max = sol
    else:
        eff_sol_min = sol_min
        eff_sol_max = sol_max

    if eff_sol_min is not None and eff_sol_max is not None and eff_sol_min > eff_sol_max:
        raise HTTPException(status_code=422, detail="sol_min must be less than or equal to sol_max.")

    clean_instrument: str | None = None
    if instrument is not None:
        trimmed = instrument.strip()
        if trimmed:
            if not _SAFE_INSTRUMENT_RE.match(trimmed):
                raise HTTPException(status_code=422, detail="Invalid instrument filter characters.")
            clean_instrument = trimmed

    clean_category: str | None = None
    if category is not None:
        trimmed = category.strip()
        if trimmed:
            if not _SAFE_CATEGORY_RE.match(trimmed):
                raise HTTPException(status_code=422, detail="Invalid category filter characters.")
            clean_category = trimmed

    rss_category = _MISSION_RSS_CATEGORY.get(mission_id)
    if not mission.observation_feed_supported or rss_category is None:
        return MissionObservationsResponse(
            mission_id=mission.mission_id,
            mission_name=mission.name,
            availability="unsupported",
            availability_note=mission.freshness_note,
            freshness=mission.data_freshness,
            retrieval_mode="catalogue_only",
            retrieved_at_utc=None,
            cache_age_seconds=None,
            cache_ttl_seconds=None,
            is_stale_fallback=False,
            error_message=None,
            page=page,
            page_size=page_size,
            total_matching_results=None,
            total_mission_images=None,
            has_more=False,
            filters_applied={
                "sol_min": eff_sol_min,
                "sol_max": eff_sol_max,
                "instrument": clean_instrument,
                "category": clean_category,
            },
            unsupported_filters_note="No automated observation feed is integrated for this mission.",
            observations=[],
            provenance_source=mission.data_portal_url,
            limitations=list(mission.limitations),
            disclaimer=MISSIONS_DISCLAIMER,
        )

    return adapter.fetch_observations(
        mission,
        rss_category=rss_category,
        page=page,
        page_size=page_size,
        sol_min=eff_sol_min,
        sol_max=eff_sol_max,
        instrument=clean_instrument,
        observation_category=clean_category,
    )
