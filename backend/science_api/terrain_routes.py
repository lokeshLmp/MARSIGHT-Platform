"""Versioned routes for real processing of explicitly registered raster products."""
from __future__ import annotations

from collections import OrderedDict, deque
from datetime import datetime
import math
import os
import threading
import time
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
import httpx
from pydantic import BaseModel, ConfigDict
import numpy as np
import rasterio

from .config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION, Settings, get_settings
from .evidence import EvidenceCategory, ScientificEvidenceRecord
from .dataset_registry import (
    HIRISE_RASTER_HEIGHT,
    HIRISE_RASTER_WIDTH,
    NODATA,
    RasterDataset,
    get_dataset,
    get_registered_product_info,
    list_registered_products,
    raster_status,
    validate_raster,
)
from .provenance import STAC_DOCS
from .raster_meta import AssetHostNotAllowed, RasterUnavailable
from .routers import get_stac_client
from .services import find_dtm_asset, to_asset_infos
from .stac_client import StacClient, StacUnavailable
from .terrain_processing import (
    MAX_COG_PROFILE_SAMPLES,
    MAX_COG_WINDOW_SIDE,
    MAX_PREVIEW_DIM,
    analyze_remote_cog_window,
    analyze_remote_cog_window_at,
    analyze_window,
    elevation_profile,
    raster_metadata,
    remote_cog_profile,
    remote_cog_profile_between,
    render_remote_cog_preview,
    statistics,
    timestamp,
)

router = APIRouter(prefix="/api/v1/dtm", tags=["terrain processing"])


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Product(StrictModel):
    item_id: str
    collection: str
    instrument: str
    mission: str
    producer: str
    target: str
    region: str
    resolution_m_per_pixel: float
    elevation_units: str
    vertical_datum: str


class Raster(StrictModel):
    width: int
    height: int
    band_count: int
    dtype: str
    crs_wkt: str | None
    crs_linear_unit: str | None
    transform: list[float]
    resolution: list[float]
    nodata: float | None
    bounds: list[float]


class Provenance(StrictModel):
    sources: list[str]
    method: str
    processed_at: datetime
    nodata_treatment: str
    limitations: list[str]


class StatisticsResponse(StrictModel):
    product: Product
    raster: Raster
    valid_pixels: int
    nodata_pixels: int
    total_pixels: int
    minimum: float
    maximum: float
    mean: float
    population_standard_deviation: float
    algorithm: str
    parameters: dict[str, int | float]
    provenance: Provenance


class SlopeDistribution(StrictModel):
    valid_cells: int
    gentle_lt_5_deg: int
    moderate_5_to_15_deg: int
    steep_15_to_25_deg: int
    very_steep_gte_25_deg: int
    mean_slope_deg: float | None
    max_slope_deg: float | None


class WindowResponse(StrictModel):
    product: Product
    raster: Raster
    col_off: int
    row_off: int
    width: int
    height: int
    sun_azimuth_deg: float
    sun_altitude_deg: float
    elevation: list[list[float | None]]
    slope_degrees: list[list[float | None]]
    aspect_degrees_clockwise_from_north: list[list[float | None]]
    hillshade_0_255: list[list[float | None]]
    slope_distribution: SlopeDistribution
    valid_pixels: int
    nodata_pixels: int
    processing_ms: float | None = None
    algorithm: str
    parameters: dict[str, int | float]
    provenance: Provenance


class ProfileSample(StrictModel):
    column: int
    row: int
    distance_crs_units: float
    distance_m: float | None = None
    elevation: float | None


class ProfileResponse(StrictModel):
    product: Product
    raster: Raster
    start_col: int
    start_row: int
    end_col: int
    end_row: int
    requested_samples: int
    lonlat_bounds: list[float] | None = None
    samples: list[ProfileSample]
    processing_ms: float | None = None
    algorithm: str
    parameters: dict[str, int | float]
    provenance: Provenance


class CogWindowResponse(StrictModel):
    item_id: str
    collection: str
    title: str | None
    stac_item_url: str
    asset_url: str
    raster: Raster
    col_off: int
    row_off: int
    width: int
    height: int
    sun_azimuth_deg: float
    sun_altitude_deg: float
    spacing_m_used: float
    elevation_units: str | None
    elevation_units_confirmed: bool
    stac_statistics: dict[str, Any] | None = None
    sampled_col: int | None = None
    sampled_row: int | None = None
    sampled_lon_deg: float | None = None
    sampled_lat_deg: float | None = None
    lonlat_bounds: list[float] | None = None
    elevation: list[list[float | None]]
    slope_degrees: list[list[float | None]]
    aspect_degrees_clockwise_from_north: list[list[float | None]]
    hillshade_0_255: list[list[float | None]]
    slope_distribution: SlopeDistribution
    valid_pixels: int
    nodata_pixels: int
    processing_ms: float
    algorithm: str
    acquisition_datetime: str | None = None
    acquisition_datetime_verified: bool = False
    acquisition_datetime_status: str = "unavailable"
    acquisition_datetime_note: str | None = None
    vertical_reference: str
    software_versions: dict[str, str]
    processing_status: str = "verified_live_cog"
    provenance: Provenance


