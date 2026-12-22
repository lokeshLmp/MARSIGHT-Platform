"""Windowed Rasterio processing for registered planetary elevation rasters.

The processing functions contain no HTTP concerns. Slope/aspect use Horn's 3x3
finite difference; edge cells and cells adjacent to NoData are returned invalid.
"""
from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from datetime import datetime, timezone
import math
import struct
import threading
import time
from typing import Any
import zlib

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject, transform, transform_bounds
from rasterio.windows import Window

from .config import Settings
from .dataset_registry import RasterDataset
from .raster_meta import RasterUnavailable, check_asset_url

MAX_WINDOW_CELLS = 65_536
MAX_WINDOW_SIDE = 512
MAX_COG_WINDOW_SIDE = 128
MAX_COG_PROFILE_SAMPLES = 256


def _open(dataset: RasterDataset):
    return rasterio.open(dataset.path)


def _valid(array: np.ndarray, nodata: float | None) -> np.ndarray:
    mask = np.isfinite(array)
    if nodata is not None:
        mask &= array != nodata
    return mask


def raster_metadata(src: rasterio.io.DatasetReader) -> dict[str, Any]:
    return {
        "width": src.width, "height": src.height, "band_count": src.count, "dtype": src.dtypes[0],
        "crs_wkt": src.crs.to_wkt() if src.crs else None,
        "crs_linear_unit": getattr(src.crs, "linear_units", None) if src.crs else None,
        "transform": list(src.transform)[:6], "resolution": [float(x) for x in src.res],
        "nodata": float(src.nodata) if src.nodata is not None else None,
        "bounds": [float(x) for x in src.bounds],
    }


def statistics(dataset: RasterDataset) -> dict[str, Any]:
    """Single-pass bounded memory statistics using mergeable population moments."""
    with _open(dataset) as src:
        count = invalid = 0
        mean = m2 = math.nan
        minimum, maximum = math.inf, -math.inf
        for row in range(0, src.height, 256):
            arr = src.read(1, window=Window(0, row, src.width, min(256, src.height-row)), masked=False)
            values = arr[_valid(arr, src.nodata)].astype(np.float64, copy=False)
            n = int(values.size)
            invalid += arr.size - n
            if not n:
                continue
            chunk_mean = float(values.mean(dtype=np.float64))
            chunk_m2 = float(np.square(values - chunk_mean).sum(dtype=np.float64))
            chunk_min, chunk_max = float(values.min()), float(values.max())
            if count == 0:
                mean, m2 = chunk_mean, chunk_m2
            else:
                delta = chunk_mean - mean
                total = count + n
                m2 += chunk_m2 + delta * delta * count * n / total
                mean += delta * n / total
            count += n
            minimum, maximum = min(minimum, chunk_min), max(maximum, chunk_max)
        if count == 0:
            raise ValueError("Raster contains no valid elevation pixels")
        return {
            "valid_pixels": count, "nodata_pixels": invalid, "minimum": minimum, "maximum": maximum,
            "mean": mean, "population_standard_deviation": math.sqrt(m2 / count), "total_pixels": count + invalid,
            "metadata": raster_metadata(src),
        }


