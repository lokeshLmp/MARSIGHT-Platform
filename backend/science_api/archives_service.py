"""Bounded archive discovery API and NASA Image & Video Library adapter for G4-C."""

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

from .archives_catalogue import (
    ARCHIVES_DISCLAIMER,
    ARCHIVE_DATASETS,
    ARCHIVE_DATASET_BY_ID,
    ARCHIVE_INSTRUMENTS,
    ARCHIVE_MISSIONS,
    ARCHIVE_MISSION_BY_ID,
    ARCHIVE_SOURCES,
    ARCHIVE_SOURCE_BY_ID,
    ARCHIVE_VERIFIED_DATE,
)
from .archives_models import (
    ArchiveAccessStatus,
    ArchiveDatasetDetailResponse,
    ArchiveDatasetsListResponse,
    ArchiveEvidenceClassification,
    ArchiveInstrumentsListResponse,
    ArchiveMediaItem,
    ArchiveMediaSearchResponse,
    ArchiveMissionDetailResponse,
    ArchiveMissionStatus,
    ArchiveMissionType,
    ArchiveMissionsListResponse,
    ArchiveOverviewCounts,
    ArchiveOverviewResponse,
    ArchiveProductCategory,
    ArchiveSourcesListResponse,
)
from .data_metadata import BoundedByteTtlCache

logger = logging.getLogger("marsight.archives")

NASA_IMAGES_API_BASE_URL = "https://images-api.nasa.gov/search"
ALLOWED_ARCHIVE_HOSTS = frozenset({
    "pds.nasa.gov",
    "pds-geosciences.wustl.edu",
    "pds-imaging.jpl.nasa.gov",
    "pds-atmospheres.nmsu.edu",
    "psa.esa.int",
    "www.esa.int",
    "science.nasa.gov",
    "mars.nasa.gov",
    "stac.astrogeology.usgs.gov",
    "photojournal.jpl.nasa.gov",
    "images.nasa.gov",
    "images-assets.nasa.gov",
})
_ALLOWED_MEDIA_THUMB_HOSTS = frozenset({"images-assets.nasa.gov", "images.nasa.gov"})
_EXPLICIT_TZ_RE = re.compile(r"(Z|[+-]\d{2}:\d{2})$", re.IGNORECASE)
_SAFE_QUERY_RE = re.compile(r"^[A-Za-z0-9 _.:/,-]{1,100}$")
_SAFE_NASA_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,120}$")

ARCHIVES_CONNECT_TIMEOUT_SEC = 5.0
ARCHIVES_READ_TIMEOUT_SEC = 10.0
ARCHIVES_MAX_RESPONSE_BYTES = 2_097_152  # 2 MiB hard cap
ARCHIVES_CACHE_TTL_SEC = 600.0
ARCHIVES_MAX_STALE_SEC = 3600.0
ARCHIVES_CACHE_MAX_ENTRIES = 64
ARCHIVES_CACHE_MAX_BYTES = 4_194_304  # 4 MiB cap
DEFAULT_PAGE_SIZE = 12
MAX_PAGE_SIZE = 48
MAX_PAGE = 200

router = APIRouter(prefix="/api/v1/archives", tags=["mars mission archives"])


class ArchiveSourceUnavailable(Exception):
    """Raised when the allowlisted NASA Image Library API fails or returns malformed data."""


def _safe_https_url(raw: Any, allowlist: frozenset[str] = ALLOWED_ARCHIVE_HOSTS) -> str | None:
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
    if host not in allowlist:
        return None
    return cleaned


def _clean_opt_str(value: Any, max_len: int = 800) -> str | None:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed[:max_len] if trimmed else None


