"""Explainable, NoData-aware terrain-informed Marswalk route evaluation and comparison."""
from __future__ import annotations

from datetime import datetime, timezone
import math
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
import rasterio
from rasterio.warp import transform
from rasterio.windows import Window

from .config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION, Settings, get_settings
from .evidence import EvidenceCategory, ScientificEvidenceRecord
from .mars_coordinates import (
    BearingStatus,
    GeodesicCalculationResult,
    GeodesicMethod,
    LatitudeConventionLiteral,
    MARS_EQUATORIAL_RADIUS_M,
    MARS_FLATTENING,
    MARS_MEAN_RADIUS_M,
    MARS_POLAR_RADIUS_M,
    mars_geodesic_legacy_planetodetic,
    mars_geodesic_solve_from_planetocentric,
    normalize_lon_deg as _normalize_lon_deg,
    planetodetic_deg_to_planetocentric_deg,
)
from .provenance import COLLECTION_LIMITATIONS, STAC_DOCS, crs_from_stac_properties
from .raster_meta import AssetHostNotAllowed, RasterUnavailable
from .routers import get_stac_client
from .services import find_dtm_asset, to_asset_infos
from .stac_client import StacClient, StacUnavailable
from .terrain_processing import _geodetic_crs_for, _open_remote_and_run, _valid

MAX_AUTO_DTMS_PER_ROUTE = 2
MAX_CANDIDATES_PER_COLLECTION = 10
# Selection-policy thresholds (NOT scientific accuracy guarantees):
COHERENT_HIRISE_MIN_COVERAGE = 0.95
LEG_SUITABLE_MIN_COVERAGE = 0.75

MAX_LEG_SAMPLES = 96
MAX_COMPARE_ROUTES = 4
MAX_STRIP_CELLS = 65_536

RouteClassification = Literal[
    "Evaluated with available terrain data",
    "Elevated terrain concern",
    "Incomplete terrain evidence",
    "Not evaluated",
    "Requires additional observation",
]

router = APIRouter(prefix="/api/v1/routes", tags=["route evaluation"])


def _reject_non_number_json(value: Any) -> float:
    """Strict JSON numeric pre-validator: rejects bool, str, null, NaN, Inf, and oversized ints."""
    if isinstance(value, bool):
        raise ValueError("Boolean values are not valid JSON numbers")
    if isinstance(value, str):
        raise ValueError("String values are not valid JSON numbers; supply a numeric literal")
    if not isinstance(value, (int, float)):
        raise ValueError("Value must be a finite JSON number")
    try:
        result = float(value)
    except OverflowError as exc:
        raise ValueError("Numeric value exceeds finite float64 range") from exc
    if not math.isfinite(result):
        raise ValueError("Value must be finite")
    return result


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


ConventionDeclarationStatus = Literal["explicitly_declared", "unspecified_legacy"]
CanonicalCalculationFrame = Literal["planetocentric_mars2000", "unverified_legacy"]
WaypointSourceConvention = Literal["planetocentric", "planetodetic", "unspecified_legacy"]


class SourceConventionProvenanceOut(StrictModel):
    """Server-resolved authoritative source provenance (never accepted from client requests)."""

    authority: str
    document_url_or_id: str
    verification_method: Literal[
        "authoritative_label_inspection",
        "crs_wkt_verified",
        "owner_approved_disambiguation",
    ]
    verified_by: str
    verified_at_utc: str


class CoordinateConventionSummary(StrictModel):
    """Server-derived declaration & normalization metadata for route coordinates."""

    request_default_latitude_type: Literal["planetocentric", "planetodetic"] | None = None
    waypoint_source_conventions: list[WaypointSourceConvention]
    waypoint_conversion_applied: list[Literal["planetodetic_to_planetocentric_surface_v1"] | None]
    mixed_input_conventions: bool
    canonical_calculation_frame: CanonicalCalculationFrame
    normalized_once: bool
    normalization_warning: str | None = None
    convention_declaration_status: ConventionDeclarationStatus
    source_convention_provenance: SourceConventionProvenanceOut | None = None
    source_convention_independently_verified: bool = False


class RouteWaypointIn(StrictModel):
    label: str = Field(min_length=1, max_length=80)
    lat_deg: float = Field(ge=-90.0, le=90.0)
    lon_deg: float = Field(ge=-180.0, le=180.0)
    latitude_type: LatitudeConventionLiteral | None = None

    @field_validator("lat_deg", "lon_deg", mode="before")
    @classmethod
    def strict_coord_number(cls, value: Any) -> float:
        return _reject_non_number_json(value)