def _derivatives(padded: np.ndarray, valid: np.ndarray, src: rasterio.io.DatasetReader, resolution_m_per_pixel: float):
    # Horn central derivatives in pixel coordinates; all 3x3 cells must be valid.
    z1, z2, z3 = padded[:-2, :-2], padded[:-2, 1:-1], padded[:-2, 2:]
    z4, z6 = padded[1:-1, :-2], padded[1:-1, 2:]
    z7, z8, z9 = padded[2:, :-2], padded[2:, 1:-1], padded[2:, 2:]
    dz_dc = ((z3 + 2*z6 + z9) - (z1 + 2*z4 + z7)) / 8.0
    dz_dr = ((z7 + 2*z8 + z9) - (z1 + 2*z2 + z3)) / 8.0
    v = valid.astype(np.uint8)
    good = sum(v[r:r + v.shape[0]-2, c:c + v.shape[1]-2] for r in range(3) for c in range(3)) == 9
    t = src.transform
    col_len, row_len = math.hypot(t.a, t.d), math.hypot(t.b, t.e)
    if min(col_len, row_len, resolution_m_per_pixel) <= 0:
        raise ValueError("Raster transform or map scale is invalid")
    col_unit = (t.a / col_len, t.d / col_len)
    row_unit = (t.b / row_len, t.e / row_len)
    basis = np.array([col_unit, row_unit], dtype=np.float64)
    if abs(float(np.linalg.det(basis))) < 1e-8:
        raise ValueError("Raster pixel axes do not define a usable local direction basis")
    inverse_basis = np.linalg.inv(basis)
    metric_col, metric_row = dz_dc / resolution_m_per_pixel, dz_dr / resolution_m_per_pixel
    dz_dx = inverse_basis[0, 0]*metric_col + inverse_basis[0, 1]*metric_row
    dz_dy = inverse_basis[1, 0]*metric_col + inverse_basis[1, 1]*metric_row
    with np.errstate(invalid="ignore"):
        slope = np.degrees(np.arctan(np.hypot(dz_dx, dz_dy)))
        aspect = (np.degrees(np.arctan2(-dz_dx, -dz_dy)) + 360.0) % 360.0
    return slope, aspect, good


def analyze_open_window(
    src: rasterio.io.DatasetReader,
    col_off: int,
    row_off: int,
    width: int,
    height: int,
    resolution_m_per_pixel: float,
    sun_azimuth_deg: float = 315.0,
    sun_altitude_deg: float = 45.0,
    max_side: int = MAX_WINDOW_SIDE,
) -> dict[str, Any]:
    if width <= 0 or height <= 0 or width > max_side or height > max_side or width * height > MAX_WINDOW_CELLS:
        raise ValueError(f"Window dimensions must be positive, at most {max_side} per side and {MAX_WINDOW_CELLS} cells total")
    if not (0 <= col_off and 0 <= row_off):
        raise ValueError("Window offsets must be non-negative")
    if not (0 <= sun_azimuth_deg < 360) or not (0 < sun_altitude_deg <= 90):
        raise ValueError("Sun azimuth must be in [0, 360) and altitude in (0, 90]")
    if col_off + width > src.width or row_off + height > src.height:
        raise ValueError("Window extends beyond raster bounds")

    started = time.perf_counter()
    # Include a one-pixel halo for derivatives; no unbounded reads.
    c0, r0 = max(0, col_off - 1), max(0, row_off - 1)
    c1, r1 = min(src.width, col_off + width + 1), min(src.height, row_off + height + 1)
    data = src.read(1, window=Window(c0, r0, c1 - c0, r1 - r0)).astype(np.float64)
    valid = _valid(data, src.nodata)
    inner = data[row_off - r0:row_off - r0 + height, col_off - c0:col_off - c0 + width]
    inner_valid = valid[row_off - r0:row_off - r0 + height, col_off - c0:col_off - c0 + width]
    elevation = np.where(inner_valid, inner, None)
    # Pad missing outer halo with invalid sentinels so raster edges are masked.
    pad = np.full((height + 2, width + 2), np.nan, dtype=np.float64)
    pad_valid = np.zeros((height + 2, width + 2), dtype=bool)
    pr0, pc0 = 1 + r0 - row_off, 1 + c0 - col_off
    pr1, pc1 = pr0 + data.shape[0], pc0 + data.shape[1]
    pad[pr0:pr1, pc0:pc1] = data
    pad_valid[pr0:pr1, pc0:pc1] = valid
    slope, aspect, derivative_valid = _derivatives(pad, pad_valid, src, resolution_m_per_pixel)
    shade = _shade_from_slope_aspect(slope, aspect, sun_azimuth_deg, sun_altitude_deg)
    derivative_valid &= inner_valid
    valid_slopes = slope[derivative_valid]
    if valid_slopes.size > 0:
        slope_distribution = {
            "valid_cells": int(valid_slopes.size),
            "gentle_lt_5_deg": int(np.sum(valid_slopes < 5.0)),
            "moderate_5_to_15_deg": int(np.sum((valid_slopes >= 5.0) & (valid_slopes < 15.0))),
            "steep_15_to_25_deg": int(np.sum((valid_slopes >= 15.0) & (valid_slopes < 25.0))),
            "very_steep_gte_25_deg": int(np.sum(valid_slopes >= 25.0)),
            "mean_slope_deg": float(np.mean(valid_slopes)),
            "max_slope_deg": float(np.max(valid_slopes)),
        }
    else:
        slope_distribution = {
            "valid_cells": 0,
            "gentle_lt_5_deg": 0,
            "moderate_5_to_15_deg": 0,
            "steep_15_to_25_deg": 0,
            "very_steep_gte_25_deg": 0,
            "mean_slope_deg": None,
            "max_slope_deg": None,
        }
    return {
        "elevation": elevation.tolist(),
        "slope_degrees": np.where(derivative_valid, slope, None).tolist(),
        "aspect_degrees_clockwise_from_north": np.where(derivative_valid & (slope > 1e-12), aspect, None).tolist(),
        "hillshade_0_255": np.where(derivative_valid, shade, None).tolist(),
        "slope_distribution": slope_distribution,
        "valid_pixels": int(inner_valid.sum()),
        "nodata_pixels": int(inner.size - inner_valid.sum()),
        "processing_ms": round((time.perf_counter() - started) * 1000.0, 2),
        "metadata": raster_metadata(src),
    }