def normalize_nasa_media_item(raw: dict[str, Any]) -> ArchiveMediaItem | None:
    if not isinstance(raw, dict):
        return None
    data_list = raw.get("data")
    if not isinstance(data_list, list) or not data_list or not isinstance(data_list[0], dict):
        return None
    meta = data_list[0]
    nasa_id = _clean_opt_str(meta.get("nasa_id"), 120)
    if not nasa_id or not _SAFE_NASA_ID_RE.match(nasa_id) or ".." in nasa_id:
        return None
    title = _clean_opt_str(meta.get("title"), 240) or nasa_id
    desc = _clean_opt_str(meta.get("description"), 900)
    center = _clean_opt_str(meta.get("center"), 60)
    cat_raw = _clean_opt_str(meta.get("date_created"), 64)
    cat_utc = cat_raw if (cat_raw and _EXPLICIT_TZ_RE.search(cat_raw)) else None

    thumb_url: str | None = None
    links = raw.get("links")
    if isinstance(links, list):
        for lnk in links:
            if isinstance(lnk, dict) and lnk.get("render") in (None, "image"):
                cand = _safe_https_url(lnk.get("href"), _ALLOWED_MEDIA_THUMB_HOSTS)
                if cand:
                    thumb_url = cand
                    break

    return ArchiveMediaItem(
        nasa_id=nasa_id,
        title=title,
        description=desc,
        center=center,
        library_catalog_date_raw=cat_raw,
        library_catalog_date_utc=cat_utc,
        thumbnail_url=thumb_url,
        source_page_url=f"https://images.nasa.gov/details/{nasa_id}",
        media_type="image",
        evidence_classification="secondary_historical_media",
        limitations=[
            "Secondary public-release / educational image — NOT calibrated PDS primary science data.",
            "Catalog date may differ from original Mars acquisition date.",
            "No verified Mars 2000 geographic coordinates provided.",
        ],
    )


