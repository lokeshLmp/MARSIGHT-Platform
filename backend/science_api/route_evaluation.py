"""Explainable, NoData-aware terrain-informed Marswalk route evaluation and comparison."""
from __future__ import annotations

from datetime import datetime, timezone
import math
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator
import rasterio
from rasterio.warp import transform
from rasterio.windows import Window

from .config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION, Settings, get_settings
from .raster_meta import AssetHostNotAllowed, RasterUnavailable
from .routers import get_stac_client
from .services import find_dtm_asset, to_asset_infos
from .stac_client import StacClient, StacUnavailable
from .terrain_processing import _geodetic_crs_for, _open_remote_and_run, _valid

MARS_EQUATORIAL_RADIUS_M = 3_396_190.0
MARS_POLAR_RADIUS_M = 3_376_200.0
MARS_FLATTENING = (MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M) / MARS_EQUATORIAL_RADIUS_M
MARS_MEAN_RADIUS_M = (2.0 * MARS_EQUATORIAL_RADIUS_M + MARS_POLAR_RADIUS_M) / 3.0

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


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RouteWaypointIn(StrictModel):
    label: str = Field(min_length=1, max_length=80)
    lat_deg: float = Field(ge=-90.0, le=90.0)
    lon_deg: float = Field(ge=-180.0, le=180.0)

    @field_validator("lat_deg", "lon_deg")
    @classmethod
    def finite_coord(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Waypoint coordinate values must be finite")
        return value


class RouteEvaluateRequest(StrictModel):
    route_name: str = Field(default="Candidate Marswalk", min_length=1, max_length=120)
    waypoints: list[RouteWaypointIn] = Field(min_length=2, max_length=20)
    dtm_item_id: str | None = Field(default=None, min_length=1, max_length=160, pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$")
    dtm_collection: Literal["hirise_dtm", "ctx_dtm", "mro_hirise_socet_dtms", "mro_ctx_controlled_usgs_dtms"] = "hirise_dtm"
    auto_discover_dtm: bool = True
    sample_interval_m: float = Field(default=75.0, ge=10.0, le=1000.0)
    nominal_speed_kmh: float = Field(default=1.8, ge=0.1, le=20.0)
    slope_concern_deg: float = Field(default=15.0, ge=2.0, le=45.0)
    eva_shift_hours: float = Field(default=6.0, ge=0.5, le=16.0)
    reserve_pct: float = Field(default=25.0, ge=0.0, le=80.0)


class RouteCompareRequest(StrictModel):
    routes: list[RouteEvaluateRequest] = Field(min_length=2, max_length=MAX_COMPARE_ROUTES)


class TerrainSamplePoint(StrictModel):
    distance_m: float
    lat_deg: float
    lon_deg: float
    elevation_m: float | None
    in_dtm_bounds: bool


class LegEvaluation(StrictModel):
    leg_index: int
    from_label: str
    to_label: str
    distance_m: float
    initial_bearing_deg: float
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


class RouteComparisonRow(StrictModel):
    route_name: str
    overall_classification: RouteClassification
    total_distance_m: float
    coverage_fraction: float
    elevation_gain_m: float | None
    max_slope_deg: float | None
    roughness_rms_m: float | None
    terrain_effort_index: float
    estimated_hours_with_contingency: float
    dtm_item_id: str | None
    dtm_collection: str | None = None
    resolution_m: float | None = None
    overview_factor_used: int | None = None
    tradeoff_notes: list[str]


class RouteCompareResponse(StrictModel):
    comparisons: list[RouteComparisonRow]
    evaluations: list[RouteEvaluateResponse]
    methodology_note: str


def _normalize_lon_deg(lon: float) -> float:
    wrapped = ((lon + 180.0) % 360.0 + 360.0) % 360.0 - 180.0
    if wrapped == -180.0 and lon > 0.0:
        return 180.0
    return wrapped


def mars_vincenty_distance_m(lat1_deg: float, lon1_deg: float, lat2_deg: float, lon2_deg: float) -> tuple[float, float]:
    """Return (distance_m, initial_bearing_deg) on Mars 2000 IAU ellipsoid."""
    if not all(math.isfinite(v) for v in (lat1_deg, lon1_deg, lat2_deg, lon2_deg)):
        raise ValueError("Coordinates must be finite numbers")
    if abs(lat1_deg) > 90.0 or abs(lat2_deg) > 90.0:
        raise ValueError("Latitude must lie within [-90, 90]")
    if lat1_deg == lat2_deg and _normalize_lon_deg(lon1_deg) == _normalize_lon_deg(lon2_deg):
        return 0.0, 0.0

    phi1, phi2 = math.radians(lat1_deg), math.radians(lat2_deg)
    dlon = math.radians(_normalize_lon_deg(lon2_deg - lon1_deg))
    u1 = math.atan((1.0 - MARS_FLATTENING) * math.tan(phi1))
    u2 = math.atan((1.0 - MARS_FLATTENING) * math.tan(phi2))
    sin_u1, cos_u1 = math.sin(u1), math.cos(u1)
    sin_u2, cos_u2 = math.sin(u2), math.cos(u2)

    lam = dlon
    sin_sigma = cos_sigma = sigma = sin_alpha = cos_sq_alpha = cos_2sigma_m = 0.0
    for _ in range(100):
        sin_lam, cos_lam = math.sin(lam), math.cos(lam)
        t1 = cos_u2 * sin_lam
        t2 = cos_u1 * sin_u2 - sin_u1 * cos_u2 * cos_lam
        sin_sigma = math.hypot(t1, t2)
        if sin_sigma == 0.0:
            return 0.0, 0.0
        cos_sigma = sin_u1 * sin_u2 + cos_u1 * cos_u2 * cos_lam
        sigma = math.atan2(sin_sigma, cos_sigma)
        sin_alpha = (cos_u1 * cos_u2 * sin_lam) / sin_sigma
        cos_sq_alpha = 1.0 - sin_alpha * sin_alpha
        cos_2sigma_m = cos_sigma - (2.0 * sin_u1 * sin_u2) / cos_sq_alpha if cos_sq_alpha != 0.0 else 0.0
        c = (MARS_FLATTENING / 16.0) * cos_sq_alpha * (4.0 + MARS_FLATTENING * (4.0 - 3.0 * cos_sq_alpha))
        lam_prev = lam
        lam = dlon + (1.0 - c) * MARS_FLATTENING * sin_alpha * (
            sigma + c * sin_sigma * (cos_2sigma_m + c * cos_sigma * (-1.0 + 2.0 * cos_2sigma_m * cos_2sigma_m))
        )
        if abs(lam - lam_prev) <= 1e-12:
            break
    else:
        dphi = phi2 - phi1
        h = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlon / 2.0) ** 2
        central = 2.0 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1.0 - h)))
        y = math.sin(dlon) * math.cos(phi2)
        x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
        return MARS_MEAN_RADIUS_M * central, (math.degrees(math.atan2(y, x)) + 360.0) % 360.0

    u_sq = (
        cos_sq_alpha
        * (MARS_EQUATORIAL_RADIUS_M**2 - MARS_POLAR_RADIUS_M**2)
        / (MARS_POLAR_RADIUS_M**2)
    )
    a = 1.0 + (u_sq / 16384.0) * (4096.0 + u_sq * (-768.0 + u_sq * (320.0 - 175.0 * u_sq)))
    b = (u_sq / 1024.0) * (256.0 + u_sq * (-128.0 + u_sq * (74.0 - 47.0 * u_sq)))
    delta_sigma = b * sin_sigma * (
        cos_2sigma_m
        + (b / 4.0)
        * (
            cos_sigma * (-1.0 + 2.0 * cos_2sigma_m * cos_2sigma_m)
            - (b / 6.0) * cos_2sigma_m * (-3.0 + 4.0 * sin_sigma * sin_sigma) * (-3.0 + 4.0 * cos_2sigma_m * cos_2sigma_m)
        )
    )
    dist = MARS_POLAR_RADIUS_M * a * (sigma - delta_sigma)
    fwd_az = math.atan2(cos_u2 * math.sin(lam), cos_u1 * sin_u2 - sin_u1 * cos_u2 * math.cos(lam))
    return float(dist), float((math.degrees(fwd_az) + 360.0) % 360.0)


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