def analyze_window(dataset: RasterDataset, col_off: int, row_off: int, width: int, height: int,
                   sun_azimuth_deg: float = 315.0, sun_altitude_deg: float = 45.0) -> dict[str, Any]:
    with _open(dataset) as src:
        return analyze_open_window(
            src,
            col_off,
            row_off,
            width,
            height,
            dataset.resolution_m_per_pixel,
            sun_azimuth_deg,
            sun_altitude_deg,
        )


def sample_open_profile(
    src: rasterio.io.DatasetReader,
    start_col: int,
    start_row: int,
    end_col: int,
    end_row: int,
    samples: int = 256,
    max_samples: int = 2048,
) -> dict[str, Any]:
    if samples < 2 or samples > max_samples:
        raise ValueError(f"samples must be between 2 and {max_samples}")
    started = time.perf_counter()
    for col, row in ((start_col, start_row), (end_col, end_row)):
        if not (0 <= col < src.width and 0 <= row < src.height):
            raise ValueError("Profile endpoint is outside raster bounds")
    cols = np.rint(np.linspace(start_col, end_col, samples)).astype(int)
    rows = np.rint(np.linspace(start_row, end_row, samples)).astype(int)
    coords = list(dict.fromkeys((int(c), int(r)) for c, r in zip(cols, rows)))
    if len(coords) > max_samples:
        raise ValueError("Profile request exceeds the sample limit")
    min_c, max_c = min(c for c, _ in coords), max(c for c, _ in coords)
    min_r, max_r = min(r for _, r in coords), max(r for _, r in coords)
    box_w = max_c - min_c + 1
    sampled_values: dict[tuple[int, int], float | None] = {}
    strip_h = max(1, min(256, MAX_WINDOW_CELLS // max(1, box_w)))
    for strip_r0 in range(min_r, max_r + 1, strip_h):
        strip_r1 = min(max_r + 1, strip_r0 + strip_h)
        in_strip = [(c, r) for c, r in coords if strip_r0 <= r < strip_r1]
        if not in_strip:
            continue
        sc0 = min(c for c, _ in in_strip)
        sc1 = max(c for c, _ in in_strip) + 1
        sr0 = min(r for _, r in in_strip)
        sr1 = max(r for _, r in in_strip) + 1
        block = src.read(1, window=Window(sc0, sr0, sc1 - sc0, sr1 - sr0))
        block_valid = _valid(block, src.nodata)
        for c, r in in_strip:
            is_ok = bool(block_valid[r - sr0, c - sc0])
            sampled_values[(c, r)] = float(block[r - sr0, c - sc0]) if is_ok else None

    values = []
    distance = []
    start_x, start_y = src.transform @ (start_col + 0.5, start_row + 0.5)
    for col, row in coords:
        x, y = src.transform @ (col + 0.5, row + 0.5)
        distance.append(float(math.hypot(x - start_x, y - start_y)))
        values.append(sampled_values[(col, row)])

    unit = (getattr(src.crs, "linear_units", None) or "").lower() if src.crs else ""
    distances_m: list[float | None]
    if src.crs and src.crs.is_projected and unit in {"metre", "meter", "m"}:
        distances_m = [float(d) for d in distance]
    else:
        distances_m = [None for _ in distance]

    return {
        "samples": [
            {"column": c, "row": r, "distance_crs_units": d, "distance_m": dm, "elevation": v}
            for (c, r), d, dm, v in zip(coords, distance, distances_m, values)
        ],
        "processing_ms": round((time.perf_counter() - started) * 1000.0, 2),
        "metadata": raster_metadata(src),
    }


def elevation_profile(dataset: RasterDataset, start_col: int, start_row: int, end_col: int, end_row: int,
                      samples: int = 256) -> dict[str, Any]:
    with _open(dataset) as src:
        return sample_open_profile(src, start_col, start_row, end_col, end_row, samples)


def _remote_cog_env(settings: Settings) -> dict[str, str]:
    return {
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
        "GDAL_HTTP_TIMEOUT": str(int(settings.raster_http_timeout)),
        "GDAL_HTTP_CONNECTTIMEOUT": "10",
        "GDAL_HTTP_MULTIRANGE": "NO",
        "GDAL_HTTP_MAX_RETRY": "4",
        "GDAL_HTTP_RETRY_DELAY": "1",
        "VSI_CACHE": "TRUE",
        "VSI_CACHE_SIZE": "16777216",
    }


def _open_remote_and_run(url: str, settings: Settings, callback):
    check_asset_url(url, settings)

    def task():
        try:
            with rasterio.Env(**_remote_cog_env(settings)):
                with rasterio.open("/vsicurl/" + url) as src:
                    if src.count < 1:
                        raise ValueError("Remote COG contains no raster bands")
                    return callback(src)
        except ValueError:
            raise
        except Exception as exc:  # noqa: BLE001
            raise RasterUnavailable(f"Remote COG range read failed ({type(exc).__name__})") from exc

    executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cog-range")
    future = executor.submit(task)
    try:
        return future.result(timeout=settings.raster_total_timeout)
    except FutureTimeout as exc:
        raise RasterUnavailable("Remote COG range read timed out", timeout=True) from exc
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def analyze_remote_cog_window(
    url: str,
    settings: Settings,
    col_off: int,
    row_off: int,
    width: int,
    height: int,
    sun_azimuth_deg: float = 315.0,
    sun_altitude_deg: float = 45.0,
    fallback_resolution_m: float | None = None,
) -> dict[str, Any]:
    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        unit = (getattr(src.crs, "linear_units", None) or "").lower() if src.crs else ""
        if src.crs and src.crs.is_projected and unit in {"metre", "meter", "m"}:
            spacing = float(src.res[0])
        elif fallback_resolution_m and fallback_resolution_m > 0:
            spacing = float(fallback_resolution_m)
        else:
            spacing = float(src.res[0])
        result = analyze_open_window(
            src,
            col_off,
            row_off,
            width,
            height,
            spacing,
            sun_azimuth_deg,
            sun_altitude_deg,
            max_side=MAX_COG_WINDOW_SIDE,
        )
        result["spacing_m_used"] = spacing
        return result

    return _open_remote_and_run(url, settings, runner)


def _geodetic_crs_for(src: rasterio.io.DatasetReader) -> CRS:
    if src.crs is None:
        raise ValueError("Raster has no coordinate reference system for geographic coordinate mapping")
    if hasattr(src.crs, "geodetic_crs") and src.crs.geodetic_crs is not None:
        return src.crs.geodetic_crs
    return CRS.from_proj4("+proj=longlat +R=3396190 +no_defs")


def mars_lonlat_bounds(src: rasterio.io.DatasetReader) -> list[float] | None:
    if src.crs is None:
        return None
    try:
        geo_crs = _geodetic_crs_for(src)
        b = transform_bounds(src.crs, geo_crs, *src.bounds)
        return [float(v) for v in b]
    except Exception:  # noqa: BLE001
        return None


def lonlat_to_pixel(src: rasterio.io.DatasetReader, lon_deg: float, lat_deg: float) -> tuple[int, int]:
    if not (math.isfinite(lon_deg) and math.isfinite(lat_deg)):
        raise ValueError("Geographic coordinates must be finite numbers")
    if not (-180.0 <= lon_deg <= 180.0):
        raise ValueError("lon_deg must be within [-180, 180] (east-positive)")
    if not (-90.0 <= lat_deg <= 90.0):
        raise ValueError("lat_deg must be within [-90, 90]")

    geo_crs = _geodetic_crs_for(src)
    candidates = [lon_deg]
    if lon_deg < 0:
        candidates.append(lon_deg + 360.0)
    elif lon_deg > 0:
        candidates.append(lon_deg - 360.0)

    for cand_lon in candidates:
        xs, ys = transform(geo_crs, src.crs, [cand_lon], [lat_deg])
        if not (math.isfinite(xs[0]) and math.isfinite(ys[0])):
            continue
        row, col = src.index(xs[0], ys[0])
        if 0 <= col < src.width and 0 <= row < src.height:
            return int(col), int(row)

    b = mars_lonlat_bounds(src)
    if b:
        raise ValueError(
            f"Coordinate ({lon_deg:.4f}° E, {lat_deg:.4f}° N) is outside raster bounds "
            f"[{b[0]:.4f}..{b[2]:.4f}° E, {b[1]:.4f}..{b[3]:.4f}° N]"
        )
    raise ValueError(f"Coordinate ({lon_deg:.4f}° E, {lat_deg:.4f}° N) is outside raster bounds")


def _cog_spacing(src: rasterio.io.DatasetReader, fallback_resolution_m: float | None) -> float:
    unit = (getattr(src.crs, "linear_units", None) or "").lower() if src.crs else ""
    if src.crs and src.crs.is_projected and unit in {"metre", "meter", "m"}:
        return float(src.res[0])
    if fallback_resolution_m and fallback_resolution_m > 0:
        return float(fallback_resolution_m)
    return float(src.res[0])


def analyze_remote_cog_window_at(
    url: str,
    settings: Settings,
    lon_deg: float,
    lat_deg: float,
    width: int,
    height: int,
    sun_azimuth_deg: float = 315.0,
    sun_altitude_deg: float = 45.0,
    fallback_resolution_m: float | None = None,
) -> dict[str, Any]:
    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        if width <= 0 or height <= 0 or width > src.width or height > src.height:
            raise ValueError("Requested window exceeds raster dimensions")
        col, row = lonlat_to_pixel(src, lon_deg, lat_deg)
        col_off = max(0, min(src.width - width, col - width // 2))
        row_off = max(0, min(src.height - height, row - height // 2))
        spacing = _cog_spacing(src, fallback_resolution_m)
        result = analyze_open_window(
            src,
            col_off,
            row_off,
            width,
            height,
            spacing,
            sun_azimuth_deg,
            sun_altitude_deg,
            max_side=MAX_COG_WINDOW_SIDE,
        )
        result["col_off"] = col_off
        result["row_off"] = row_off
        result["sampled_col"] = col
        result["sampled_row"] = row
        result["sampled_lon_deg"] = float(lon_deg)
        result["sampled_lat_deg"] = float(lat_deg)
        result["lonlat_bounds"] = mars_lonlat_bounds(src)
        result["spacing_m_used"] = spacing
        return result

    return _open_remote_and_run(url, settings, runner)


def remote_cog_profile_between(
    url: str,
    settings: Settings,
    start_lon_deg: float,
    start_lat_deg: float,
    end_lon_deg: float,
    end_lat_deg: float,
    samples: int = 128,
) -> dict[str, Any]:
    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        start_col, start_row = lonlat_to_pixel(src, start_lon_deg, start_lat_deg)
        end_col, end_row = lonlat_to_pixel(src, end_lon_deg, end_lat_deg)
        result = sample_open_profile(
            src,
            start_col,
            start_row,
            end_col,
            end_row,
            samples,
            max_samples=MAX_COG_PROFILE_SAMPLES,
        )
        result["start_col"] = start_col
        result["start_row"] = start_row
        result["end_col"] = end_col
        result["end_row"] = end_row
        result["lonlat_bounds"] = mars_lonlat_bounds(src)
        return result

    return _open_remote_and_run(url, settings, runner)


def remote_cog_profile(
    url: str,
    settings: Settings,
    start_col: int,
    start_row: int,
    end_col: int,
    end_row: int,
    samples: int = 128,
) -> dict[str, Any]:
    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        return sample_open_profile(
            src,
            start_col,
            start_row,
            end_col,
            end_row,
            samples,
            max_samples=MAX_COG_PROFILE_SAMPLES,
        )

    return _open_remote_and_run(url, settings, runner)


def timestamp() -> datetime:
    return datetime.now(timezone.utc)


MAX_PREVIEW_DIM = 512
_PREVIEW_CACHE_MAX = 24
_PREVIEW_CACHE_TTL_SEC = 1800.0
_preview_cache_lock = threading.Lock()
_preview_cache: OrderedDict[tuple[Any, ...], tuple[float, dict[str, Any]]] = OrderedDict()


def preview_cache_stats() -> dict[str, int]:
    with _preview_cache_lock:
        return {"entries": len(_preview_cache), "max_entries": _PREVIEW_CACHE_MAX}


def encode_rgba_png(rgba: np.ndarray) -> bytes:
    """Encode an (H, W, 4) uint8 array as an RGBA PNG using Python stdlib zlib."""
    if rgba.ndim != 3 or rgba.shape[2] != 4 or rgba.dtype != np.uint8:
        raise ValueError("rgba must be an (H, W, 4) uint8 numpy array")
    height, width, _ = rgba.shape
    raw_rows = b"".join(b"\x00" + rgba[y].tobytes() for y in range(height))
    compressed = zlib.compress(raw_rows, level=6)

    def _chunk(chunk_type: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + chunk_type + data + struct.pack("!I", crc)

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", compressed) + _chunk(b"IEND", b"")


def _shade_from_slope_aspect(
    slope: np.ndarray,
    aspect: np.ndarray,
    sun_azimuth_deg: float,
    sun_altitude_deg: float,
) -> np.ndarray:
    zenith = math.radians(90.0 - sun_altitude_deg)
    azimuth = math.radians(sun_azimuth_deg)
    with np.errstate(invalid="ignore"):
        slope_r, aspect_r = np.radians(slope), np.radians(aspect)
        return 255.0 * np.maximum(
            0.0,
            np.cos(zenith) * np.cos(slope_r) + np.sin(zenith) * np.sin(slope_r) * np.cos(azimuth - aspect_r),
        )


def _compute_preview_layers(
    src: rasterio.io.DatasetReader,
    elev: np.ndarray,
    spacing_m: float,
    sun_azimuth_deg: float,
    sun_altitude_deg: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute uint8 hillshade (0..255) and valid mask using Horn 3x3 derivatives on overview elevations."""
    valid = np.isfinite(elev)
    hs_u8 = np.zeros(elev.shape, dtype=np.uint8)
    if not np.any(valid):
        return hs_u8, valid

    h, w = elev.shape
    if h >= 3 and w >= 3:
        pad = np.full((h + 2, w + 2), np.nan, dtype=np.float64)
        pad_valid = np.zeros((h + 2, w + 2), dtype=bool)
        pad[1:-1, 1:-1] = elev
        pad_valid[1:-1, 1:-1] = valid
        slope, aspect, derivative_valid = _derivatives(pad, pad_valid, src, spacing_m)
        hs = _shade_from_slope_aspect(slope, aspect, sun_azimuth_deg, sun_altitude_deg)
        valid_hs = derivative_valid & valid & np.isfinite(hs)
        if np.any(valid_hs):
            hs_filled = hs.copy()
            missing_border = valid & ~valid_hs
            if np.any(missing_border):
                # Propagate nearest adjacent valid hillshade into valid 1-px border cells (no artificial flat rim)
                hs_work = np.where(valid_hs, hs, np.nan)
                for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
                    still_missing = valid & ~np.isfinite(hs_work)
                    if not np.any(still_missing):
                        break
                    shifted = np.roll(np.roll(hs_work, dr, axis=0), dc, axis=1)
                    if dr == -1:
                        shifted[-1, :] = np.nan
                    elif dr == 1:
                        shifted[0, :] = np.nan
                    if dc == -1:
                        shifted[:, -1] = np.nan
                    elif dc == 1:
                        shifted[:, 0] = np.nan
                    take = still_missing & np.isfinite(shifted)
                    hs_work = np.where(take, shifted, hs_work)
                hs_filled = np.where(np.isfinite(hs_work), hs_work, 145.0)
        else:
            hs_filled = np.where(valid, 145.0, 0.0)
        hs_u8 = np.clip(np.round(hs_filled), 0, 255).astype(np.uint8)
    else:
        hs_u8 = np.where(valid, 145, 0).astype(np.uint8)
    return hs_u8, valid


def render_remote_cog_preview(
    url: str,
    settings: Settings,
    mode: str = "hillshade",
    max_dim: int = 384,
    sun_azimuth_deg: float = 315.0,
    sun_altitude_deg: float = 45.0,
    fallback_resolution_m: float | None = None,
) -> dict[str, Any]:
    """Read a bounded COG overview via /vsicurl/, warp to Mars geographic bounds, and encode RGBA PNG."""
    if mode not in {"hillshade", "elevation_relief"}:
        raise ValueError("Preview mode must be 'hillshade' or 'elevation_relief'")
    clamped_dim = max(64, min(MAX_PREVIEW_DIM, int(max_dim)))
    cache_key = (url, mode, clamped_dim, round(sun_azimuth_deg, 1), round(sun_altitude_deg, 1))
    now = time.monotonic()
    with _preview_cache_lock:
        entry = _preview_cache.get(cache_key)
        if entry is not None:
            expires_at, cached_payload = entry
            if now < expires_at:
                _preview_cache.move_to_end(cache_key)
                return {**cached_payload, "cache_hit": True}
            del _preview_cache[cache_key]

    def runner(src: rasterio.io.DatasetReader) -> dict[str, Any]:
        started = time.perf_counter()
        if src.crs is None:
            raise ValueError("Raster has no CRS for geographic overlay reprojection")
        bounds = mars_lonlat_bounds(src)
        if not bounds or len(bounds) != 4:
            raise ValueError("Could not transform raster bounds into Mars geographic coordinates")
        west, south, east, north = bounds
        if south >= north:
            raise ValueError("Raster geographic latitude bounds are degenerate")
        if west > east:
            raise ValueError(
                "Raster footprint crosses the ±180° antimeridian and cannot be rendered as a single geographic preview rectangle"
            )
        if west == east:
            raise ValueError("Raster geographic bounds are degenerate")

        scale = min(1.0, clamped_dim / max(src.width, src.height))
        read_w = max(8, min(clamped_dim, int(round(src.width * scale))))
        read_h = max(8, min(clamped_dim, int(round(src.height * scale))))

        raw = src.read(1, out_shape=(read_h, read_w), resampling=Resampling.nearest).astype("float32")
        valid_mask = _valid(raw, src.nodata)
        elev = np.where(valid_mask, raw, np.nan).astype("float32")

        native_spacing = _cog_spacing(src, fallback_resolution_m)
        overview_spacing = max(1.0, native_spacing * (src.width / read_w))
        hs_native, _ = _compute_preview_layers(src, elev, overview_spacing, sun_azimuth_deg, sun_altitude_deg)

        mean_lat_rad = math.radians(0.5 * (south + north))
        geo_w_span = max(1e-6, (east - west) * max(0.15, math.cos(mean_lat_rad)))
        geo_h_span = max(1e-6, north - south)
        if geo_w_span >= geo_h_span:
            dst_w = clamped_dim
            dst_h = max(16, min(clamped_dim, int(round(clamped_dim * (geo_h_span / geo_w_span)))))
        else:
            dst_h = clamped_dim
            dst_w = max(16, min(clamped_dim, int(round(clamped_dim * (geo_w_span / geo_h_span)))))

        src_scaled_transform = src.transform @ src.transform.scale(src.width / read_w, src.height / read_h)
        geo_crs = _geodetic_crs_for(src)
        dst_transform = from_bounds(west, south, east, north, dst_w, dst_h)

        # Reproject elevation and metric-space hillshade using nearest sampling so NoData stays crisp
        geo_elev = np.full((dst_h, dst_w), np.nan, dtype="float32")
        reproject(
            source=elev,
            destination=geo_elev,
            src_transform=src_scaled_transform,
            src_crs=src.crs,
            src_nodata=np.nan,
            dst_transform=dst_transform,
            dst_crs=geo_crs,
            dst_nodata=np.nan,
            resampling=Resampling.nearest,
        )

        # Pack hillshade inside 1..255 so 0 remains explicit NoData sentinel during uint8 reproject
        hs_packed = np.where(valid_mask, np.clip(hs_native, 1, 255), 0).astype("uint8")
        geo_hs = np.zeros((dst_h, dst_w), dtype="uint8")
        reproject(
            source=hs_packed,
            destination=geo_hs,
            src_transform=src_scaled_transform,
            src_crs=src.crs,
            src_nodata=0,
            dst_transform=dst_transform,
            dst_crs=geo_crs,
            dst_nodata=0,
            resampling=Resampling.nearest,
        )

        geo_valid = np.isfinite(geo_elev) & (geo_hs > 0)
        rgba = np.zeros((dst_h, dst_w, 4), dtype=np.uint8)
        if np.any(geo_valid):
            lum = geo_hs.astype("float32") / 255.0
            if mode == "elevation_relief":
                vals = geo_elev[geo_valid]
                lo, hi = np.percentile(vals, [2.0, 98.0])
                span = float(hi - lo) if hi > lo else 1.0
                t = np.clip((geo_elev - lo) / span, 0.0, 1.0)
                t = np.where(geo_valid, t, 0.0)
                # Hypsometric ramp: basin blue-slate -> Mars ochre -> bright highland buff
                r = np.where(t < 0.5, 58.0 + (204.0 - 58.0) * (t * 2.0), 204.0 + (242.0 - 204.0) * ((t - 0.5) * 2.0))
                g = np.where(t < 0.5, 92.0 + (118.0 - 92.0) * (t * 2.0), 118.0 + (212.0 - 118.0) * ((t - 0.5) * 2.0))
                b = np.where(t < 0.5, 132.0 + (78.0 - 132.0) * (t * 2.0), 78.0 + (182.0 - 78.0) * ((t - 0.5) * 2.0))
                shade = 0.48 + 0.52 * lum
                rgba[..., 0] = np.clip(np.round(r * shade), 0, 255).astype(np.uint8)
                rgba[..., 1] = np.clip(np.round(g * shade), 0, 255).astype(np.uint8)
                rgba[..., 2] = np.clip(np.round(b * shade), 0, 255).astype(np.uint8)
            else:
                rgba[..., 0] = geo_hs
                rgba[..., 1] = np.clip(np.round(geo_hs * 0.96), 0, 255).astype(np.uint8)
                rgba[..., 2] = np.clip(np.round(geo_hs * 0.91), 0, 255).astype(np.uint8)
            rgba[..., 3] = np.where(geo_valid, 255, 0).astype(np.uint8)

        png_bytes = encode_rgba_png(rgba)
        return {
            "png_bytes": png_bytes,
            "width": dst_w,
            "height": dst_h,
            "lonlat_bounds": [west, south, east, north],
            "overview_resolution_m": round(overview_spacing, 2),
            "valid_pixels": int(np.count_nonzero(geo_valid)),
            "nodata_pixels": int(dst_w * dst_h - np.count_nonzero(geo_valid)),
            "processing_ms": round((time.perf_counter() - started) * 1000.0, 2),
            "cache_hit": False,
        }

    payload = _open_remote_and_run(url, settings, runner)
    with _preview_cache_lock:
        if cache_key in _preview_cache:
            _preview_cache.move_to_end(cache_key)
        _preview_cache[cache_key] = (time.monotonic() + _PREVIEW_CACHE_TTL_SEC, payload)
        while len(_preview_cache) > _PREVIEW_CACHE_MAX:
            _preview_cache.popitem(last=False)
    return payload