class NasaImageLibraryAdapter:
    """Bounded, allowlisted adapter for NASA's public Image & Video Library search API."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client: httpx.Client | None = None
        self._cache = BoundedByteTtlCache(
            max_entries=ARCHIVES_CACHE_MAX_ENTRIES,
            max_bytes=ARCHIVES_CACHE_MAX_BYTES,
        )

    def _get_client(self) -> httpx.Client:
        with self._lock:
            if self._client is None or self._client.is_closed:
                self._client = httpx.Client(
                    timeout=httpx.Timeout(
                        connect=ARCHIVES_CONNECT_TIMEOUT_SEC,
                        read=ARCHIVES_READ_TIMEOUT_SEC,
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

    def _fetch_json_bounded(self, params: dict[str, str]) -> dict[str, Any]:
        client = self._get_client()
        last_exc: Exception | None = None
        for attempt in range(2):
            try:
                with client.stream("GET", NASA_IMAGES_API_BASE_URL, params=params) as resp:
                    if resp.status_code >= 500:
                        last_exc = ArchiveSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                        if attempt == 0:
                            time.sleep(0.25)
                            continue
                        raise last_exc
                    if resp.status_code != 200:
                        raise ArchiveSourceUnavailable(f"Upstream HTTP {resp.status_code}")
                    chunks: list[bytes] = []
                    total = 0
                    for chunk in resp.iter_bytes():
                        total += len(chunk)
                        if total > ARCHIVES_MAX_RESPONSE_BYTES:
                            raise ArchiveSourceUnavailable("Upstream payload exceeded 2 MiB safety limit")
                        chunks.append(chunk)
                try:
                    data = json.loads(b"".join(chunks).decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                    raise ArchiveSourceUnavailable("Upstream returned malformed JSON") from exc
                collection = data.get("collection") if isinstance(data, dict) else None
                if not isinstance(collection, dict) or not isinstance(collection.get("items"), list):
                    raise ArchiveSourceUnavailable("Upstream JSON missing collection.items list")
                return collection
            except httpx.TimeoutException as exc:
                last_exc = ArchiveSourceUnavailable("Upstream request timed out")
                if attempt == 0:
                    time.sleep(0.25)
                    continue
                raise last_exc from exc
            except httpx.HTTPError as exc:
                raise ArchiveSourceUnavailable("Upstream network request failed") from exc
        raise last_exc or ArchiveSourceUnavailable("Upstream fetch failed")

    def search_media(
        self,
        *,
        query: str,
        mission_id: str | None,
        page: int,
        page_size: int,
    ) -> ArchiveMediaSearchResponse:
        # NASA Images API pages are 1-indexed.
        params = {
            "q": query,
            "media_type": "image",
            "page": str(page + 1),
            "page_size": str(page_size),
        }
        cache_key = (query.lower(), mission_id or "", page, page_size)
        now_mono = time.monotonic()

        fresh = self._cache.get_fresh(cache_key, now_monotonic=now_mono)
        if fresh is not None:
            val, age, _, _ = fresh
            payload = dict(val)
            payload["retrieval_mode"] = "fresh_cache"
            payload["cache_age_seconds"] = round(age, 2)
            payload["is_stale_fallback"] = False
            return ArchiveMediaSearchResponse(**payload)

        try:
            collection = self._fetch_json_bounded(params)
        except ArchiveSourceUnavailable as exc:
            logger.warning("NASA Images API unavailable: %s", exc)
            stale = self._cache.get_stale(cache_key, now_monotonic=now_mono)
            if stale is not None:
                val, age, _, _ = stale
                payload = dict(val)
                payload["access_status"] = "temporarily_unavailable"
                payload["retrieval_mode"] = "stale_fallback"
                payload["cache_age_seconds"] = round(age, 2)
                payload["is_stale_fallback"] = True
                payload["error_message"] = f"Upstream unavailable ({exc}); serving cached response from {int(age)} s ago."
                return ArchiveMediaSearchResponse(**payload)
            return ArchiveMediaSearchResponse(
                query=query,
                mission_id=mission_id,
                access_status="temporarily_unavailable",
                retrieval_mode="live_fetch",
                retrieved_at_utc=None,
                cache_age_seconds=None,
                is_stale_fallback=False,
                error_message=str(exc),
                total_hits=None,
                page=page,
                page_size=page_size,
                has_more=False,
                items=[],
                provenance_source=NASA_IMAGES_API_BASE_URL,
                evidence_note="Secondary public-release media API temporarily unavailable; PDS archives remain unaffected.",
                disclaimer=ARCHIVES_DISCLAIMER,
            )

        items = [
            it for raw in collection["items"]
            if (it := normalize_nasa_media_item(raw)) is not None
        ]
        # Deduplicate by nasa_id
        seen: set[str] = set()
        deduped: list[ArchiveMediaItem] = []
        for it in items:
            if it.nasa_id not in seen:
                seen.add(it.nasa_id)
                deduped.append(it)

        raw_hits = (collection.get("metadata") or {}).get("total_hits") if isinstance(collection.get("metadata"), dict) else None
        total_hits = (
            raw_hits
            if isinstance(raw_hits, int) and not isinstance(raw_hits, bool) and raw_hits >= 0
            else None
        )
        retrieved_dt = datetime.now(timezone.utc)
        retrieved_at = retrieved_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        has_more = total_hits is not None and (page + 1) * page_size < total_hits

        resp_dict: dict[str, Any] = {
            "query": query,
            "mission_id": mission_id,
            "access_status": "verified_api",
            "retrieval_mode": "live_fetch",
            "retrieved_at_utc": retrieved_at,
            "cache_age_seconds": 0.0,
            "is_stale_fallback": False,
            "error_message": None,
            "total_hits": total_hits,
            "page": page,
            "page_size": page_size,
            "has_more": has_more,
            "items": [i.model_dump() for i in deduped],
            "provenance_source": NASA_IMAGES_API_BASE_URL,
            "evidence_note": (
                "Returned secondary public-release / historical media from NASA Image and Video Library "
                "(NOT calibrated PDS primary science data). Catalog dates do not necessarily equal Mars acquisition dates."
            ),
            "disclaimer": ARCHIVES_DISCLAIMER,
        }
        self._cache.set(
            cache_key,
            resp_dict,
            ttl_sec=ARCHIVES_CACHE_TTL_SEC,
            max_stale_sec=ARCHIVES_MAX_STALE_SEC,
            retrieved_at=retrieved_dt,
            now_monotonic=now_mono,
        )
        return ArchiveMediaSearchResponse(**resp_dict)


_DEFAULT_MEDIA_ADAPTER = NasaImageLibraryAdapter()


def get_archive_media_adapter() -> NasaImageLibraryAdapter:
    return _DEFAULT_MEDIA_ADAPTER


def close_archives_client() -> None:
    _DEFAULT_MEDIA_ADAPTER.close()


def _paginate(items: list[Any], page: int, page_size: int) -> tuple[list[Any], int, bool]:
    total = len(items)
    start = page * page_size
    end = start + page_size
    return items[start:end], total, end < total


@router.get("/overview", response_model=ArchiveOverviewResponse, summary="Derived statistics across verified Mars mission archives")
def get_archives_overview() -> ArchiveOverviewResponse:
    by_cat: dict[str, int] = {}
    by_access: dict[str, int] = {}
    for d in ARCHIVE_DATASETS:
        by_cat[d.product_category] = by_cat.get(d.product_category, 0) + 1
        by_access[d.access_status] = by_access.get(d.access_status, 0) + 1
    by_agency: dict[str, int] = {}
    for m in ARCHIVE_MISSIONS:
        by_agency[m.agency] = by_agency.get(m.agency, 0) + 1

    counts = ArchiveOverviewCounts(
        total_missions=len(ARCHIVE_MISSIONS),
        historical_or_ended_missions=sum(1 for m in ARCHIVE_MISSIONS if m.mission_status in {"completed", "ended"}),
        active_extended_missions_with_archives=sum(1 for m in ARCHIVE_MISSIONS if m.mission_status in {"extended_mission", "operational"}),
        failed_missions_with_records=sum(1 for m in ARCHIVE_MISSIONS if m.mission_status in {"failed_at_landing", "failed_after_landing"}),
        total_instruments=len(ARCHIVE_INSTRUMENTS),
        instruments_with_verified_archives=sum(1 for i in ARCHIVE_INSTRUMENTS if i.archive_available),
        total_datasets=len(ARCHIVE_DATASETS),
        total_source_organizations=len(ARCHIVE_SOURCES),
        datasets_by_category=dict(sorted(by_cat.items())),
        datasets_by_access_status=dict(sorted(by_access.items())),
        missions_by_agency=dict(sorted(by_agency.items())),
    )
    return ArchiveOverviewResponse(
        catalogue_verified_date=ARCHIVE_VERIFIED_DATE,
        counts=counts,
        sources=list(ARCHIVE_SOURCES),
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/sources", response_model=ArchiveSourcesListResponse, summary="List verified Mars archive source organizations")
def list_archive_sources() -> ArchiveSourcesListResponse:
    return ArchiveSourcesListResponse(
        sources=list(ARCHIVE_SOURCES),
        catalogue_verified_date=ARCHIVE_VERIFIED_DATE,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/missions", response_model=ArchiveMissionsListResponse, summary="Browse and filter historical and active Mars missions")
def list_archive_missions(
    q: str | None = Query(default=None, max_length=100),
    agency: str | None = Query(default=None, max_length=60),
    mission_type: ArchiveMissionType | None = Query(default=None),
    mission_status: ArchiveMissionStatus | None = Query(default=None),
    instrument: str | None = Query(default=None, max_length=60),
    availability: ArchiveAccessStatus | None = Query(default=None),
    page: int = Query(default=0, ge=0, le=MAX_PAGE),
    page_size: int = Query(default=24, ge=1, le=MAX_PAGE_SIZE),
) -> ArchiveMissionsListResponse:
    items = list(ARCHIVE_MISSIONS)
    if q and q.strip():
        needle = q.strip().lower()
        items = [
            m for m in items
            if needle in m.name.lower()
            or needle in m.spacecraft_name.lower()
            or needle in m.summary.lower()
            or needle in m.location_label.lower()
            or any(needle in i.code.lower() or needle in i.name.lower() for i in m.instruments)
        ]
    if agency and agency.strip():
        ag = agency.strip().lower()
        items = [m for m in items if ag in m.agency.lower()]
    if mission_type is not None:
        items = [m for m in items if m.mission_type == mission_type]
    if mission_status is not None:
        items = [m for m in items if m.mission_status == mission_status]
    if instrument and instrument.strip():
        inst_needle = instrument.strip().lower()
        items = [
            m for m in items
            if any(inst_needle == i.code.lower() or inst_needle == i.instrument_id.lower() for i in m.instruments)
        ]
    if availability is not None:
        items = [
            m for m in items
            if any(
                (ds := ARCHIVE_DATASET_BY_ID.get(did)) is not None and ds.access_status == availability
                for did in m.dataset_ids
            )
        ]
    sliced, total, has_more = _paginate(items, page, page_size)
    return ArchiveMissionsListResponse(
        missions=sliced,
        total_matching=total,
        page=page,
        page_size=page_size,
        has_more=has_more,
        catalogue_verified_date=ARCHIVE_VERIFIED_DATE,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/missions/{mission_id}", response_model=ArchiveMissionDetailResponse, summary="Get mission archive record, timeline, and datasets")
def get_archive_mission_detail(mission_id: str) -> ArchiveMissionDetailResponse:
    mission = ARCHIVE_MISSION_BY_ID.get(mission_id)
    if mission is None:
        raise HTTPException(status_code=404, detail=f"Unknown archive mission_id: {mission_id!r}")
    datasets = [ARCHIVE_DATASET_BY_ID[did] for did in mission.dataset_ids if did in ARCHIVE_DATASET_BY_ID]
    return ArchiveMissionDetailResponse(
        mission=mission,
        datasets=datasets,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/instruments", response_model=ArchiveInstrumentsListResponse, summary="Explore scientific instruments across Mars missions")
def list_archive_instruments(
    q: str | None = Query(default=None, max_length=100),
    mission_id: str | None = Query(default=None, max_length=60),
    instrument_type: str | None = Query(default=None, max_length=60),
    archive_available: bool | None = Query(default=None),
    page: int = Query(default=0, ge=0, le=MAX_PAGE),
    page_size: int = Query(default=48, ge=1, le=MAX_PAGE_SIZE),
) -> ArchiveInstrumentsListResponse:
    items = list(ARCHIVE_INSTRUMENTS)
    if q and q.strip():
        needle = q.strip().lower()
        items = [
            i for i in items
            if needle in i.code.lower()
            or needle in i.name.lower()
            or needle in i.mission_name.lower()
            or needle in i.scientific_purpose.lower()
        ]
    if mission_id and mission_id.strip():
        items = [i for i in items if i.mission_id == mission_id.strip()]
    if instrument_type and instrument_type.strip():
        t_needle = instrument_type.strip().lower()
        items = [i for i in items if i.instrument_type.lower() == t_needle]
    if archive_available is not None:
        items = [i for i in items if i.archive_available == archive_available]
    sliced, total, has_more = _paginate(items, page, page_size)
    return ArchiveInstrumentsListResponse(
        instruments=sliced,
        total_matching=total,
        page=page,
        page_size=page_size,
        has_more=has_more,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/datasets", response_model=ArchiveDatasetsListResponse, summary="Discover verified Mars archive datasets and records")
def list_archive_datasets(
    q: str | None = Query(default=None, max_length=100),
    mission_id: str | None = Query(default=None, max_length=60),
    instrument_id: str | None = Query(default=None, max_length=60),
    product_category: ArchiveProductCategory | None = Query(default=None),
    source_id: str | None = Query(default=None, max_length=60),
    access_status: ArchiveAccessStatus | None = Query(default=None),
    evidence_classification: ArchiveEvidenceClassification | None = Query(default=None),
    page: int = Query(default=0, ge=0, le=MAX_PAGE),
    page_size: int = Query(default=48, ge=1, le=MAX_PAGE_SIZE),
) -> ArchiveDatasetsListResponse:
    items = list(ARCHIVE_DATASETS)
    if q and q.strip():
        needle = q.strip().lower()
        items = [
            d for d in items
            if needle in d.title.lower()
            or needle in d.description.lower()
            or needle in d.mission_name.lower()
            or (d.dataset_id and needle in d.dataset_id.lower())
        ]
    if mission_id and mission_id.strip():
        items = [d for d in items if d.mission_id == mission_id.strip()]
    if instrument_id and instrument_id.strip():
        items = [d for d in items if instrument_id.strip() in d.instrument_ids]
    if product_category is not None:
        items = [d for d in items if d.product_category == product_category]
    if source_id and source_id.strip():
        items = [d for d in items if d.source_id == source_id.strip()]
    if access_status is not None:
        items = [d for d in items if d.access_status == access_status]
    if evidence_classification is not None:
        items = [d for d in items if d.evidence_classification == evidence_classification]
    sliced, total, has_more = _paginate(items, page, page_size)
    return ArchiveDatasetsListResponse(
        datasets=sliced,
        total_matching=total,
        page=page,
        page_size=page_size,
        has_more=has_more,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/datasets/{archive_id}", response_model=ArchiveDatasetDetailResponse, summary="Get full dataset provenance and source record")
def get_archive_dataset_detail(archive_id: str) -> ArchiveDatasetDetailResponse:
    ds = ARCHIVE_DATASET_BY_ID.get(archive_id)
    if ds is None:
        raise HTTPException(status_code=404, detail=f"Unknown archive_id: {archive_id!r}")
    mission = ARCHIVE_MISSION_BY_ID[ds.mission_id]
    source = ARCHIVE_SOURCE_BY_ID[ds.source_id]
    return ArchiveDatasetDetailResponse(
        dataset=ds,
        mission=mission,
        source=source,
        disclaimer=ARCHIVES_DISCLAIMER,
    )


@router.get("/media", response_model=ArchiveMediaSearchResponse, summary="Search secondary historical imagery via NASA Image and Video Library API")
def search_archive_media(
    q: str = Query(default="Viking Mars lander", min_length=2, max_length=100),
    mission_id: str | None = Query(default=None, max_length=60),
    page: int = Query(default=0, ge=0, le=50),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=24),
    adapter: NasaImageLibraryAdapter = Depends(get_archive_media_adapter),
) -> ArchiveMediaSearchResponse:
    clean_q = q.strip()
    if not clean_q or not _SAFE_QUERY_RE.match(clean_q):
        raise HTTPException(status_code=422, detail="Invalid media search query characters.")
    if mission_id is not None and mission_id not in ARCHIVE_MISSION_BY_ID:
        raise HTTPException(status_code=404, detail=f"Unknown archive mission_id: {mission_id!r}")
    return adapter.search_media(query=clean_q, mission_id=mission_id, page=page, page_size=page_size)