class CogProfileResponse(StrictModel):
    item_id: str
    collection: str
    title: str | None
    stac_item_url: str
    asset_url: str
    raster: Raster
    start_col: int
    start_row: int
    end_col: int
    end_row: int
    requested_samples: int
    valid_samples: int = 0
    nodata_samples: int = 0
    sample_spacing_m: float | None = None
    interpolation_method: str = "nearest-pixel raster center (uninterpolated raw pixel elevation; NoData gaps preserved)"
    lonlat_bounds: list[float] | None = None
    samples: list[ProfileSample]
    elevation_units: str | None
    elevation_units_confirmed: bool
    processing_ms: float
    algorithm: str
    acquisition_datetime: str | None = None
    acquisition_datetime_verified: bool = False
    acquisition_datetime_status: str = "unavailable"
    acquisition_datetime_note: str | None = None
    vertical_reference: str
    software_versions: dict[str, str]
    processing_status: str = "verified_live_cog"
    provenance: Provenance


class ProductProvenanceResponse(StrictModel):
    product: Product
    raster_status: str
    raster_status_detail: str
    expected_dimensions: dict[str, int | str | float]
    raster: Raster | None
    provenance: Provenance


class RegisteredProductSummary(StrictModel):
    product: Product
    raster_status: str
    raster_status_detail: str


LIMITATIONS = [
    "Only the registered HiRISE product is supported; the configured file is checked against its published dimensions, type, NoData and pixel scale.",
    "Statistics describe this product only and are not a global Mars summary.",
    "Slope/aspect use Horn 3x3 derivatives in the raster projected coordinate system; edge and incomplete NoData neighborhoods are null.",
    "Slope horizontal spacing uses the PDS 2 m/pixel map scale; local projection distortion is not corrected.",
    "Aspect is undefined on flat cells and is returned null there.",
    "Hillshade is an analytical visualization using the requested illumination angles, not a calibrated photometric product.",
    "The raster CRS reports its linear unit as unknown; profile distances are raw CRS units and must not be presented as metres without a validated conversion.",
    "No terrain-aware route cost, mission safety, or validated navigation assessment is calculated.",
]


def product_model(ds: RasterDataset) -> Product:
    return Product(item_id=ds.item_id, collection=ds.collection, instrument=ds.instrument, mission=ds.mission,
                   producer=ds.producer, target=ds.target, region=ds.region,
                   resolution_m_per_pixel=ds.resolution_m_per_pixel, elevation_units=ds.elevation_units,
                   vertical_datum=ds.vertical_datum)


def provenance(ds: RasterDataset, method: str, nodata: float | None) -> Provenance:
    treatment = f"Pixels equal to the raster NoData sentinel ({nodata!r}) and non-finite values are excluded; derivative neighborhoods containing invalid pixels are null."
    return Provenance(sources=list(ds.provenance), method=method, processed_at=timestamp(),
                      nodata_treatment=treatment, limitations=LIMITATIONS)


def _dataset(item_id: str) -> RasterDataset:
    try:
        dataset = get_dataset(item_id)
        validate_raster(dataset)
        return dataset
    except KeyError as exc:
        raise HTTPException(404, "Dataset is not in the server-side registry") from exc
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except (ValueError, rasterio.errors.RasterioError, OSError) as exc:
        raise HTTPException(503, "The configured scientific raster is invalid or unavailable") from exc