class RouteEvaluateRequest(StrictModel):
    route_name: str = Field(default="Candidate Marswalk", min_length=1, max_length=120)
    waypoints: list[RouteWaypointIn] = Field(min_length=2, max_length=20)
    latitude_type: LatitudeConventionLiteral | None = None
    dtm_item_id: str | None = Field(default=None, min_length=1, max_length=160, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$")
    dtm_collection: Literal["hirise_dtm", "ctx_dtm", "mro_hirise_socet_dtms", "mro_ctx_controlled_usgs_dtms"] = "hirise_dtm"
    auto_discover_dtm: bool = True
    sample_interval_m: float = Field(default=75.0, ge=10.0, le=1000.0)
    nominal_speed_kmh: float = Field(default=1.8, ge=0.1, le=20.0)
    slope_concern_deg: float = Field(default=15.0, ge=2.0, le=45.0)
    eva_shift_hours: float = Field(default=6.0, ge=0.5, le=16.0)
    reserve_pct: float = Field(default=25.0, ge=0.0, le=80.0)

    @field_validator(
        "sample_interval_m",
        "nominal_speed_kmh",
        "slope_concern_deg",
        "eva_shift_hours",
        "reserve_pct",
        mode="before",
    )
    @classmethod
    def strict_route_number(cls, value: Any) -> float:
        return _reject_non_number_json(value)

    @model_validator(mode="after")
    def validate_latitude_conventions(self) -> "RouteEvaluateRequest":
        preflight_validate_route_request(self)
        return self


def preflight_validate_route_request(req: RouteEvaluateRequest) -> None:
    """Validate route latitude conventions before any STAC/COG access."""
    if req.latitude_type == "unknown":
        raise ValueError(
            "Explicit request-level latitude_type='unknown' is rejected; omit for legacy unverified "
            "mode or declare 'planetocentric' / 'planetodetic'."
        )
    resolved: list[str | None] = []
    for idx, wp in enumerate(req.waypoints, start=1):
        if wp.latitude_type == "unknown":
            raise ValueError(
                f"Waypoint {idx} ({wp.label}) declares latitude_type='unknown'; verified calculations "
                "cannot accept unknown coordinate conventions."
            )
        eff = wp.latitude_type if wp.latitude_type is not None else req.latitude_type
        resolved.append(eff)
    has_declared = any(v is not None for v in resolved)
    has_omitted = any(v is None for v in resolved)
    if has_declared and has_omitted:
        raise ValueError(
            "Partial latitude_type declaration is rejected: either every waypoint must resolve to "
            "'planetocentric'/'planetodetic', or all conventions must be omitted for legacy unverified mode."
        )


def _resolve_route_coordinates_and_summary(
    req: RouteEvaluateRequest,
) -> tuple[list[tuple[float, float]], bool, CoordinateConventionSummary]:
    """Return (calc_coords_latlon, is_verified_declared, summary) without double conversion.

    NOTE: `source_convention_independently_verified` is strictly server-derived and remains
    False until a trusted server-side coordinate-convention registry exists.
    """
    preflight_validate_route_request(req)
    resolved = [
        wp.latitude_type if wp.latitude_type is not None else req.latitude_type
        for wp in req.waypoints
    ]
    if all(v is None for v in resolved):
        raw_coords = [(wp.lat_deg, wp.lon_deg) for wp in req.waypoints]
        summary = CoordinateConventionSummary(
            request_default_latitude_type=None,
            waypoint_source_conventions=["unspecified_legacy" for _ in req.waypoints],
            waypoint_conversion_applied=[None for _ in req.waypoints],
            mixed_input_conventions=False,
            canonical_calculation_frame="unverified_legacy",
            normalized_once=False,
            normalization_warning=(
                "Legacy unverified mode: latitude_type was omitted, so raw latitudes are passed "
                "directly as planetodetic (Mars 2000 ellipsoid) without convention verification."
            ),
            convention_declaration_status="unspecified_legacy",
            source_convention_provenance=None,
            source_convention_independently_verified=False,
        )
        return raw_coords, False, summary

    calc_coords: list[tuple[float, float]] = []
    source_convs: list[WaypointSourceConvention] = []
    conversions: list[Literal["planetodetic_to_planetocentric_surface_v1"] | None] = []
    conv_set: set[str] = set()
    any_converted = False

    for wp, eff in zip(req.waypoints, resolved):
        assert eff in ("planetocentric", "planetodetic")
        conv_set.add(eff)
        source_convs.append(eff)
        if eff == "planetocentric":
            calc_coords.append((wp.lat_deg, wp.lon_deg))
            conversions.append(None)
        else:
            centric_lat = planetodetic_deg_to_planetocentric_deg(wp.lat_deg)
            calc_coords.append((centric_lat, wp.lon_deg))
            conversions.append("planetodetic_to_planetocentric_surface_v1")
            any_converted = True

    mixed = len(conv_set) > 1
    if mixed:
        warning = (
            "Mixed declared conventions (planetocentric and planetodetic) were normalized once into "
            "canonical planetocentric_mars2000 (h=0 surface-only). Explicit declaration does NOT "
            "independently authenticate external source metadata."
        )
    elif "planetodetic" in conv_set:
        warning = (
            "All waypoints explicitly declared planetodetic and were normalized once into canonical "
            "planetocentric_mars2000 (h=0 surface-only). Explicit declaration does NOT independently "
            "authenticate external source metadata."
        )
    else:
        warning = (
            "All waypoints explicitly declared planetocentric (zero conversion applied). "
            "Explicit declaration does NOT independently authenticate external source metadata."
        )

    req_default: Literal["planetocentric", "planetodetic"] | None = (
        req.latitude_type if req.latitude_type in ("planetocentric", "planetodetic") else None
    )
    summary = CoordinateConventionSummary(
        request_default_latitude_type=req_default,
        waypoint_source_conventions=source_convs,
        waypoint_conversion_applied=conversions,
        mixed_input_conventions=mixed,
        canonical_calculation_frame="planetocentric_mars2000",
        normalized_once=any_converted,
        normalization_warning=warning,
        convention_declaration_status="explicitly_declared",
        source_convention_provenance=None,
        source_convention_independently_verified=False,
    )
    return calc_coords, True, summary


class RouteCompareRequest(StrictModel):
    routes: list[RouteEvaluateRequest] = Field(min_length=2, max_length=MAX_COMPARE_ROUTES)


class TerrainSamplePoint(StrictModel):
    distance_m: float
    lat_deg: float
    lon_deg: float
    elevation_m: float | None
    in_dtm_bounds: bool


class LegDtmSelection(StrictModel):
    item_id: str
    collection: str
    resolution_m: float | None = None
    overview_factor_used: int = 1
    crs_declared: str | None = None
    vertical_reference: str
    stac_item_url: str
    selection_mode: Literal[
        "explicit",
        "auto_stac_coherent_hirise",
        "auto_stac_ranked_hirise",
        "auto_stac_ranked_ctx_fallback",
        "auto_stac_partial_fallback",
    ]
    footprint_intersection_fraction: float | None = None
    candidate_count_evaluated: int = 0


class StacCollectionCandidateStats(StrictModel):
    collection: str
    matched: int | None = None
    returned: int
    truncated: bool
    query_limit: int
    note: str


class CoverageSegment(StrictModel):
    state: Literal["valid", "nodata", "out_of_coverage"]
    start_distance_m: float
    end_distance_m: float
    sample_count: int
    dtm_item_id: str | None = None


class DtmCandidateSummary(StrictModel):
    item_id: str
    collection: str
    resolution_m: float | None = None
    crs_declared: str | None = None
    stac_item_url: str
    route_intersection_fraction: float
    per_leg_intersection: dict[int, float]
    selected_for_legs: list[int] = Field(default_factory=list)
    skipped_due_to_cap: bool = False
    selection_note: str


class DatasetTransition(StrictModel):
    between_legs: tuple[int, int]
    from_item_id: str | None
    from_collection: str | None
    from_resolution_m: float | None
    to_item_id: str | None
    to_collection: str | None
    to_resolution_m: float | None
    note: str = (
        "Distinct terrain products meet at this waypoint; no interpolation or cross-DTM "
        "elevation/slope blending was performed across dataset boundaries."
    )


class LegEvaluation(StrictModel):
    leg_index: int
    from_label: str
    to_label: str
    distance_m: float
    initial_bearing_deg: float | None
    calculation_method: GeodesicMethod = "vincenty_mars2000_ellipsoid"
    bearing_status: BearingStatus = "defined_ellipsoidal"
    converged: bool = True
    fallback_used: bool = False
    iterations: int | None = None
    requested_samples: int
    in_bounds_samples: int
    valid_samples: int
    nodata_samples: int
    out_of_coverage_samples: int
    coverage_fraction: float
    elevation_gain_m: float | None
    elevation_loss_m: float | None
    min_elevation_m: float | None
    max_elevation_m: float | None
    mean_slope_deg: float | None
    max_slope_deg: float | None
    steep_intervals_count: int
    roughness_rms_m: float | None
    classification: RouteClassification
    uncertainty_notes: list[str]
    samples: list[TerrainSamplePoint]
    selected_dtm: LegDtmSelection | None = None
    coverage_segments: list[CoverageSegment] = Field(default_factory=list)
    evidence_basis: EvidenceCategory = "unavailable"


class RouteCostBreakdown(StrictModel):
    measured_terrain: dict[str, Any]
    derived_terrain: dict[str, Any]
    user_preferences: dict[str, Any]
    model_assumptions: list[str]
    uncertainty: dict[str, Any]
    unavailable_evidence: list[str]


class EvaEstimate(StrictModel):
    flat_time_h: float
    terrain_adjusted_time_h: float
    with_contingency_h: float
    estimated_sols: int
    note: str


class RouteEvaluateResponse(StrictModel):
    route_name: str
    overall_classification: RouteClassification
    dtm_used: dict[str, Any] | None
    total_distance_m: float
    coverage_fraction: float
    legs: list[LegEvaluation]
    cost_breakdown: RouteCostBreakdown
    estimated_eva: EvaEstimate
    processing_ms: float
    processed_at: datetime
    limitations: list[str]
    dtm_candidates_evaluated: list[DtmCandidateSummary] = Field(default_factory=list)
    stac_candidate_stats: list[StacCollectionCandidateStats] = Field(default_factory=list)
    dtm_cap_skipped_candidates: list[str] = Field(default_factory=list)
    dataset_transitions: list[DatasetTransition] = Field(default_factory=list)
    route_totals_comparable: bool = True
    non_comparable_reason: str | None = None
    effort_status: Literal[
        "measured_terrain_adjusted",
        "assumption_flat_geodesic_only",
        "non_comparable_cross_dtm",
    ] = "assumption_flat_geodesic_only"
    measured_terrain_effort_index: float | None = None
    evidence_basis: EvidenceCategory = "unavailable"
    scientific_records: list[ScientificEvidenceRecord] = Field(default_factory=list)
    distance_verified_convention: bool = False
    convention_declaration_status: ConventionDeclarationStatus = "unspecified_legacy"
    source_convention_provenance: SourceConventionProvenanceOut | None = None
    source_convention_independently_verified: bool = False
    coordinate_convention_summary: CoordinateConventionSummary | None = None


class RouteComparisonRow(StrictModel):
    route_name: str
    overall_classification: RouteClassification
    total_distance_m: float
    coverage_fraction: float
    elevation_gain_m: float | None
    max_slope_deg: float | None
    roughness_rms_m: float | None
    terrain_effort_index: float
    measured_terrain_effort_index: float | None = None
    effort_status: Literal[
        "measured_terrain_adjusted",
        "assumption_flat_geodesic_only",
        "non_comparable_cross_dtm",
    ] = "assumption_flat_geodesic_only"
    route_totals_comparable: bool = True
    non_comparable_reason: str | None = None
    estimated_hours_with_contingency: float
    dtm_item_id: str | None
    dtm_collection: str | None = None
    resolution_m: float | None = None
    overview_factor_used: int | None = None
    tradeoff_notes: list[str]
    distance_verified_convention: bool = False
    convention_declaration_status: ConventionDeclarationStatus = "unspecified_legacy"
    source_convention_provenance: SourceConventionProvenanceOut | None = None
    source_convention_independently_verified: bool = False
    coordinate_convention_summary: CoordinateConventionSummary | None = None


class RouteCompareResponse(StrictModel):
    comparisons: list[RouteComparisonRow]
    evaluations: list[RouteEvaluateResponse]
    methodology_note: str


def mars_vincenty_distance_m(lat1_deg: float, lon1_deg: float, lat2_deg: float, lon2_deg: float) -> tuple[float, float]:
    """Legacy backward-compatible wrapper returning (distance_m, initial_bearing_deg).

    Treats input latitudes as raw planetodetic (unverified legacy contract).
    Use mars_coordinates.mars_geodesic_solve_verified for typed verified calculations.
    """
    result = mars_geodesic_legacy_planetodetic(lat1_deg, lon1_deg, lat2_deg, lon2_deg)
    return result.distance_m, (result.initial_bearing_deg if result.initial_bearing_deg is not None else 0.0)


def _interpolate_leg_coords(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    distance_m: float,
    sample_interval_m: float,
) -> list[tuple[float, float, float]]:
    """Return list of (distance_m, lat_deg, lon_deg) along leg without crossing jump glitches."""
    count = 2 if distance_m <= 0 else min(MAX_LEG_SAMPLES, max(2, int(math.ceil(distance_m / sample_interval_m)) + 1))
    dlon = _normalize_lon_deg(lon2 - lon1)
    points: list[tuple[float, float, float]] = []
    for k in range(count):
        t = k / (count - 1)
        lat = lat1 + (lat2 - lat1) * t
        lon = _normalize_lon_deg(lon1 + dlon * t)
        points.append((distance_m * t, lat, lon))
    return points


def _sample_points_on_open_raster(
    src: rasterio.io.DatasetReader,
    coords_lonlat: list[tuple[float, float]],
) -> list[tuple[bool, float | None]]:
    """Sample a list of (lon_deg, lat_deg) points on an already-open raster in bounded window strips."""
    if src.crs is None:
        raise ValueError("DTM has no CRS for geographic route projection")
    geo_crs = _geodetic_crs_for(src)

    lons = [c[0] for c in coords_lonlat]
    lats = [c[1] for c in coords_lonlat]
    xs, ys = transform(geo_crs, src.crs, lons, lats)

    # Also test 0..360 longitude shift for points if primary lon falls outside bounds (Mars Ocentric east wrap)
    pixel_coords: list[tuple[int, int] | None] = []
    outside_indices: list[int] = []
    for idx, (x, y) in enumerate(zip(xs, ys)):
        if math.isfinite(x) and math.isfinite(y):
            row, col = src.index(x, y)
            if 0 <= col < src.width and 0 <= row < src.height:
                pixel_coords.append((int(col), int(row)))
                continue
        pixel_coords.append(None)
        outside_indices.append(idx)

    if outside_indices:
        alt_lons = [lons[i] + 360.0 if lons[i] < 0 else lons[i] - 360.0 for i in outside_indices]
        alt_lats = [lats[i] for i in outside_indices]
        axs, ays = transform(geo_crs, src.crs, alt_lons, alt_lats)
        for idx, ax, ay in zip(outside_indices, axs, ays):
            if math.isfinite(ax) and math.isfinite(ay):
                row, col = src.index(ax, ay)
                if 0 <= col < src.width and 0 <= row < src.height:
                    pixel_coords[idx] = (int(col), int(row))

    in_bounds_pixels = [p for p in pixel_coords if p is not None]
    sampled_lookup: dict[tuple[int, int], float | None] = {}
    used_overview_factor = 1
    if in_bounds_pixels:
        block_h, block_w = src.block_shapes[0] if src.block_shapes else (256, 256)
        block_w = max(64, int(block_w))
        block_h = max(64, int(block_h))
        unique_pixels = set(in_bounds_pixels)
        by_tile: dict[tuple[int, int], list[tuple[int, int]]] = {}
        for col, row in unique_pixels:
            by_tile.setdefault((col // block_w, row // block_h), []).append((col, row))

        # Keep S3 COG range reads fast (<6 tiles); use coarsest-needed COG overview pyramid if >6 native tiles are spanned
        overviews = src.overviews(1) if src.count >= 1 else []
        selected_ov_idx: int | None = None
        if len(by_tile) > 6 and overviews:
            for ov_idx, factor in enumerate(overviews):
                if factor <= 1:
                    continue
                ov_tiles = {(c // (block_w * factor), r // (block_h * factor)) for c, r in unique_pixels}
                selected_ov_idx = ov_idx
                used_overview_factor = int(factor)
                if len(ov_tiles) <= 6:
                    break

        if selected_ov_idx is None:
            for tile_pts in by_tile.values():
                sc0 = min(c for c, _ in tile_pts)
                sc1 = max(c for c, _ in tile_pts) + 1
                sr0 = min(r for _, r in tile_pts)
                sr1 = max(r for _, r in tile_pts) + 1
                arr = src.read(1, window=Window(sc0, sr0, sc1 - sc0, sr1 - sr0))
                valid_mask = _valid(arr, src.nodata)
                for c, r in tile_pts:
                    sampled_lookup[(c, r)] = float(arr[r - sr0, c - sc0]) if bool(valid_mask[r - sr0, c - sc0]) else None
        else:
            factor = used_overview_factor
            ov_w = max(1, src.width // factor)
            ov_h = max(1, src.height // factor)
            by_ov_tile: dict[tuple[int, int], list[tuple[int, int, int, int]]] = {}
            for col, row in unique_pixels:
                oc = min(ov_w - 1, col // factor)
                orow = min(ov_h - 1, row // factor)
                by_ov_tile.setdefault((oc // block_w, orow // block_h), []).append((col, row, oc, orow))
            for ov_pts in by_ov_tile.values():
                min_c = min(p[0] for p in ov_pts)
                max_c = max(p[0] for p in ov_pts) + 1
                min_r = min(p[1] for p in ov_pts)
                max_r = max(p[1] for p in ov_pts) + 1
                oc0 = min(p[2] for p in ov_pts)
                oc1 = max(p[2] for p in ov_pts) + 1
                or0 = min(p[3] for p in ov_pts)
                or1 = max(p[3] for p in ov_pts) + 1
                out_w = max(1, oc1 - oc0)
                out_h = max(1, or1 - or0)
                arr = src.read(
                    1,
                    window=Window(min_c, min_r, max_c - min_c, max_r - min_r),
                    out_shape=(out_h, out_w),
                    resampling=rasterio.enums.Resampling.nearest,
                )
                valid_mask = _valid(arr, src.nodata)
                for col, row, oc, orow in ov_pts:
                    iy = min(out_h - 1, orow - or0)
                    ix = min(out_w - 1, oc - oc0)
                    sampled_lookup[(col, row)] = float(arr[iy, ix]) if bool(valid_mask[iy, ix]) else None

    out: list[tuple[bool, float | None]] = []
    for p in pixel_coords:
        if p is None:
            out.append((False, None))
        else:
            out.append((True, sampled_lookup.get(p)))
    return out, used_overview_factor


def _build_coverage_segments(
    samples: list[TerrainSamplePoint],
    dtm_item_id: str | None,
) -> list[CoverageSegment]:
    if not samples:
        return []
    segments: list[CoverageSegment] = []

    def _state(s: TerrainSamplePoint) -> Literal["valid", "nodata", "out_of_coverage"]:
        if not s.in_dtm_bounds:
            return "out_of_coverage"
        return "valid" if s.elevation_m is not None else "nodata"

    cur_state = _state(samples[0])
    cur_start = samples[0].distance_m
    cur_end = samples[0].distance_m
    cur_count = 1
    for s in samples[1:]:
        st = _state(s)
        if st == cur_state:
            cur_end = s.distance_m
            cur_count += 1
        else:
            segments.append(
                CoverageSegment(
                    state=cur_state,
                    start_distance_m=round(cur_start, 2),
                    end_distance_m=round(cur_end, 2),
                    sample_count=cur_count,
                    dtm_item_id=dtm_item_id if cur_state != "out_of_coverage" else None,
                )
            )
            cur_state = st
            cur_start = s.distance_m
            cur_end = s.distance_m
            cur_count = 1
    segments.append(
        CoverageSegment(
            state=cur_state,
            start_distance_m=round(cur_start, 2),
            end_distance_m=round(cur_end, 2),
            sample_count=cur_count,
            dtm_item_id=dtm_item_id if cur_state != "out_of_coverage" else None,
        )
    )
    return segments


def evaluate_leg_samples(
    leg_index: int,
    from_label: str,
    to_label: str,
    distance_m: float,
    bearing_deg: float | None,
    samples: list[TerrainSamplePoint],
    dtm_posting_m: float | None,
    slope_concern_deg: float,
    selected_dtm: LegDtmSelection | None = None,
    geodesic_result: GeodesicCalculationResult | None = None,
) -> LegEvaluation:
    """Evaluate terrain gain, slope, roughness, gaps, and explainable status on one leg."""
    requested = len(samples)
    in_bounds = sum(1 for s in samples if s.in_dtm_bounds)
    valid_list = [s for s in samples if s.elevation_m is not None]
    valid_count = len(valid_list)
    nodata_count = max(0, in_bounds - valid_count)
    out_cov_count = max(0, requested - in_bounds)
    cov_frac = round(valid_count / requested, 4) if requested > 0 else 0.0

    elev_gain = 0.0
    elev_loss = 0.0
    slope_vals: list[float] = []
    steep_cnt = 0

    for idx in range(1, len(samples)):
        prev, curr = samples[idx - 1], samples[idx]
        if prev.elevation_m is None or curr.elevation_m is None:
            continue
        ds = curr.distance_m - prev.distance_m
        if ds <= 0.0:
            continue
        dz = curr.elevation_m - prev.elevation_m
        if dz > 0.0:
            elev_gain += dz
        else:
            elev_loss += abs(dz)
        slope_deg = math.degrees(math.atan2(abs(dz), ds))
        slope_vals.append(slope_deg)
        if slope_deg >= slope_concern_deg:
            steep_cnt += 1

    # Detrended RMS roughness when >=4 valid samples span non-zero distance
    roughness_rms: float | None = None
    if valid_count >= 4 and distance_m > 0:
        xs = np.array([s.distance_m for s in valid_list], dtype=np.float64)
        ys = np.array([s.elevation_m for s in valid_list], dtype=np.float64)
        if float(np.ptp(xs)) > 0:
            slope_fit, intercept = np.polyfit(xs, ys, 1)
            residuals = ys - (slope_fit * xs + intercept)
            roughness_rms = float(np.sqrt(np.mean(np.square(residuals))))

    min_elev = min(s.elevation_m for s in valid_list) if valid_list else None
    max_elev = max(s.elevation_m for s in valid_list) if valid_list else None
    mean_slope = float(sum(slope_vals) / len(slope_vals)) if slope_vals else None
    max_slope = float(max(slope_vals)) if slope_vals else None

    notes: list[str] = []
    if out_cov_count > 0:
        notes.append(f"{out_cov_count}/{requested} route points fall outside DTM coverage bounds.")
    if nodata_count > 0:
        notes.append(f"{nodata_count} in-bounds sample(s) fell on raster NoData and were excluded.")
    if dtm_posting_m is not None and dtm_posting_m > 10.0:
        notes.append(f"Coarse DTM posting ({dtm_posting_m:.1f} m) smooths local scarps and omits sub-pixel boulders.")

    if valid_count == 0:
        classification: RouteClassification = "Not evaluated"
        notes.append("Zero valid elevation pixels along segment; terrain hazard is unverified.")
    elif not slope_vals:
        classification = "Requires additional observation"
        notes.append("Fewer than two adjacent valid samples prevent interval slope computation.")
    elif max_slope is not None and max_slope >= slope_concern_deg:
        classification = "Elevated terrain concern"
        notes.append(f"Measured segment grade peaks at {max_slope:.1f}° (threshold {slope_concern_deg:.1f}°).")
    elif cov_frac < 0.75:
        classification = "Incomplete terrain evidence"
        notes.append(f"Partial DTM coverage ({cov_frac * 100:.0f}% valid) — remaining gaps unverified.")
    else:
        classification = "Evaluated with available terrain data"

    if valid_count == 0:
        leg_evidence: EvidenceCategory = "unavailable"
    elif slope_vals:
        leg_evidence = "derived_terrain_measurement"
    else:
        leg_evidence = "measured_terrain_product"

    calc_method: GeodesicMethod = geodesic_result.actual_method if geodesic_result else "vincenty_mars2000_ellipsoid"
    b_status: BearingStatus = geodesic_result.bearing_status if geodesic_result else (
        "defined_ellipsoidal" if bearing_deg is not None else "undefined_coincident"
    )
    is_converged = geodesic_result.converged if geodesic_result else True
    used_fallback = geodesic_result.fallback_used if geodesic_result else False
    iters_val = geodesic_result.convergence_iterations if geodesic_result else None
    final_bearing = (
        None
        if b_status.startswith("undefined_") or bearing_deg is None
        else round(bearing_deg, 2)
    )

    return LegEvaluation(
        leg_index=leg_index,
        from_label=from_label,
        to_label=to_label,
        distance_m=round(distance_m, 2),
        initial_bearing_deg=final_bearing,
        calculation_method=calc_method,
        bearing_status=b_status,
        converged=is_converged,
        fallback_used=used_fallback,
        iterations=iters_val,
        requested_samples=requested,
        in_bounds_samples=in_bounds,
        valid_samples=valid_count,
        nodata_samples=nodata_count,
        out_of_coverage_samples=out_cov_count,
        coverage_fraction=cov_frac,
        elevation_gain_m=round(elev_gain, 2) if slope_vals else None,
        elevation_loss_m=round(elev_loss, 2) if slope_vals else None,
        min_elevation_m=round(min_elev, 2) if min_elev is not None else None,
        max_elevation_m=round(max_elev, 2) if max_elev is not None else None,
        mean_slope_deg=round(mean_slope, 2) if mean_slope is not None else None,
        max_slope_deg=round(max_slope, 2) if max_slope is not None else None,
        steep_intervals_count=steep_cnt,
        roughness_rms_m=round(roughness_rms, 2) if roughness_rms is not None else None,
        classification=classification,
        uncertainty_notes=notes or ["No coverage gaps detected at requested sample interval."],
        samples=samples,
        selected_dtm=selected_dtm,
        coverage_segments=_build_coverage_segments(samples, selected_dtm.item_id if selected_dtm else None),
        evidence_basis=leg_evidence,
    )


def evaluate_route_from_leg_samples(
    req: RouteEvaluateRequest,
    leg_geometries: list[tuple[float, float | None, list[TerrainSamplePoint]]],
    dtm_meta: dict[str, Any] | None,
    started_perf: float,
    leg_dtms: list[LegDtmSelection | None] | None = None,
    dtm_candidates_evaluated: list[DtmCandidateSummary] | None = None,
    stac_candidate_stats: list[StacCollectionCandidateStats] | None = None,
    dtm_cap_skipped_candidates: list[str] | None = None,
    leg_geodesics: list[GeodesicCalculationResult | None] | None = None,
    convention_summary: CoordinateConventionSummary | None = None,
) -> RouteEvaluateResponse:
    """Assemble full route evaluation, explainable cost breakdown, and EVA estimate."""
    if convention_summary is None:
        _, _, convention_summary = _resolve_route_coordinates_and_summary(req)
    default_posting_m = float(dtm_meta["resolution_m"]) if dtm_meta and dtm_meta.get("resolution_m") else None
    legs: list[LegEvaluation] = []
    for idx, (dist_m, bearing_deg, pts) in enumerate(leg_geometries):
        sel_dtm = leg_dtms[idx] if leg_dtms and idx < len(leg_dtms) else None
        geo_res = leg_geodesics[idx] if leg_geodesics and idx < len(leg_geodesics) else None
        posting_m = sel_dtm.resolution_m if (sel_dtm and sel_dtm.resolution_m is not None) else default_posting_m
        legs.append(
            evaluate_leg_samples(
                leg_index=idx + 1,
                from_label=req.waypoints[idx].label,
                to_label=req.waypoints[idx + 1].label,
                distance_m=dist_m,
                bearing_deg=bearing_deg,
                samples=pts,
                dtm_posting_m=posting_m,
                slope_concern_deg=req.slope_concern_deg,
                selected_dtm=sel_dtm,
                geodesic_result=geo_res,
            )
        )

    total_distance_m = sum(leg.distance_m for leg in legs)
    tot_req = sum(leg.requested_samples for leg in legs)
    tot_valid = sum(leg.valid_samples for leg in legs)
    tot_nodata = sum(leg.nodata_samples for leg in legs)
    tot_ooc = sum(leg.out_of_coverage_samples for leg in legs)
    cov_frac = round(tot_valid / tot_req, 4) if tot_req > 0 else 0.0

    gains = [leg.elevation_gain_m for leg in legs if leg.elevation_gain_m is not None]
    losses = [leg.elevation_loss_m for leg in legs if leg.elevation_loss_m is not None]
    mins = [leg.min_elevation_m for leg in legs if leg.min_elevation_m is not None]
    maxs = [leg.max_elevation_m for leg in legs if leg.max_elevation_m is not None]
    mean_slopes = [leg.mean_slope_deg for leg in legs if leg.mean_slope_deg is not None]
    max_slopes = [leg.max_slope_deg for leg in legs if leg.max_slope_deg is not None]
    roughs = [leg.roughness_rms_m for leg in legs if leg.roughness_rms_m is not None]

    # Determine cross-DTM comparability from actual per-leg DTM metadata.
    distinct_dtms: dict[str, LegDtmSelection] = {}
    for leg in legs:
        if leg.selected_dtm is not None and leg.valid_samples > 0:
            distinct_dtms[leg.selected_dtm.item_id] = leg.selected_dtm

    route_totals_comparable = True
    non_comparable_reason: str | None = None
    if tot_valid == 0:
        route_totals_comparable = False
        non_comparable_reason = (
            "No valid DTM elevation samples exist along the route; route-level elevation "
            "totals and terrain-adjusted effort are unavailable."
        )
    elif len(distinct_dtms) > 1:
        dtm_desc = ", ".join(
            f"{d.item_id} ({d.collection}, {d.resolution_m if d.resolution_m is not None else '?'} m)"
            for d in distinct_dtms.values()
        )
        route_totals_comparable = False
        non_comparable_reason = (
            f"Legs rely on {len(distinct_dtms)} independently controlled DTMs ({dtm_desc}); "
            "strip-specific MOLA control offsets (~100 m horizontal control uncertainty), CRS/datum "
            "differences, or resolution differences prevent demonstrating cross-DTM vertical "
            "comparability. Individual per-leg statistics remain preserved."
        )

    if route_totals_comparable:
        total_gain: float | None = round(sum(gains), 2) if gains else None
        total_loss: float | None = round(sum(losses), 2) if losses else None
        route_min_elev: float | None = min(mins) if mins else None
        route_max_elev: float | None = max(maxs) if maxs else None
        route_mean_slope: float | None = round(sum(mean_slopes) / len(mean_slopes), 2) if mean_slopes else None
        route_max_slope: float | None = round(max(max_slopes), 2) if max_slopes else None
        mean_roughness: float | None = round(sum(roughs) / len(roughs), 2) if roughs else None
    else:
        total_gain = None
        total_loss = None
        route_min_elev = None
        route_max_elev = None
        route_mean_slope = None
        route_max_slope = None
        mean_roughness = None

    statuses = {leg.classification for leg in legs}
    if statuses == {"Not evaluated"}:
        overall: RouteClassification = "Not evaluated"
    elif "Elevated terrain concern" in statuses:
        overall = "Elevated terrain concern"
    elif "Incomplete terrain evidence" in statuses or ("Not evaluated" in statuses and tot_valid > 0):
        overall = "Incomplete terrain evidence"
    elif "Requires additional observation" in statuses:
        overall = "Requires additional observation"
    else:
        overall = "Evaluated with available terrain data"

    distance_km = total_distance_m / 1000.0
    flat_h = distance_km / req.nominal_speed_kmh if req.nominal_speed_kmh > 0 else 0.0

    # Never silently coerce missing or non-comparable slope/gain to zero-valued terrain measurements.
    if tot_valid == 0:
        effort_status: Literal[
            "measured_terrain_adjusted",
            "assumption_flat_geodesic_only",
            "non_comparable_cross_dtm",
        ] = "assumption_flat_geodesic_only"
        slope_imp: float | None = None
        gain_penalty_km: float | None = None
        measured_effort_index: float | None = None
        terrain_adj_h = flat_h
        contingency_h = flat_h * (1.0 + req.reserve_pct / 100.0)
        eva_note = (
            "No valid DTM samples exist: timing uses flat Mars 2000 geodesic distance only "
            "(assumption-based; NOT a measured terrain-adjusted effort estimate)."
        )
    elif not route_totals_comparable or route_mean_slope is None or route_max_slope is None:
        effort_status = "non_comparable_cross_dtm"
        slope_imp = None
        gain_penalty_km = None
        measured_effort_index = None
        terrain_adj_h = flat_h
        contingency_h = flat_h * (1.0 + req.reserve_pct / 100.0)
        eva_note = (
            "Cross-DTM route totals are non-comparable (or insufficient adjacent valid samples): "
            "legacy timing reflects flat geodesic distance + reserve only; inspect individual leg metrics."
        )
    else:
        effort_status = "measured_terrain_adjusted"
        slope_imp = (
            1.0
            + 0.03 * route_mean_slope
            + 0.015 * max(0.0, route_max_slope - req.slope_concern_deg)
        )
        gain_penalty_km = (total_gain or 0.0) * 0.005
        measured_effort_index = round(distance_km * slope_imp + gain_penalty_km, 3)
        terrain_adj_h = (distance_km * slope_imp + gain_penalty_km * 0.5) / req.nominal_speed_kmh
        contingency_h = terrain_adj_h * (1.0 + req.reserve_pct / 100.0)
        eva_note = (
            "Illustrative model combining exact Mars 2000 geodesic distance, measured DTM slope/gain multipliers, and user parameters."
            if cov_frac >= 0.75
            else f"Partial DTM coverage ({cov_frac * 100:.0f}% valid): uncovered segments use flat distance without measured terrain impedance."
        )

    sols = math.ceil(contingency_h / req.eva_shift_hours) if total_distance_m > 0 else 0

    limitations = [
        "Terrain metrics come strictly from bounded USGS DTM pixels where available; uncovered segments are flagged rather than assumed flat.",
        "DTM resolution (~1-20 m) cannot detect sub-pixel boulders, loose sand traps, or regolith bearing strength.",
        "Classification never certifies astronaut survival, mobility safety, or landing clearance.",
        "Policy thresholds (95% coherent HiRISE, 75% per-leg threshold) are deterministic selection rules, not scientific accuracy guarantees.",
    ]
    if non_comparable_reason:
        limitations.append(non_comparable_reason)
    if convention_summary.normalization_warning:
        limitations.append(convention_summary.normalization_warning)
    if stac_candidate_stats:
        for st in stac_candidate_stats:
            if st.truncated:
                limitations.append(
                    f"STAC discovery for {st.collection} was truncated ({st.returned} returned"
                    + (f" of {st.matched} matched" if st.matched is not None else " — total matched unknown")
                    + f"); higher-coverage candidates may exist beyond limit {st.query_limit}."
                )
    if dtm_cap_skipped_candidates:
        limitations.append(
            f"Automatic {MAX_AUTO_DTMS_PER_ROUTE}-COG route cap skipped candidate(s): {', '.join(dtm_cap_skipped_candidates)}."
        )

    transitions: list[DatasetTransition] = []
    for i in range(len(legs) - 1):
        a_sel, b_sel = legs[i].selected_dtm, legs[i + 1].selected_dtm
        a_id = a_sel.item_id if a_sel else None
        b_id = b_sel.item_id if b_sel else None
        if a_id != b_id:
            transitions.append(
                DatasetTransition(
                    between_legs=(legs[i].leg_index, legs[i + 1].leg_index),
                    from_item_id=a_id,
                    from_collection=a_sel.collection if a_sel else None,
                    from_resolution_m=a_sel.resolution_m if a_sel else None,
                    to_item_id=b_id,
                    to_collection=b_sel.collection if b_sel else None,
                    to_resolution_m=b_sel.resolution_m if b_sel else None,
                )
            )

    if transitions:
        limitations.append(
            "Multiple terrain products or uncovered segments meet along this route; per-leg metrics are reported "
            "independently with no interpolation or seamless blending across dataset boundaries."
        )

    scientific_records: list[ScientificEvidenceRecord] = []
    seen_rec_ids: set[str] = set()
    for leg in legs:
        sel = leg.selected_dtm
        if sel is None or sel.item_id in seen_rec_ids:
            continue
        seen_rec_ids.add(sel.item_id)
        scientific_records.append(
            ScientificEvidenceRecord(
                category="derived_terrain_measurement" if leg.evidence_basis == "derived_terrain_measurement" else "measured_terrain_product",
                source=sel.stac_item_url,
                product_or_collection_id=f"{sel.collection}:{sel.item_id}",
                spatial_coverage=f"Route leg intersection (leg {leg.leg_index}: {leg.coverage_fraction * 100:.1f}% sampled valid)",
                resolution=f"~{sel.resolution_m:g} m posting" + (f" ({sel.overview_factor_used}× COG overview)" if sel.overview_factor_used > 1 else "") if sel.resolution_m is not None else "Not declared",
                crs=sel.crs_declared,
                vertical_reference=sel.vertical_reference,
                processing_method="Bounded remote GDAL /vsicurl/ point sampling along Mars 2000 Vincenty geodesic legs; NoData excluded.",
                limitations=list(COLLECTION_LIMITATIONS.get(sel.collection, [])),
                missing_data_state="none" if leg.coverage_fraction >= 0.999 else "partial_or_nodata_gaps",
            )
        )
    if not scientific_records:
        scientific_records.append(
            ScientificEvidenceRecord(
                category="unavailable",
                source="https://stac.astrogeology.usgs.gov/",
                product_or_collection_id=None,
                spatial_coverage="No intersecting HiRISE or CTX DTM asset found for route waypoints",
                processing_method="Bounded STAC spatial intersection search across supported DTM collections.",
                limitations=["Zero elevation pixels available; route hazard and terrain effort remain unverified."],
                missing_data_state="no_intersecting_dtm",
            )
        )

    if tot_valid == 0:
        route_evidence: EvidenceCategory = "unavailable"
    elif any(leg.evidence_basis == "derived_terrain_measurement" for leg in legs):
        route_evidence = "derived_terrain_measurement"
    else:
        route_evidence = "measured_terrain_product"

    dtm_posting_m = default_posting_m
    cost_breakdown = RouteCostBreakdown(
        measured_terrain={
            "total_distance_m": round(total_distance_m, 2),
            "coverage_fraction": cov_frac,
            "requested_samples": tot_req,
            "valid_samples": tot_valid,
            "nodata_samples": tot_nodata,
            "out_of_coverage_samples": tot_ooc,
            "elevation_gain_m": total_gain,
            "elevation_loss_m": total_loss,
            "min_elevation_m": route_min_elev,
            "max_elevation_m": route_max_elev,
            "mean_slope_deg": route_mean_slope,
            "max_slope_deg": route_max_slope,
            "route_totals_comparable": route_totals_comparable,
        },
        derived_terrain={
            "roughness_rms_m": mean_roughness,
            "slope_impedance_multiplier": round(slope_imp, 3) if slope_imp is not None else None,
            "elevation_gain_penalty_km_equiv": round(gain_penalty_km, 3) if gain_penalty_km is not None else None,
            "terrain_effort_index": measured_effort_index,
        },
        user_preferences={
            "nominal_speed_kmh": req.nominal_speed_kmh,
            "slope_concern_deg": req.slope_concern_deg,
            "eva_shift_hours": req.eva_shift_hours,
            "reserve_pct": req.reserve_pct,
            "sample_interval_m": req.sample_interval_m,
        },
        model_assumptions=[
            "Geodesic legs use Mars 2000 IAU biaxial ellipsoid (a=3,396,190 m, b=3,376,200 m).",
            f"Slope intervals evaluate consecutive valid pixel elevations sampled every ~{req.sample_interval_m:g} m.",
            "Effort index = (distance_km * slope_impedance) + (elevation_gain_m * 0.005); uncovered segments receive multiplier=1.0 rather than fabricated slope.",
        ],
        uncertainty={
            "dtm_posting_m": dtm_posting_m,
            "horizontal_control_baseline_m": 100.0,
            "posting_smoothing_note": (
                f"Sampled at ~{req.sample_interval_m:g} m spacing; micro-scarps shorter than {dtm_posting_m or req.sample_interval_m:g} m are attenuated."
            ),
            "incomplete_coverage_warning": (
                None if cov_frac >= 0.9 else f"{(1.0 - cov_frac) * 100:.1f}% of route samples lack valid DTM elevation."
            ),
        },
        unavailable_evidence=[
            "Sub-pixel boulder abundance & sharp fracture edges",
            "Regolith cohesion, sinkage, and bearing strength",
            "Subsurface ice cavities / dust depth",
            "Crew physiological load & wheel slip calibration",
        ],
    )

    return RouteEvaluateResponse(
        route_name=req.route_name,
        overall_classification=overall,
        dtm_used=dtm_meta,
        total_distance_m=round(total_distance_m, 2),
        coverage_fraction=cov_frac,
        legs=legs,
        cost_breakdown=cost_breakdown,
        estimated_eva=EvaEstimate(
            flat_time_h=round(flat_h, 3),
            terrain_adjusted_time_h=round(terrain_adj_h, 3),
            with_contingency_h=round(contingency_h, 3),
            estimated_sols=sols,
            note=eva_note,
        ),
        processing_ms=round((time.perf_counter() - started_perf) * 1000.0, 2),
        processed_at=datetime.now(timezone.utc),
        limitations=limitations,
        dtm_candidates_evaluated=dtm_candidates_evaluated or [],
        stac_candidate_stats=stac_candidate_stats or [],
        dtm_cap_skipped_candidates=dtm_cap_skipped_candidates or [],
        dataset_transitions=transitions,
        route_totals_comparable=route_totals_comparable,
        non_comparable_reason=non_comparable_reason,
        effort_status=effort_status,
        measured_terrain_effort_index=measured_effort_index,
        evidence_basis=route_evidence,
        scientific_records=scientific_records,
        distance_verified_convention=(convention_summary.convention_declaration_status == "explicitly_declared"),
        convention_declaration_status=convention_summary.convention_declaration_status,
        source_convention_provenance=convention_summary.source_convention_provenance,
        source_convention_independently_verified=convention_summary.source_convention_independently_verified,
        coordinate_convention_summary=convention_summary,
    )


def _point_in_ring_lonlat(lon: float, lat: float, ring: list[Any]) -> bool:
    if len(ring) < 4:
        return False
    pts: list[tuple[float, float]] = []
    prev_lon: float | None = None
    for raw in ring:
        if not isinstance(raw, (list, tuple)) or len(raw) < 2:
            continue
        x, y = float(raw[0]), float(raw[1])
        if not (math.isfinite(x) and math.isfinite(y)):
            continue
        if prev_lon is not None:
            while x - prev_lon > 180.0:
                x -= 360.0
            while x - prev_lon < -180.0:
                x += 360.0
        prev_lon = x
        pts.append((x, y))
    if len(pts) < 4:
        return False
    # Align test longitude to ring's unwrapped meridian window
    ring_lons = [p[0] for p in pts]
    min_rl, max_rl = min(ring_lons), max(ring_lons)
    test_lon = lon
    while test_lon < min_rl - 180.0:
        test_lon += 360.0
    while test_lon > max_rl + 180.0:
        test_lon -= 360.0
    inside = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > lat) != (yj > lat):
            x_int = (xj - xi) * (lat - yi) / ((yj - yi) or 1e-18) + xi
            if test_lon < x_int:
                inside = not inside
        j = i
    return inside


def _point_in_stac_feature(lon: float, lat: float, feature: dict[str, Any]) -> bool:
    geom = feature.get("geometry")
    if isinstance(geom, dict):
        gtype = geom.get("type")
        coords = geom.get("coordinates")
        if gtype == "Polygon" and isinstance(coords, list) and coords:
            if _point_in_ring_lonlat(lon, lat, coords[0]):
                if any(_point_in_ring_lonlat(lon, lat, hole) for hole in coords[1:]):
                    return False
                return True
            return False
        if gtype == "MultiPolygon" and isinstance(coords, list) and coords:
            for poly in coords:
                if isinstance(poly, list) and poly and _point_in_ring_lonlat(lon, lat, poly[0]):
                    if not any(_point_in_ring_lonlat(lon, lat, hole) for hole in poly[1:]):
                        return True
            return False

    bbox = feature.get("bbox")
    if isinstance(bbox, list) and len(bbox) == 4 and all(isinstance(v, (int, float)) for v in bbox):
        w, s, e, n = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
        if not (s <= lat <= n):
            return False
        nlon = _normalize_lon_deg(lon)
        nw, ne = _normalize_lon_deg(w), _normalize_lon_deg(e)
        if nw < ne:
            return nw <= nlon <= ne
        return nlon >= nw or nlon <= ne
    return False


def _deterministic_candidate_sort_key(cand: dict[str, Any], coverage_frac: float) -> tuple[int, float, float, str]:
    col_rank = 0 if cand["collection"] == HIRISE_DTM_COLLECTION else 1
    gsd = cand["resolution_m"]
    gsd_key = float(gsd) if isinstance(gsd, (int, float)) and math.isfinite(gsd) else float("inf")
    return (col_rank, -round(coverage_frac, 4), gsd_key, str(cand["item_id"]))


def _select_dtm_candidates_for_route(
    req: RouteEvaluateRequest,
    raw_legs: list[tuple[float, float, list[tuple[float, float, float]]]],
    stac: StacClient,
) -> tuple[
    list[dict[str, Any] | None],
    list[DtmCandidateSummary],
    list[StacCollectionCandidateStats],
    list[str],
]:
    """Deterministically evaluate STAC DTM candidates per leg with coherence and coverage tiers.

    Policy (selection-policy thresholds, NOT scientific accuracy guarantees):
      1. Whole-route coherence: if one HiRISE DTM covers >=95% of EVERY leg, select it for all
         legs to avoid splitting a coherent route over millimetre-scale GSD differences.
      2. Otherwise, per leg select from the first non-empty tier:
           (a) HiRISE with >=75% leg coverage
           (b) CTX with >=75% leg coverage
           (c) Best available partial HiRISE/CTX (>0% leg coverage)
           (d) None (Not evaluated)
      3. Enforce MAX_AUTO_DTMS_PER_ROUTE (2) and explicitly report candidates skipped by the cap.
    """
    col_map = {
        "hirise_dtm": HIRISE_DTM_COLLECTION,
        "mro_hirise_socet_dtms": HIRISE_DTM_COLLECTION,
        "ctx_dtm": CTX_DTM_COLLECTION,
        "mro_ctx_controlled_usgs_dtms": CTX_DTM_COLLECTION,
    }
    target_col = col_map[req.dtm_collection]

    if req.dtm_item_id:
        item = stac.get_item(target_col, req.dtm_item_id)
        if item is None and target_col == HIRISE_DTM_COLLECTION:
            alt = stac.get_item(CTX_DTM_COLLECTION, req.dtm_item_id)
            if alt is not None:
                item = alt
                target_col = CTX_DTM_COLLECTION
        if item is None:
            raise HTTPException(404, f"DTM '{req.dtm_item_id}' not found in STAC collection '{target_col}'")
        asset = find_dtm_asset(to_asset_infos(item.get("assets") or {}), target_col)
        if asset is None:
            raise HTTPException(404, f"Item '{req.dtm_item_id}' has no supported DTM elevation asset")
        props = item.get("properties") or {}
        gsd = props.get("gsd")
        crs_info = crs_from_stac_properties(props)
        per_leg_cov: dict[int, float] = {}
        total_pts = 0
        hit_pts = 0
        for leg_idx, (_, _, pts) in enumerate(raw_legs, start=1):
            hits = sum(1 for _, lat, lon in pts if _point_in_stac_feature(lon, lat, item))
            per_leg_cov[leg_idx] = round(hits / len(pts), 4) if pts else 0.0
            total_pts += len(pts)
            hit_pts += hits
        route_cov = round(hit_pts / total_pts, 4) if total_pts > 0 else 0.0
        meta = {
            "item_id": req.dtm_item_id,
            "collection": target_col,
            "resolution_m": float(gsd) if isinstance(gsd, (int, float)) else None,
            "stac_item_url": stac.item_url(target_col, req.dtm_item_id),
            "asset_url": asset.href,
            "selection_mode": "explicit",
            "crs_declared": crs_info.name if crs_info else None,
            "vertical_reference": "MOLA Mars 2000 equipotential datum (per USGS DTM product control; unverified per-pixel).",
            "footprint_intersection_fraction": route_cov,
            "per_leg_intersection": per_leg_cov,
            "candidate_count_evaluated": 1,
        }
        summary = DtmCandidateSummary(
            item_id=req.dtm_item_id,
            collection=target_col,
            resolution_m=meta["resolution_m"],
            crs_declared=meta["crs_declared"],
            stac_item_url=meta["stac_item_url"],
            route_intersection_fraction=route_cov,
            per_leg_intersection=per_leg_cov,
            selected_for_legs=list(range(1, len(raw_legs) + 1)),
            selection_note="Explicitly selected by caller; not replaced automatically.",
        )
        return [meta for _ in raw_legs], [summary], [], []

    if not req.auto_discover_dtm:
        return [None for _ in raw_legs], [], [], []

    lons = [w.lon_deg for w in req.waypoints]
    lats = [w.lat_deg for w in req.waypoints]
    bbox = [
        max(-180.0, min(lons) - 0.05),
        max(-90.0, min(lats) - 0.05),
        min(180.0, max(lons) + 0.05),
        min(90.0, max(lats) + 0.05),
    ]

    candidates: list[dict[str, Any]] = []
    collection_stats: list[StacCollectionCandidateStats] = []
    seen_ids: set[tuple[str, str]] = set()
    for cid in (HIRISE_DTM_COLLECTION, CTX_DTM_COLLECTION):
        res = stac.search(cid, bbox, MAX_CANDIDATES_PER_COLLECTION)
        features = res.get("features") or []
        returned_count = len(features)
        raw_matched = res.get("numberMatched")
        matched_count = int(raw_matched) if isinstance(raw_matched, int) and not isinstance(raw_matched, bool) else None
        is_truncated = (
            (matched_count is not None and matched_count > returned_count)
            or (matched_count is None and returned_count >= MAX_CANDIDATES_PER_COLLECTION)
        )
        if matched_count is None:
            stat_note = (
                f"Upstream STAC omitted numberMatched; {returned_count} returned "
                f"(limit {MAX_CANDIDATES_PER_COLLECTION})."
            )
        elif is_truncated:
            stat_note = (
                f"Truncated: inspected {returned_count} of {matched_count} upstream STAC items "
                f"(limit {MAX_CANDIDATES_PER_COLLECTION})."
            )
        else:
            stat_note = f"Complete: inspected all {returned_count} of {matched_count} matching items."
        collection_stats.append(
            StacCollectionCandidateStats(
                collection=cid,
                matched=matched_count,
                returned=returned_count,
                truncated=is_truncated,
                query_limit=MAX_CANDIDATES_PER_COLLECTION,
                note=stat_note,
            )
        )
        for feat in features:
            if not isinstance(feat, dict):
                continue
            iid = str(feat.get("id") or "")
            if not iid or (cid, iid) in seen_ids:
                continue
            asset = find_dtm_asset(to_asset_infos(feat.get("assets") or {}), cid)
            if asset is None:
                continue
            seen_ids.add((cid, iid))
            props = feat.get("properties") or {}
            gsd = props.get("gsd")
            crs_info = crs_from_stac_properties(props)
            per_leg_cov = {}
            total_pts = 0
            hit_pts = 0
            for leg_idx, (_, _, pts) in enumerate(raw_legs, start=1):
                hits = sum(1 for _, lat, lon in pts if _point_in_stac_feature(lon, lat, feat))
                per_leg_cov[leg_idx] = round(hits / len(pts), 4) if pts else 0.0
                total_pts += len(pts)
                hit_pts += hits
            route_cov = round(hit_pts / total_pts, 4) if total_pts > 0 else 0.0
            candidates.append(
                {
                    "item_id": iid,
                    "collection": cid,
                    "resolution_m": float(gsd) if isinstance(gsd, (int, float)) else None,
                    "stac_item_url": stac.item_url(cid, iid),
                    "asset_url": asset.href,
                    "crs_declared": crs_info.name if crs_info else None,
                    "vertical_reference": "MOLA Mars 2000 equipotential datum (per USGS DTM product control; unverified per-pixel).",
                    "route_intersection_fraction": route_cov,
                    "per_leg_intersection": per_leg_cov,
                    "candidate_count_evaluated": 0,
                }
            )

    total_cands = len(candidates)
    for c in candidates:
        c["candidate_count_evaluated"] = total_cands

    def _rounded_gsd(cand: dict[str, Any]) -> float:
        g = cand["resolution_m"]
        return round(float(g), 1) if isinstance(g, (int, float)) and math.isfinite(g) else float("inf")

    def _leg_sort_key(cand: dict[str, Any], leg_idx: int) -> tuple[float, float, int, float, str]:
        leg_cov = cand["per_leg_intersection"].get(leg_idx, 0.0)
        col_rank = 0 if cand["collection"] == HIRISE_DTM_COLLECTION else 1
        return (-round(leg_cov, 4), -round(cand["route_intersection_fraction"], 4), col_rank, _rounded_gsd(cand), str(cand["item_id"]))

    leg_assignments: list[dict[str, Any] | None] = [None for _ in raw_legs]
    selected_legs_by_cand: dict[tuple[str, str], list[int]] = {}
    cap_skipped_keys: set[tuple[str, str]] = set()
    cap_skipped_ids: list[str] = []

    # Step 1: Whole-route coherence — one HiRISE covering >=95% of every leg beats splitting legs.
    coherent_hirise = [
        c
        for c in candidates
        if c["collection"] == HIRISE_DTM_COLLECTION
        and c["route_intersection_fraction"] >= COHERENT_HIRISE_MIN_COVERAGE
        and all(c["per_leg_intersection"].get(i, 0.0) >= COHERENT_HIRISE_MIN_COVERAGE for i in range(1, len(raw_legs) + 1))
    ]
    if coherent_hirise and len(raw_legs) > 0:
        coherent_hirise.sort(key=lambda c: (-round(c["route_intersection_fraction"], 4), _rounded_gsd(c), str(c["item_id"])))
        winner = coherent_hirise[0]
        w_key = (winner["collection"], winner["item_id"])
        selected_legs_by_cand[w_key] = list(range(1, len(raw_legs) + 1))
        for leg_idx in range(1, len(raw_legs) + 1):
            leg_assignments[leg_idx - 1] = {
                **winner,
                "selection_mode": "auto_stac_coherent_hirise",
                "footprint_intersection_fraction": winner["per_leg_intersection"][leg_idx],
            }
    else:
        # Step 2: Coverage-aware per-leg selection respecting MAX_AUTO_DTMS_PER_ROUTE cap.
        chosen_keys: set[tuple[str, str]] = set()
        for leg_idx in range(1, len(raw_legs) + 1):
            intersecting = [c for c in candidates if c["per_leg_intersection"].get(leg_idx, 0.0) > 0.0]
            if not intersecting:
                continue
            hi_suitable = [
                c for c in intersecting
                if c["collection"] == HIRISE_DTM_COLLECTION and c["per_leg_intersection"][leg_idx] >= LEG_SUITABLE_MIN_COVERAGE
            ]
            ctx_suitable = [
                c for c in intersecting
                if c["collection"] == CTX_DTM_COLLECTION and c["per_leg_intersection"][leg_idx] >= LEG_SUITABLE_MIN_COVERAGE
            ]
            if hi_suitable:
                tier = sorted(hi_suitable, key=lambda c: _leg_sort_key(c, leg_idx))
                tier_mode = "auto_stac_ranked_hirise"
            elif ctx_suitable:
                tier = sorted(ctx_suitable, key=lambda c: _leg_sort_key(c, leg_idx))
                tier_mode = "auto_stac_ranked_ctx_fallback"
            else:
                tier = sorted(intersecting, key=lambda c: _leg_sort_key(c, leg_idx))
                tier_mode = "auto_stac_partial_fallback"

            top = tier[0]
            top_key = (top["collection"], top["item_id"])
            picked = top
            mode_tag = tier_mode
            if top_key not in chosen_keys and len(chosen_keys) >= MAX_AUTO_DTMS_PER_ROUTE:
                cap_skipped_keys.add(top_key)
                if top["item_id"] not in cap_skipped_ids:
                    cap_skipped_ids.append(top["item_id"])
                reusable = sorted(
                    [c for c in intersecting if (c["collection"], c["item_id"]) in chosen_keys],
                    key=lambda c: _leg_sort_key(c, leg_idx),
                )
                picked = reusable[0] if reusable else None
                if picked is not None:
                    mode_tag = (
                        "auto_stac_ranked_hirise"
                        if picked["collection"] == HIRISE_DTM_COLLECTION
                        and picked["per_leg_intersection"][leg_idx] >= LEG_SUITABLE_MIN_COVERAGE
                        else (
                            "auto_stac_ranked_ctx_fallback"
                            if picked["collection"] == CTX_DTM_COLLECTION
                            and picked["per_leg_intersection"][leg_idx] >= LEG_SUITABLE_MIN_COVERAGE
                            else "auto_stac_partial_fallback"
                        )
                    )

            if picked is None:
                continue
            key = (picked["collection"], picked["item_id"])
            chosen_keys.add(key)
            selected_legs_by_cand.setdefault(key, []).append(leg_idx)
            leg_assignments[leg_idx - 1] = {
                **picked,
                "selection_mode": mode_tag,
                "footprint_intersection_fraction": picked["per_leg_intersection"][leg_idx],
            }

    # Build deterministic sorted candidate summary list.
    candidates.sort(key=lambda c: _deterministic_candidate_sort_key(c, c["route_intersection_fraction"]))
    summaries: list[DtmCandidateSummary] = []
    for c in candidates:
        key = (c["collection"], c["item_id"])
        sel_legs = selected_legs_by_cand.get(key, [])
        is_cap_skipped = key in cap_skipped_keys and not sel_legs
        if sel_legs:
            role = (
                "whole-route coherent HiRISE"
                if coherent_hirise and key == (coherent_hirise[0]["collection"], coherent_hirise[0]["item_id"])
                else ("HiRISE selected" if c["collection"] == HIRISE_DTM_COLLECTION else "CTX coverage fallback (~20 m/px)")
            )
            note = f"Selected for leg(s) {sel_legs} ({role}; {c['route_intersection_fraction'] * 100:.0f}% route intersection)."
        elif is_cap_skipped:
            note = f"Skipped: automatic {MAX_AUTO_DTMS_PER_ROUTE}-COG route opening cap reached."
        elif c["route_intersection_fraction"] == 0.0:
            note = "Excluded: STAC footprint did not intersect any sampled route coordinate."
        else:
            note = "Evaluated but not selected (coherent/higher-coverage candidate selected)."
        summaries.append(
            DtmCandidateSummary(
                item_id=c["item_id"],
                collection=c["collection"],
                resolution_m=c["resolution_m"],
                crs_declared=c["crs_declared"],
                stac_item_url=c["stac_item_url"],
                route_intersection_fraction=c["route_intersection_fraction"],
                per_leg_intersection=c["per_leg_intersection"],
                selected_for_legs=sel_legs,
                skipped_due_to_cap=is_cap_skipped,
                selection_note=note,
            )
        )
    return leg_assignments, summaries, collection_stats, cap_skipped_ids


def evaluate_single_route(
    req: RouteEvaluateRequest,
    stac: StacClient,
    settings: Settings,
) -> RouteEvaluateResponse:
    started = time.perf_counter()

    # Preflight convention resolution & single-pass normalization (before any STAC/COG access)
    calc_coords, is_declared_verified, convention_summary = _resolve_route_coordinates_and_summary(req)

    # Build geodesic legs & sample coordinates
    raw_legs: list[tuple[float, float | None, list[tuple[float, float, float]]]] = []
    leg_geodesics: list[GeodesicCalculationResult] = []
    for i in range(len(req.waypoints) - 1):
        a, b = req.waypoints[i], req.waypoints[i + 1]
        c_lat1, c_lon1 = calc_coords[i]
        c_lat2, c_lon2 = calc_coords[i + 1]
        if is_declared_verified:
            geo = mars_geodesic_solve_from_planetocentric(c_lat1, c_lon1, c_lat2, c_lon2)
        else:
            geo = mars_geodesic_legacy_planetodetic(c_lat1, c_lon1, c_lat2, c_lon2)
        leg_geodesics.append(geo)
        pts = _interpolate_leg_coords(a.lat_deg, a.lon_deg, b.lat_deg, b.lon_deg, geo.distance_m, req.sample_interval_m)
        raw_legs.append((geo.distance_m, geo.initial_bearing_deg, pts))

    try:
        leg_assignments, candidate_summaries, stac_stats, cap_skipped = _select_dtm_candidates_for_route(req, raw_legs, stac)
    except StacUnavailable as exc:
        raise HTTPException(503, f"USGS STAC discovery unavailable during route evaluation: {exc}") from exc

    # Group legs by selected COG asset URL so each distinct raster is opened at most once.
    legs_by_asset: dict[str, list[int]] = {}
    for idx, assign in enumerate(leg_assignments):
        if assign is not None:
            legs_by_asset.setdefault(assign["asset_url"], []).append(idx)

    sampled_by_leg: list[list[tuple[bool, float | None]]] = [
        [(False, None) for _ in pts] for _, _, pts in raw_legs
    ]
    resolved_res_by_asset: dict[str, tuple[float | None, int, str | None]] = {}

    for asset_href, leg_indices in legs_by_asset.items():
        def runner(src: rasterio.io.DatasetReader, _leg_indices: list[int] = leg_indices) -> dict[str, Any]:
            flat_coords: list[tuple[float, float]] = []
            leg_slices: list[tuple[int, slice]] = []
            cursor = 0
            for l_idx in _leg_indices:
                pts = raw_legs[l_idx][2]
                flat_coords.extend((lon, lat) for _, lat, lon in pts)
                leg_slices.append((l_idx, slice(cursor, cursor + len(pts))))
                cursor += len(pts)
            sampled, ov_factor = _sample_points_on_open_raster(src, flat_coords)
            unit = (getattr(src.crs, "linear_units", None) or "").lower() if src.crs else ""
            res_m = float(src.res[0]) if src.crs and src.crs.is_projected and unit in {"metre", "meter", "m"} else None
            return {
                "by_leg": {l_idx: sampled[sl] for l_idx, sl in leg_slices},
                "raster_res_m": res_m * ov_factor if res_m else None,
                "overview_factor": ov_factor,
                "crs_name": src.crs.to_wkt()[:120] if src.crs else None,
            }

        try:
            sampled_out = _open_remote_and_run(asset_href, settings, runner)
        except AssetHostNotAllowed as exc:
            raise HTTPException(502, f"Refusing to sample untrusted DTM host: {exc}") from exc
        except RasterUnavailable as exc:
            raise HTTPException(504 if exc.timeout else 502, f"Remote DTM raster could not be sampled: {exc}") from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

        for l_idx, leg_vals in sampled_out["by_leg"].items():
            sampled_by_leg[l_idx] = leg_vals
        resolved_res_by_asset[asset_href] = (
            float(sampled_out["raster_res_m"]) if sampled_out.get("raster_res_m") else None,
            int(sampled_out.get("overview_factor", 1)),
            sampled_out.get("crs_name"),
        )

    leg_geoms: list[tuple[float, float, list[TerrainSamplePoint]]] = []
    leg_dtm_models: list[LegDtmSelection | None] = []
    primary_dtm_meta: dict[str, Any] | None = None
    for idx, ((dist_m, bearing_deg, pts), assign) in enumerate(zip(raw_legs, leg_assignments)):
        leg_vals = sampled_by_leg[idx]
        sample_models = [
            TerrainSamplePoint(
                distance_m=round(d, 2),
                lat_deg=round(lat, 6),
                lon_deg=round(lon, 6),
                elevation_m=round(elev, 3) if elev is not None else None,
                in_dtm_bounds=in_b,
            )
            for (d, lat, lon), (in_b, elev) in zip(pts, leg_vals)
        ]
        leg_geoms.append((dist_m, bearing_deg, sample_models))
        if assign is None:
            leg_dtm_models.append(None)
            continue
        r_res, ov_factor, crs_wkt = resolved_res_by_asset.get(assign["asset_url"], (None, 1, None))
        eff_res = round(r_res, 3) if r_res is not None else assign.get("resolution_m")
        sel_model = LegDtmSelection(
            item_id=assign["item_id"],
            collection=assign["collection"],
            resolution_m=eff_res,
            overview_factor_used=ov_factor,
            crs_declared=assign.get("crs_declared") or crs_wkt,
            vertical_reference=assign["vertical_reference"],
            stac_item_url=assign["stac_item_url"],
            selection_mode=assign["selection_mode"],
            footprint_intersection_fraction=assign.get("footprint_intersection_fraction"),
            candidate_count_evaluated=assign.get("candidate_count_evaluated", 0),
        )
        leg_dtm_models.append(sel_model)
        if primary_dtm_meta is None:
            primary_dtm_meta = {
                "item_id": assign["item_id"],
                "collection": assign["collection"],
                "resolution_m": eff_res,
                "stac_item_url": assign["stac_item_url"],
                "asset_url": assign["asset_url"],
                "selection_mode": assign["selection_mode"],
                "overview_factor_used": ov_factor,
            }

    return evaluate_route_from_leg_samples(
        req,
        leg_geoms,
        primary_dtm_meta,
        started,
        leg_dtms=leg_dtm_models,
        dtm_candidates_evaluated=candidate_summaries,
        stac_candidate_stats=stac_stats,
        dtm_cap_skipped_candidates=cap_skipped,
        leg_geodesics=leg_geodesics,
        convention_summary=convention_summary,
    )


@router.post("/evaluate", response_model=RouteEvaluateResponse, summary="Evaluate route against real USGS DTM coverage")
def evaluate_route_endpoint(
    body: RouteEvaluateRequest,
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
) -> RouteEvaluateResponse:
    return evaluate_single_route(body, stac, settings)


@router.post("/compare", response_model=RouteCompareResponse, summary="Compare 2 to 4 candidate Marswalk routes transparently")
def compare_routes_endpoint(
    body: RouteCompareRequest,
    stac: StacClient = Depends(get_stac_client),
    settings: Settings = Depends(get_settings),
) -> RouteCompareResponse:
    evaluations = [evaluate_single_route(route_req, stac, settings) for route_req in body.routes]
    rows: list[RouteComparisonRow] = []
    for ev in evaluations:
        notes: list[str] = []
        if not ev.route_totals_comparable and ev.non_comparable_reason:
            notes.append(ev.non_comparable_reason)
        if ev.effort_status == "assumption_flat_geodesic_only":
            notes.append("No valid terrain samples: legacy effort/timing values reflect flat geodesic distance only.")
        if ev.coverage_fraction < 0.75:
            notes.append(f"Incomplete elevation coverage ({ev.coverage_fraction * 100:.0f}%).")
        max_slope = ev.cost_breakdown.measured_terrain.get("max_slope_deg")
        if isinstance(max_slope, (int, float)) and max_slope >= ev.cost_breakdown.user_preferences["slope_concern_deg"]:
            notes.append(f"Peak slope {max_slope:.1f}° reaches elevated terrain concern.")
        if not notes:
            notes.append("Full covered segments remain below user slope concern threshold.")
        legacy_effort = (
            ev.measured_terrain_effort_index
            if ev.measured_terrain_effort_index is not None
            else round(ev.total_distance_m / 1000.0, 3)
        )
        rows.append(
            RouteComparisonRow(
                route_name=ev.route_name,
                overall_classification=ev.overall_classification,
                total_distance_m=ev.total_distance_m,
                coverage_fraction=ev.coverage_fraction,
                elevation_gain_m=ev.cost_breakdown.measured_terrain.get("elevation_gain_m"),
                max_slope_deg=max_slope,
                roughness_rms_m=ev.cost_breakdown.derived_terrain.get("roughness_rms_m"),
                terrain_effort_index=legacy_effort,
                measured_terrain_effort_index=ev.measured_terrain_effort_index,
                effort_status=ev.effort_status,
                route_totals_comparable=ev.route_totals_comparable,
                non_comparable_reason=ev.non_comparable_reason,
                estimated_hours_with_contingency=ev.estimated_eva.with_contingency_h,
                dtm_item_id=ev.dtm_used.get("item_id") if ev.dtm_used else None,
                dtm_collection=ev.dtm_used.get("collection") if ev.dtm_used else None,
                resolution_m=ev.dtm_used.get("resolution_m") if ev.dtm_used else None,
                overview_factor_used=ev.dtm_used.get("overview_factor_used") if ev.dtm_used else None,
                tradeoff_notes=notes,
                distance_verified_convention=ev.distance_verified_convention,
                convention_declaration_status=ev.convention_declaration_status,
                source_convention_provenance=ev.source_convention_provenance,
                source_convention_independently_verified=ev.source_convention_independently_verified,
                coordinate_convention_summary=ev.coordinate_convention_summary,
            )
        )
    return RouteCompareResponse(
        comparisons=rows,
        evaluations=evaluations,
        methodology_note=(
            "Alternative comparisons display raw measured gain/slope, terrain coverage fraction, effort index, "
            "and uncertainty side-by-side without recommending an operational crew path."
        ),
    )