def evaluate_leg_samples(
    leg_index: int,
    from_label: str,
    to_label: str,
    distance_m: float,
    bearing_deg: float,
    samples: list[TerrainSamplePoint],
    dtm_posting_m: float | None,
    slope_concern_deg: float,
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

    return LegEvaluation(
        leg_index=leg_index,
        from_label=from_label,
        to_label=to_label,
        distance_m=round(distance_m, 2),
        initial_bearing_deg=round(bearing_deg, 2),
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
    )


def evaluate_route_from_leg_samples(
    req: RouteEvaluateRequest,
    leg_geometries: list[tuple[float, float, list[TerrainSamplePoint]]],
    dtm_meta: dict[str, Any] | None,
    started_perf: float,
) -> RouteEvaluateResponse:
    """Assemble full route evaluation, explainable cost breakdown, and EVA estimate."""
    dtm_posting_m = float(dtm_meta["resolution_m"]) if dtm_meta and dtm_meta.get("resolution_m") else None
    legs: list[LegEvaluation] = []
    for idx, (dist_m, bearing_deg, pts) in enumerate(leg_geometries):
        legs.append(
            evaluate_leg_samples(
                leg_index=idx + 1,
                from_label=req.waypoints[idx].label,
                to_label=req.waypoints[idx + 1].label,
                distance_m=dist_m,
                bearing_deg=bearing_deg,
                samples=pts,
                dtm_posting_m=dtm_posting_m,
                slope_concern_deg=req.slope_concern_deg,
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

    total_gain = round(sum(gains), 2) if gains else None
    total_loss = round(sum(losses), 2) if losses else None
    route_mean_slope = round(sum(mean_slopes) / len(mean_slopes), 2) if mean_slopes else None
    route_max_slope = round(max(max_slopes), 2) if max_slopes else None
    mean_roughness = round(sum(roughs) / len(roughs), 2) if roughs else None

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

    slope_imp = (
        1.0
        + 0.03 * (route_mean_slope or 0.0)
        + 0.015 * max(0.0, (route_max_slope or 0.0) - req.slope_concern_deg)
    )
    gain_penalty_km = (total_gain or 0.0) * 0.005
    distance_km = total_distance_m / 1000.0
    effort_index = round(distance_km * slope_imp + gain_penalty_km, 3)

    flat_h = distance_km / req.nominal_speed_kmh if req.nominal_speed_kmh > 0 else 0.0
    terrain_adj_h = (distance_km * slope_imp + gain_penalty_km * 0.5) / req.nominal_speed_kmh
    contingency_h = terrain_adj_h * (1.0 + req.reserve_pct / 100.0)
    sols = math.ceil(contingency_h / req.eva_shift_hours) if total_distance_m > 0 else 0

    eva_note = (
        "Illustrative model combining exact Mars 2000 geodesic distance, measured DTM slope/gain multipliers, and user parameters."
        if cov_frac >= 0.75
        else f"Partial or absent DTM coverage ({cov_frac * 100:.0f}% valid): uncovered segments use flat distance without measured terrain impedance."
    )

    limitations = [
        "Terrain metrics come strictly from bounded USGS DTM pixels where available; uncovered segments are flagged rather than assumed flat.",
        "DTM resolution (~1-20 m) cannot detect sub-pixel boulders, loose sand traps, or regolith bearing strength.",
        "Classification never certifies astronaut survival, mobility safety, or landing clearance.",
    ]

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
            "min_elevation_m": min(mins) if mins else None,
            "max_elevation_m": max(maxs) if maxs else None,
            "mean_slope_deg": route_mean_slope,
            "max_slope_deg": route_max_slope,
        },
        derived_terrain={
            "roughness_rms_m": mean_roughness,
            "slope_impedance_multiplier": round(slope_imp, 3),
            "elevation_gain_penalty_km_equiv": round(gain_penalty_km, 3),
            "terrain_effort_index": effort_index,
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
    )


def _resolve_route_dtm(
    req: RouteEvaluateRequest,
    stac: StacClient,
) -> tuple[dict[str, Any] | None, str | None]:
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
        meta = {
            "item_id": req.dtm_item_id,
            "collection": target_col,
            "resolution_m": float(gsd) if isinstance(gsd, (int, float)) else None,
            "stac_item_url": stac.item_url(target_col, req.dtm_item_id),
            "asset_url": asset.href,
            "selection_mode": "explicit",
        }
        return meta, asset.href

    if not req.auto_discover_dtm:
        return None, None

    lons = [w.lon_deg for w in req.waypoints]
    lats = [w.lat_deg for w in req.waypoints]
    bbox = [max(-180.0, min(lons) - 0.05), max(-90.0, min(lats) - 0.05), min(180.0, max(lons) + 0.05), min(90.0, max(lats) + 0.05)]
    for cid in (HIRISE_DTM_COLLECTION, CTX_DTM_COLLECTION):
        res = stac.search(cid, bbox, 4)
        for feat in res.get("features") or []:
            if not isinstance(feat, dict):
                continue
            iid = str(feat.get("id") or "")
            asset = find_dtm_asset(to_asset_infos(feat.get("assets") or {}), cid)
            if iid and asset is not None:
                props = feat.get("properties") or {}
                gsd = props.get("gsd")
                return {
                    "item_id": iid,
                    "collection": cid,
                    "resolution_m": float(gsd) if isinstance(gsd, (int, float)) else None,
                    "stac_item_url": stac.item_url(cid, iid),
                    "asset_url": asset.href,
                    "selection_mode": "auto_stac_discovery",
                }, asset.href
    return None, None


def evaluate_single_route(
    req: RouteEvaluateRequest,
    stac: StacClient,
    settings: Settings,
) -> RouteEvaluateResponse:
    started = time.perf_counter()
    try:
        dtm_meta, asset_href = _resolve_route_dtm(req, stac)
    except StacUnavailable as exc:
        raise HTTPException(503, f"USGS STAC discovery unavailable during route evaluation: {exc}") from exc

    # Build geodesic legs & sample coordinates
    raw_legs: list[tuple[float, float, list[tuple[float, float, float]]]] = []
    for i in range(len(req.waypoints) - 1):
        a, b = req.waypoints[i], req.waypoints[i + 1]
        dist_m, bearing_deg = mars_vincenty_distance_m(a.lat_deg, a.lon_deg, b.lat_deg, b.lon_deg)
        pts = _interpolate_leg_coords(a.lat_deg, a.lon_deg, b.lat_deg, b.lon_deg, dist_m, req.sample_interval_m)
        raw_legs.append((dist_m, bearing_deg, pts))

    if asset_href is None:
        empty_legs = [
            (
                dist_m,
                bearing_deg,
                [
                    TerrainSamplePoint(
                        distance_m=round(d, 2),
                        lat_deg=round(lat, 6),
                        lon_deg=round(lon, 6),
                        elevation_m=None,
                        in_dtm_bounds=False,
                    )
                    for d, lat, lon in pts
                ],
            )
            for dist_m, bearing_deg, pts in raw_legs
        ]
        return evaluate_route_from_leg_samples(req, empty_legs, None, started)

    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        flat_coords: list[tuple[float, float]] = []
        leg_slices: list[slice] = []
        cursor = 0
        for _, _, pts in raw_legs:
            n = len(pts)
            flat_coords.extend((lon, lat) for _, lat, lon in pts)
            leg_slices.append(slice(cursor, cursor + n))
            cursor += n
        sampled, ov_factor = _sample_points_on_open_raster(src, flat_coords)
        unit = (getattr(src.crs, "linear_units", None) or "").lower() if src.crs else ""
        res_m = float(src.res[0]) if src.crs and src.crs.is_projected and unit in {"metre", "meter", "m"} else None
        return {
            "leg_samples": [sampled[sl] for sl in leg_slices],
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

    if dtm_meta is not None:
        if sampled_out.get("raster_res_m"):
            dtm_meta["resolution_m"] = round(float(sampled_out["raster_res_m"]), 3)
        dtm_meta["overview_factor_used"] = sampled_out.get("overview_factor", 1)

    leg_geoms: list[tuple[float, float, list[TerrainSamplePoint]]] = []
    for (dist_m, bearing_deg, pts), leg_vals in zip(raw_legs, sampled_out["leg_samples"]):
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

    return evaluate_route_from_leg_samples(req, leg_geoms, dtm_meta, started)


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
        if ev.coverage_fraction < 0.75:
            notes.append(f"Incomplete elevation coverage ({ev.coverage_fraction * 100:.0f}%).")
        max_slope = ev.cost_breakdown.measured_terrain.get("max_slope_deg")
        if isinstance(max_slope, (int, float)) and max_slope >= ev.cost_breakdown.user_preferences["slope_concern_deg"]:
            notes.append(f"Peak slope {max_slope:.1f}° reaches elevated terrain concern.")
        if not notes:
            notes.append("Full covered segments remain below user slope concern threshold.")
        rows.append(
            RouteComparisonRow(
                route_name=ev.route_name,
                overall_classification=ev.overall_classification,
                total_distance_m=ev.total_distance_m,
                coverage_fraction=ev.coverage_fraction,
                elevation_gain_m=ev.cost_breakdown.measured_terrain.get("elevation_gain_m"),
                max_slope_deg=max_slope,
                roughness_rms_m=ev.cost_breakdown.derived_terrain.get("roughness_rms_m"),
                terrain_effort_index=ev.cost_breakdown.derived_terrain["terrain_effort_index"],
                estimated_hours_with_contingency=ev.estimated_eva.with_contingency_h,
                dtm_item_id=ev.dtm_used.get("item_id") if ev.dtm_used else None,
                dtm_collection=ev.dtm_used.get("collection") if ev.dtm_used else None,
                resolution_m=ev.dtm_used.get("resolution_m") if ev.dtm_used else None,
                overview_factor_used=ev.dtm_used.get("overview_factor_used") if ev.dtm_used else None,
                tradeoff_notes=notes,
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