def _process(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (rasterio.errors.RasterioError, OSError) as exc:
        raise HTTPException(503, "The configured scientific raster could not be read") from exc


@router.get("/{item_id}/statistics", response_model=StatisticsResponse, summary="NoData-aware full-product statistics")
def product_statistics(item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$")):
    ds = _dataset(item_id)
    result = _process(statistics, ds)
    raster = result.pop("metadata")
    return StatisticsResponse(product=product_model(ds), raster=raster, **result,
                              algorithm="Windowed Welford merge for population mean and standard deviation.",
                              parameters={"row_window_height": 256, "band": 1},
                              provenance=provenance(ds, "Windowed full-raster scan in 256-row strips; population moments merged in float64.", raster["nodata"]))


@router.get("/{item_id}/window", response_model=WindowResponse, summary="Bounded elevation and terrain-derivative window")
def terrain_window(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    col_off: int = Query(ge=0), row_off: int = Query(ge=0),
    width: int = Query(ge=1, le=512), height: int = Query(ge=1, le=512),
    sun_azimuth_deg: float = Query(default=315.0, ge=0, lt=360),
    sun_altitude_deg: float = Query(default=45.0, gt=0, le=90),
):
    ds = _dataset(item_id)
    result = _process(analyze_window, ds, col_off, row_off, width, height, sun_azimuth_deg, sun_altitude_deg)
    raster = result.pop("metadata")
    return WindowResponse(product=product_model(ds), raster=raster, col_off=col_off, row_off=row_off,
                          width=width, height=height, sun_azimuth_deg=sun_azimuth_deg,
                          sun_altitude_deg=sun_altitude_deg, **result,
                          algorithm="Horn 3x3 slope/aspect; analytical hillshade.",
                          parameters={"col_off": col_off, "row_off": row_off, "width": width, "height": height,
                                      "sun_azimuth_deg": sun_azimuth_deg, "sun_altitude_deg": sun_altitude_deg},
                          provenance=provenance(ds, "Raster window with one-pixel halo; Horn 3x3 derivatives scaled by PDS map scale; aspect clockwise from projected north; hillshade uses requested azimuth/altitude.", raster["nodata"]))


@router.get("/{item_id}/profile", response_model=ProfileResponse, summary="Sample an elevation profile between raster pixels")
def profile(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    start_col: int = Query(ge=0), start_row: int = Query(ge=0),
    end_col: int = Query(ge=0), end_row: int = Query(ge=0),
    samples: int = Query(default=256, ge=2, le=2048),
):
    ds = _dataset(item_id)
    result = _process(elevation_profile, ds, start_col, start_row, end_col, end_row, samples)
    raster = result.pop("metadata")
    return ProfileResponse(product=product_model(ds), raster=raster, start_col=start_col, start_row=start_row,
                           end_col=end_col, end_row=end_row, requested_samples=samples, **result,
                           algorithm="Nearest-pixel profile samples along a straight segment.",
                           parameters={"start_col": start_col, "start_row": start_row, "end_col": end_col,
                                       "end_row": end_row, "requested_samples": samples},
                           provenance=provenance(ds, "Nearest-pixel samples along a straight segment between pixel centres; distance uses raster CRS units.", raster["nodata"]))


@router.get("", response_model=list[RegisteredProductSummary], summary="List server-registered DTM products")
def list_registered_dtms():
    summaries = []
    for ds in list_registered_products():
        status, detail = raster_status(ds.item_id)
        summaries.append(RegisteredProductSummary(
            product=product_model(ds),
            raster_status=status,
            raster_status_detail=detail,
        ))
    return summaries


CogCollectionChoice = Literal["hirise_dtm", "ctx_dtm", "mro_hirise_socet_dtms", "mro_ctx_controlled_usgs_dtms"]
_COG_COLLECTION_MAP = {
    "hirise_dtm": HIRISE_DTM_COLLECTION,
    "mro_hirise_socet_dtms": HIRISE_DTM_COLLECTION,
    "ctx_dtm": CTX_DTM_COLLECTION,
    "mro_ctx_controlled_usgs_dtms": CTX_DTM_COLLECTION,
}


def _resolve_cog_asset(stac: StacClient, collection_choice: CogCollectionChoice, item_id: str):
    collection_id = _COG_COLLECTION_MAP[collection_choice]
    try:
        item = stac.get_item(collection_id, item_id)
    except StacUnavailable as exc:
        raise HTTPException(503, f"The USGS STAC service is unavailable: {exc}") from exc
    if item is None:
        raise HTTPException(404, f"Item '{item_id}' was not found in collection '{collection_id}'")
    asset = find_dtm_asset(to_asset_infos(item.get("assets") or {}), collection_id)
    if asset is None:
        raise HTTPException(404, f"Item '{item_id}' has no supported DTM elevation asset")
    return collection_id, item, asset


def _cog_provenance(
    collection_id: str,
    stac_item_url: str,
    asset_url: str,
    method: str,
    nodata: float | None,
) -> Provenance:
    treatment = (
        f"Pixels equal to the raster NoData sentinel ({nodata!r}) and non-finite values are excluded; "
        "derivative neighborhoods containing invalid pixels are null."
    )
    return Provenance(
        sources=[stac_item_url, asset_url, STAC_DOCS.get(collection_id, "https://stac.astrogeology.usgs.gov/")],
        method=method,
        processed_at=timestamp(),
        nodata_treatment=treatment,
        limitations=[
            "Processed over HTTPS via bounded GDAL /vsicurl/ COG range requests on an allowlisted USGS Astrogeology asset.",
            "Slope/aspect use Horn 3x3 derivatives scaled by raster CRS pixel spacing (or STAC gsd when CRS linear units are undeclared).",
            "Local projection distortion is not corrected, and profile distances are raw CRS units.",
            "No route safety, landing certification, or mission clearance is established.",
        ],
    )


def _vertical_reference_note(stac_unit: str | None) -> str:
    if stac_unit:
        return (
            f"Elevation unit '{stac_unit}' declared by STAC band metadata; USGS SOCET/ASP Mars DTMs are "
            "controlled to MOLA (Mars 2000 equipotential aeroid datum, ~100 m MOLA horizontal control accuracy)."
        )
    return (
        "Vertical unit unconfirmed in raster/STAC header; assumed metres relative to MOLA / Mars 2000 "
        "equipotential aeroid convention (~100 m MOLA horizontal control accuracy). Do not mix datums silently."
    )


_HIRISE_COLLECTION_PLACEHOLDER_DATES = {"2006-09-29T00:00:00Z", "2006-09-29T00:00:00+00:00", "2006-09-29"}


def _classify_acquisition_datetime(
    collection_id: str,
    raw_dt: str | None,
) -> tuple[str | None, bool, str, str]:
    """Return (acquisition_datetime, verified, status, note).

    USGS STAC publishes the MRO mission/collection start date (2006-09-29T00:00:00Z)
    on HiRISE SOCET DTM items rather than each stereo pair's true image timestamp.
    """
    if not raw_dt:
        return (
            None,
            False,
            "unavailable",
            "STAC item does not publish a verified stereo acquisition timestamp.",
        )
    normalized = str(raw_dt).strip()
    if collection_id == HIRISE_DTM_COLLECTION and normalized in _HIRISE_COLLECTION_PLACEHOLDER_DATES:
        return (
            None,
            False,
            "unverified_collection_placeholder",
            (
                f"STAC published '{normalized}', which matches the MRO collection-start placeholder "
                "and is NOT verified as this stereo pair's acquisition date."
            ),
        )
    return (
        normalized,
        False,
        "unverified_stac_timestamp",
        (
            "Timestamp published in STAC (datetime/start_datetime). Not independently verified "
            "as the individual image acquisition time against PDS labels."
        ),
    )


def _cog_item_meta(item: dict[str, Any], asset_key: str) -> tuple[dict[str, Any], str | None, dict[str, Any] | None, float | None, str | None]:
    props = item.get("properties") or {}
    raw_asset = (item.get("assets") or {}).get(asset_key, {})
    band = (raw_asset.get("raster:bands") or [{}])[0]
    stac_unit = band.get("unit") or None
    stac_stats = band.get("statistics") if isinstance(band.get("statistics"), dict) else None
    gsd = props.get("gsd")
    fallback_res = float(gsd) if isinstance(gsd, (int, float)) and gsd > 0 else None
    acq_dt = props.get("datetime") or props.get("start_datetime") or None
    return props, stac_unit, stac_stats, fallback_res, str(acq_dt) if acq_dt else None


def _build_cog_window_response(
    item_id: str,
    collection_id: str,
    stac: StacClient,
    item: dict[str, Any],
    asset_key: str,
    asset_href: str,
    result: dict[str, Any],
    col_off: int,
    row_off: int,
    width: int,
    height: int,
    sun_azimuth_deg: float,
    sun_altitude_deg: float,
) -> CogWindowResponse:
    props, stac_unit, stac_stats, _, acq_dt = _cog_item_meta(item, asset_key)
    raster = result.pop("metadata")
    spacing_used = result.pop("spacing_m_used")
    resolved_col_off = int(result.pop("col_off", col_off))
    resolved_row_off = int(result.pop("row_off", row_off))
    acq_dt_clean, acq_verified, acq_status, acq_note = _classify_acquisition_datetime(collection_id, acq_dt)
    stac_item_url = stac.item_url(collection_id, item_id)
    return CogWindowResponse(
        item_id=item_id,
        collection=collection_id,
        title=props.get("title"),
        stac_item_url=stac_item_url,
        asset_url=asset_href,
        raster=Raster(**raster),
        col_off=resolved_col_off,
        row_off=resolved_row_off,
        width=width,
        height=height,
        sun_azimuth_deg=sun_azimuth_deg,
        sun_altitude_deg=sun_altitude_deg,
        spacing_m_used=spacing_used,
        elevation_units=str(stac_unit) if stac_unit else "m (assumed PDS convention; unconfirmed in metadata)",
        elevation_units_confirmed=bool(stac_unit),
        stac_statistics=stac_stats,
        **result,
        algorithm="Horn 3x3 slope/aspect; analytical hillshade over remote COG range read.",
        acquisition_datetime=acq_dt_clean,
        acquisition_datetime_verified=acq_verified,
        acquisition_datetime_status=acq_status,
        acquisition_datetime_note=acq_note,
        vertical_reference=_vertical_reference_note(stac_unit),
        software_versions={"rasterio": rasterio.__version__, "numpy": np.__version__},
        processing_status="verified_live_cog",
        provenance=_cog_provenance(
            collection_id,
            stac_item_url,
            asset_href,
            "Bounded remote Cloud Optimized GeoTIFF window read via GDAL /vsicurl/ range requests; Horn 3x3 derivatives.",
            raster["nodata"],
        ),
    )


def _build_cog_profile_response(
    item_id: str,
    collection_id: str,
    stac: StacClient,
    item: dict[str, Any],
    asset_key: str,
    asset_href: str,
    result: dict[str, Any],
    start_col: int,
    start_row: int,
    end_col: int,
    end_row: int,
    samples: int,
) -> CogProfileResponse:
    props, stac_unit, _, fallback_res, acq_dt = _cog_item_meta(item, asset_key)
    raster = result.pop("metadata")
    sc = int(result.pop("start_col", start_col))
    sr = int(result.pop("start_row", start_row))
    ec = int(result.pop("end_col", end_col))
    er = int(result.pop("end_row", end_row))
    profile_samples = result.get("samples") or []
    valid_cnt = sum(1 for s in profile_samples if s.get("elevation") is not None)
    nodata_cnt = len(profile_samples) - valid_cnt
    spacing_m: float | None = None
    if len(profile_samples) >= 2:
        total_m = profile_samples[-1].get("distance_m")
        if isinstance(total_m, (int, float)) and total_m > 0:
            spacing_m = round(float(total_m) / max(1, len(profile_samples) - 1), 3)
    elif fallback_res:
        spacing_m = float(fallback_res)
    acq_dt_clean, acq_verified, acq_status, acq_note = _classify_acquisition_datetime(collection_id, acq_dt)
    stac_item_url = stac.item_url(collection_id, item_id)
    return CogProfileResponse(
        item_id=item_id,
        collection=collection_id,
        title=props.get("title"),
        stac_item_url=stac_item_url,
        asset_url=asset_href,
        raster=Raster(**raster),
        start_col=sc,
        start_row=sr,
        end_col=ec,
        end_row=er,
        requested_samples=samples,
        valid_samples=valid_cnt,
        nodata_samples=nodata_cnt,
        sample_spacing_m=spacing_m,
        elevation_units=str(stac_unit) if stac_unit else "m (assumed PDS convention; unconfirmed in metadata)",
        elevation_units_confirmed=bool(stac_unit),
        **result,
        algorithm="Nearest-pixel profile samples via remote COG range requests.",
        acquisition_datetime=acq_dt_clean,
        acquisition_datetime_verified=acq_verified,
        acquisition_datetime_status=acq_status,
        acquisition_datetime_note=acq_note,
        vertical_reference=_vertical_reference_note(stac_unit),
        software_versions={"rasterio": rasterio.__version__, "numpy": np.__version__},
        processing_status="verified_live_cog",
        provenance=_cog_provenance(
            collection_id,
            stac_item_url,
            asset_href,
            "Nearest-pixel transect read via bounded remote GDAL /vsicurl/ range requests; distance uses raster CRS units.",
            raster["nodata"],
        ),
    )


@router.get("/{item_id}/cog-window", response_model=CogWindowResponse, summary="Bounded terrain-window analysis via remote USGS COG range requests")
def remote_cog_window(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    collection: Annotated[CogCollectionChoice, Query()] = "hirise_dtm",
    col_off: int = Query(ge=0),
    row_off: int = Query(ge=0),
    width: int = Query(ge=3, le=MAX_COG_WINDOW_SIDE),
    height: int = Query(ge=3, le=MAX_COG_WINDOW_SIDE),
    sun_azimuth_deg: float = Query(default=315.0, ge=0, lt=360),
    sun_altitude_deg: float = Query(default=45.0, gt=0, le=90),
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
):
    collection_id, item, asset = _resolve_cog_asset(stac, collection, item_id)
    _, _, _, fallback_res, _ = _cog_item_meta(item, asset.key)
    try:
        result = analyze_remote_cog_window(
            asset.href,
            settings,
            col_off,
            row_off,
            width,
            height,
            sun_azimuth_deg,
            sun_altitude_deg,
            fallback_resolution_m=fallback_res,
        )
    except AssetHostNotAllowed as exc:
        raise HTTPException(502, f"Refusing to read asset: {exc}") from exc
    except RasterUnavailable as exc:
        raise HTTPException(504 if exc.timeout else 502, f"The remote DTM asset could not be read: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _build_cog_window_response(
        item_id, collection_id, stac, item, asset.key, asset.href, result,
        col_off, row_off, width, height, sun_azimuth_deg, sun_altitude_deg,
    )


@router.get("/{item_id}/cog-window-at", response_model=CogWindowResponse, summary="Bounded terrain-window analysis centered on Mars planetocentric lon/lat")
def remote_cog_window_at(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    collection: Annotated[CogCollectionChoice, Query()] = "hirise_dtm",
    lon_deg: float = Query(ge=-180.0, le=180.0),
    lat_deg: float = Query(ge=-90.0, le=90.0),
    width: int = Query(default=64, ge=3, le=MAX_COG_WINDOW_SIDE),
    height: int = Query(default=64, ge=3, le=MAX_COG_WINDOW_SIDE),
    sun_azimuth_deg: float = Query(default=315.0, ge=0, lt=360),
    sun_altitude_deg: float = Query(default=45.0, gt=0, le=90),
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
):
    collection_id, item, asset = _resolve_cog_asset(stac, collection, item_id)
    _, _, _, fallback_res, _ = _cog_item_meta(item, asset.key)
    try:
        result = analyze_remote_cog_window_at(
            asset.href,
            settings,
            lon_deg,
            lat_deg,
            width,
            height,
            sun_azimuth_deg,
            sun_altitude_deg,
            fallback_resolution_m=fallback_res,
        )
    except AssetHostNotAllowed as exc:
        raise HTTPException(502, f"Refusing to read asset: {exc}") from exc
    except RasterUnavailable as exc:
        raise HTTPException(504 if exc.timeout else 502, f"The remote DTM asset could not be read: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _build_cog_window_response(
        item_id, collection_id, stac, item, asset.key, asset.href, result,
        0, 0, width, height, sun_azimuth_deg, sun_altitude_deg,
    )


@router.get("/{item_id}/cog-profile", response_model=CogProfileResponse, summary="Elevation profile via remote USGS COG range requests")
def remote_cog_profile_route(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    collection: Annotated[CogCollectionChoice, Query()] = "hirise_dtm",
    start_col: int = Query(ge=0),
    start_row: int = Query(ge=0),
    end_col: int = Query(ge=0),
    end_row: int = Query(ge=0),
    samples: int = Query(default=128, ge=2, le=MAX_COG_PROFILE_SAMPLES),
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
):
    collection_id, item, asset = _resolve_cog_asset(stac, collection, item_id)
    try:
        result = remote_cog_profile(asset.href, settings, start_col, start_row, end_col, end_row, samples)
    except AssetHostNotAllowed as exc:
        raise HTTPException(502, f"Refusing to read asset: {exc}") from exc
    except RasterUnavailable as exc:
        raise HTTPException(504 if exc.timeout else 502, f"The remote DTM asset could not be read: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _build_cog_profile_response(
        item_id, collection_id, stac, item, asset.key, asset.href, result,
        start_col, start_row, end_col, end_row, samples,
    )


@router.get("/{item_id}/cog-profile-between", response_model=CogProfileResponse, summary="Elevation profile between two Mars planetocentric lon/lat coordinates")
def remote_cog_profile_between_route(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    collection: Annotated[CogCollectionChoice, Query()] = "hirise_dtm",
    start_lon_deg: float = Query(ge=-180.0, le=180.0),
    start_lat_deg: float = Query(ge=-90.0, le=90.0),
    end_lon_deg: float = Query(ge=-180.0, le=180.0),
    end_lat_deg: float = Query(ge=-90.0, le=90.0),
    samples: int = Query(default=128, ge=2, le=MAX_COG_PROFILE_SAMPLES),
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
):
    collection_id, item, asset = _resolve_cog_asset(stac, collection, item_id)
    try:
        result = remote_cog_profile_between(
            asset.href, settings, start_lon_deg, start_lat_deg, end_lon_deg, end_lat_deg, samples
        )
    except AssetHostNotAllowed as exc:
        raise HTTPException(502, f"Refusing to read asset: {exc}") from exc
    except RasterUnavailable as exc:
        raise HTTPException(504 if exc.timeout else 502, f"The remote DTM asset could not be read: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _build_cog_profile_response(
        item_id, collection_id, stac, item, asset.key, asset.href, result,
        0, 0, 0, 0, samples,
    )


@router.get("/{item_id}/provenance", response_model=ProductProvenanceResponse, summary="Product provenance and raster validation status")
def product_provenance(item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$")):
    try:
        info = get_registered_product_info(item_id)
    except KeyError as exc:
        raise HTTPException(404, "Dataset is not in the server-side registry") from exc
    status, detail = raster_status(item_id)
    live_raster: Raster | None = None
    nodata_val: float | None = NODATA
    if status == "ready":
        ds = get_dataset(item_id)
        with rasterio.open(ds.path) as src:
            meta = raster_metadata(src)
        live_raster = Raster(**meta)
        nodata_val = meta["nodata"]
    return ProductProvenanceResponse(
        product=product_model(info),
        raster_status=status,
        raster_status_detail=detail,
        expected_dimensions={
            "width": HIRISE_RASTER_WIDTH,
            "height": HIRISE_RASTER_HEIGHT,
            "band_count": 1,
            "dtype": "float32",
            "pds_map_scale_m_per_pixel": info.resolution_m_per_pixel,
            "nodata_sentinel": NODATA,
        },
        raster=live_raster,
        provenance=provenance(
            info,
            "Server-side product registry provenance and header validation check (no pixel statistics computed).",
            nodata_val,
        ),
    )


@router.get(
    "/{item_id}/cog-preview.png",
    summary="Bounded transparent hillshade or elevation relief PNG from a remote COG overview",
)
def remote_cog_preview_png(
    item_id: str = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$"),
    collection: Annotated[CogCollectionChoice, Query()] = "hirise_dtm",
    mode: Literal["hillshade", "elevation_relief"] = Query(default="hillshade"),
    max_dim: int = Query(default=384, ge=64, le=MAX_PREVIEW_DIM),
    sun_azimuth_deg: float = Query(default=315.0, ge=0, lt=360),
    sun_altitude_deg: float = Query(default=45.0, gt=0, le=90),
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
):
    _, item, asset = _resolve_cog_asset(stac, collection, item_id)
    _, _, _, fallback_res, _ = _cog_item_meta(item, asset.key)
    try:
        preview = render_remote_cog_preview(
            asset.href,
            settings,
            mode=mode,
            max_dim=max_dim,
            sun_azimuth_deg=sun_azimuth_deg,
            sun_altitude_deg=sun_altitude_deg,
            fallback_resolution_m=fallback_res,
        )
    except AssetHostNotAllowed as exc:
        raise HTTPException(502, f"Refusing to read asset: {exc}") from exc
    except RasterUnavailable as exc:
        raise HTTPException(504 if exc.timeout else 502, f"The remote DTM asset could not be read: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    bounds_str = ",".join(f"{v:.6f}" for v in preview["lonlat_bounds"])
    return Response(
        content=preview["png_bytes"],
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=86400",
            "X-Marsight-Bounds": bounds_str,
            "X-Marsight-Dimensions": f"{preview['width']}x{preview['height']}",
            "X-Marsight-Resolution-M": str(preview["overview_resolution_m"]),
            "X-Marsight-Cache-Hit": "true" if preview["cache_hit"] else "false",
        },
    )


_SIM3292_TILE_URL = (
    "https://trek.nasa.gov/mars/trekarcgis/rest/services/SIM3292_Global_Geology/"
    "MapServer/WMTS/tile/1.0.0/SIM3292_Global_Geology/default/default028mm/{z}/{y}/{x}.png"
)
_GEOLOGY_CACHE_MAX = 256
_GEOLOGY_CACHE_TTL_SEC = 86400.0
_GEOLOGY_MISS_WINDOW_SEC = 60.0
_GEOLOGY_MISS_DEFAULT_PER_MIN = 120
_geology_cache_lock = threading.Lock()
_geology_cache: OrderedDict[tuple[int, int, int], tuple[float, bytes]] = OrderedDict()
_geology_miss_timestamps: deque[float] = deque()
_geology_client_lock = threading.Lock()
_geology_http: list[httpx.Client] = []


def _geology_miss_limit_per_min() -> int:
    raw = os.getenv("MARSIGHT_RATE_LIMIT_TILE_MISS_PER_MIN")
    if raw is None or not raw.strip():
        return _GEOLOGY_MISS_DEFAULT_PER_MIN
    try:
        return max(1, min(1000, int(raw.strip())))
    except ValueError:
        return _GEOLOGY_MISS_DEFAULT_PER_MIN


def _check_geology_miss_limit() -> None:
    now = time.monotonic()
    limit = _geology_miss_limit_per_min()
    with _geology_cache_lock:
        while _geology_miss_timestamps and now - _geology_miss_timestamps[0] >= _GEOLOGY_MISS_WINDOW_SEC:
            _geology_miss_timestamps.popleft()
        if len(_geology_miss_timestamps) >= limit:
            retry_after = max(1, int(math.ceil(_GEOLOGY_MISS_WINDOW_SEC - (now - _geology_miss_timestamps[0]))))
            raise HTTPException(
                status_code=429,
                detail=f"Upstream geology tile fetch limit reached. Retry in {retry_after} seconds.",
                headers={"Retry-After": str(retry_after)},
            )
        _geology_miss_timestamps.append(now)


def _get_geology_client() -> httpx.Client:
    with _geology_client_lock:
        if not _geology_http:
            _geology_http.append(
                httpx.Client(
                    timeout=httpx.Timeout(10.0, connect=5.0),
                    headers={"User-Agent": "MARSIGHT-backend/0.1 (research prototype)"},
                    follow_redirects=True,
                )
            )
        return _geology_http[0]


def close_geology_client() -> None:
    with _geology_client_lock:
        client = _geology_http.pop() if _geology_http else None
    if client is not None:
        client.close()


tiles_router = APIRouter(prefix="/api/v1/tiles", tags=["map tiles"])


@tiles_router.get("/mars-geology/{z}/{y}/{x}.png", summary="Bounded CORS relay for USGS SIM 3292 Global Geology tiles")
def relay_mars_geology_tile(
    z: int = Path(ge=0, le=8),
    y: int = Path(ge=0),
    x: int = Path(ge=0),
):
    max_x = 2 ** (z + 1)
    max_y = 2**z
    if x >= max_x or y >= max_y:
        raise HTTPException(422, f"Tile coordinates ({z}/{y}/{x}) exceed 2x1 Equirectangular grid bounds")

    key = (z, y, x)
    now = time.monotonic()
    with _geology_cache_lock:
        cached = _geology_cache.get(key)
        if cached is not None:
            expires_at, data = cached
            if now < expires_at:
                _geology_cache.move_to_end(key)
                return Response(
                    content=data,
                    media_type="image/png",
                    headers={"Cache-Control": "public, max-age=604800", "X-Marsight-Tile-Cache": "hit"},
                )
            del _geology_cache[key]

    _check_geology_miss_limit()
    upstream_url = _SIM3292_TILE_URL.format(z=z, y=y, x=x)
    try:
        resp = _get_geology_client().get(upstream_url)
    except httpx.TimeoutException as exc:
        raise HTTPException(504, "USGS SIM 3292 geology tile request timed out") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"USGS SIM 3292 geology tile request failed ({type(exc).__name__})") from exc

    if resp.status_code != 200 or "png" not in (resp.headers.get("content-type") or "").lower():
        raise HTTPException(502 if resp.status_code >= 500 else 404, "Geology tile unavailable at this coordinate")

    tile_bytes = resp.content
    with _geology_cache_lock:
        _geology_cache[key] = (time.monotonic() + _GEOLOGY_CACHE_TTL_SEC, tile_bytes)
        while len(_geology_cache) > _GEOLOGY_CACHE_MAX:
            _geology_cache.popitem(last=False)

    return Response(
        content=tile_bytes,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=604800", "X-Marsight-Tile-Cache": "miss"},
    )


_SIM3292_IDENTIFY_URL = (
    "https://trek.nasa.gov/mars/trekarcgis/rest/services/SIM3292_Global_Geology/MapServer/identify"
)
_SIM3292_SOURCE_URL = "https://pubs.usgs.gov/sim/3292/"
_IDENTIFY_CACHE_MAX = 512
_IDENTIFY_CACHE_TTL_SEC = 86400.0
_identify_cache_lock = threading.Lock()
_identify_cache: OrderedDict[tuple[float, float], tuple[float, dict[str, Any]]] = OrderedDict()


class GeologyIdentifyResponse(StrictModel):
    lon_deg: float
    lat_deg: float
    crs_queried: str
    found: bool
    unit_code: str | None = None
    unit_description: str | None = None
    spherical_area_km2: float | None = None
    layer_name: str = "SIM3292_Global_Geology"
    source_scale: str = "1:20,000,000"
    citation: str = "Tanaka et al. (2014), Geologic Map of Mars, USGS Scientific Investigations Map 3292"
    source_url: str = _SIM3292_SOURCE_URL
    evidence_basis: EvidenceCategory
    retrieved_at: datetime
    cache_hit: bool = False
    limitations: list[str]
    provenance: ScientificEvidenceRecord


geology_router = APIRouter(prefix="/api/v1/geology", tags=["geology context"])


def reset_geology_identify_cache() -> None:
    with _identify_cache_lock:
        _identify_cache.clear()


@geology_router.get(
    "/identify",
    response_model=GeologyIdentifyResponse,
    summary="Identify generalized USGS SIM 3292 (1:20M) geologic unit at Mars lon/lat",
)
def identify_sim3292_geology(
    lon_deg: float = Query(ge=-180.0, le=180.0, description="East-positive longitude in degrees."),
    lat_deg: float = Query(ge=-90.0, le=90.0, description="Planetocentric/geographic latitude in degrees."),
) -> GeologyIdentifyResponse:
    if not (math.isfinite(lon_deg) and math.isfinite(lat_deg)):
        raise HTTPException(422, "lon_deg and lat_deg must be finite numbers.")
    # Round cache key to 0.001 deg (~60 m at equator, far finer than 1:20M map boundaries)
    cache_key = (round(lon_deg, 3), round(lat_deg, 3))
    now_mono = time.monotonic()
    with _identify_cache_lock:
        cached = _identify_cache.get(cache_key)
        if cached is not None:
            expires_at, payload = cached
            if now_mono < expires_at:
                _identify_cache.move_to_end(cache_key)
                return GeologyIdentifyResponse(**{**payload, "lon_deg": lon_deg, "lat_deg": lat_deg, "cache_hit": True})
            del _identify_cache[cache_key]

    params = {
        "geometry": f"{lon_deg:.6f},{lat_deg:.6f}",
        "geometryType": "esriGeometryPoint",
        "sr": "104905",
        "layers": "all:0",
        "tolerance": "0",
        "mapExtent": "-180,-90,180,90",
        "imageDisplay": "1024,512,96",
        "returnGeometry": "false",
        "f": "json",
    }
    try:
        resp = _get_geology_client().get(_SIM3292_IDENTIFY_URL, params=params)
    except httpx.TimeoutException as exc:
        raise HTTPException(504, "USGS SIM 3292 geology identify request timed out.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"USGS SIM 3292 geology identify request failed ({type(exc).__name__}).") from exc

    if resp.status_code != 200:
        raise HTTPException(502, f"USGS SIM 3292 geology identify returned HTTP {resp.status_code}.")
    try:
        raw = resp.json()
    except ValueError as exc:
        raise HTTPException(502, "USGS SIM 3292 geology identify returned invalid JSON.") from exc
    if not isinstance(raw, dict) or "error" in raw:
        raise HTTPException(502, "USGS SIM 3292 geology identify service reported an error.")

    results = raw.get("results") or []
    retrieved = timestamp()
    unit_code: str | None = None
    unit_desc: str | None = None
    sph_area: float | None = None
    found = False
    if isinstance(results, list) and results:
        first = results[0] if isinstance(results[0], dict) else {}
        attrs = first.get("attributes") if isinstance(first.get("attributes"), dict) else {}
        raw_code = attrs.get("Unit") or first.get("value")
        raw_desc = attrs.get("UnitDesc")
        if raw_code is not None and str(raw_code).strip():
            unit_code = str(raw_code).strip()
            found = True
        if raw_desc is not None and str(raw_desc).strip():
            unit_desc = str(raw_desc).strip()
        raw_area = attrs.get("SphArea_km")
        if raw_area is not None:
            try:
                parsed_area = float(raw_area)
                if math.isfinite(parsed_area):
                    sph_area = parsed_area
            except (TypeError, ValueError):
                sph_area = None

    limitations = [
        "1:20,000,000 global synthesis (Tanaka et al., 2014): unit boundaries are generalized to regional/basin scale (~km uncertainty).",
        "Geologic unit classification is an interpretive mapping product and is NOT a local terrain hazard, trafficability, or crew safety assessment.",
        "Served via backend proxy because the NASA Mars Trek ArcGIS REST service omits CORS headers.",
    ]
    basis: EvidenceCategory = "interpreted_geological_mapping" if found else "unavailable"
    prov = ScientificEvidenceRecord(
        category=basis,
        source=_SIM3292_IDENTIFY_URL,
        product_or_collection_id="SIM3292_Global_Geology",
        spatial_coverage="Global Mars (90°S–90°N)",
        resolution="1:20,000,000 cartographic scale (~km boundary generalization)",
        date_value="2014",
        date_verified=True,
        crs="EPSG:104905 (GCS_Mars_2000_Sphere; east-positive lon/lat)",
        vertical_reference="Not applicable (2D regional geologic polygon synthesis)",
        processing_method="ArcGIS MapServer point identify query (layers=all:0, tolerance=0, sr=104905) via bounded backend cache.",
        limitations=limitations,
        missing_data_state="none" if found else "no_geologic_unit_returned_at_coordinate",
    )
    payload: dict[str, Any] = {
        "lon_deg": lon_deg,
        "lat_deg": lat_deg,
        "crs_queried": "EPSG:104905",
        "found": found,
        "unit_code": unit_code,
        "unit_description": unit_desc,
        "spherical_area_km2": sph_area,
        "layer_name": "SIM3292_Global_Geology",
        "source_scale": "1:20,000,000",
        "citation": "Tanaka et al. (2014), Geologic Map of Mars, USGS Scientific Investigations Map 3292",
        "source_url": _SIM3292_SOURCE_URL,
        "evidence_basis": basis,
        "retrieved_at": retrieved,
        "cache_hit": False,
        "limitations": limitations,
        "provenance": prov.model_dump(mode="python"),
    }
    with _identify_cache_lock:
        _identify_cache[cache_key] = (time.monotonic() + _IDENTIFY_CACHE_TTL_SEC, payload)
        while len(_identify_cache) > _IDENTIFY_CACHE_MAX:
            _identify_cache.popitem(last=False)
    return GeologyIdentifyResponse(**payload)
