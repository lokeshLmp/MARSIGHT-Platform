"""Deterministic Mars solar time and orbital season calculator (NASA GISS Mars24).

Implements the published NASA GISS Mars24 algorithm:
  - Allison, M. (1997), Geophys. Res. Lett. 24, 1967-1970.
  - Allison, M. & McEwen, M. (2000), Planet. Space Sci. 48, 215-235.
  - NASA GISS Mars24 algorithm revision of 2015-06-30 (Allison 2015 updates to B-1, B-2, C-2).

Source: https://www.giss.nasa.gov/tools/mars24/help/algorithm.html

Longitude convention:
  - Public API accepts and reports planetocentric/planetographic east-positive longitude
    (`lon_east_deg` in [-180, 180]), consistent with MARSIGHT.
  - Internally converts to Mars24's west-positive longitude convention
    (`lambda_west_deg = (-lon_east_deg) % 360.0`) and returns both conventions explicitly.

Scope limitation:
  - Intentionally does NOT calculate Earth-Mars distance or one-way light time because
    that requires a separately validated planetary ephemeris (e.g., JPL DE440 / Horizons).
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import datetime, timedelta, timezone
import math
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from .evidence import EvidenceCategory, ScientificEvidenceRecord

router = APIRouter(prefix="/api/v1/environment", tags=["ephemeris & environment"])

# UTC -> TAI leap-second table: (effective UTC datetime, TAI - UTC seconds).
# Covers IERS Bulletins through 2017-01-01 (no subsequent leap second scheduled as of 2026).
_LEAP_SECONDS: tuple[tuple[datetime, int], ...] = (
    (datetime(1972, 1, 1, tzinfo=timezone.utc), 10),
    (datetime(1972, 7, 1, tzinfo=timezone.utc), 11),
    (datetime(1973, 1, 1, tzinfo=timezone.utc), 12),
    (datetime(1974, 1, 1, tzinfo=timezone.utc), 13),
    (datetime(1975, 1, 1, tzinfo=timezone.utc), 14),
    (datetime(1976, 1, 1, tzinfo=timezone.utc), 15),
    (datetime(1977, 1, 1, tzinfo=timezone.utc), 16),
    (datetime(1978, 1, 1, tzinfo=timezone.utc), 17),
    (datetime(1979, 1, 1, tzinfo=timezone.utc), 18),
    (datetime(1980, 1, 1, tzinfo=timezone.utc), 19),
    (datetime(1981, 7, 1, tzinfo=timezone.utc), 20),
    (datetime(1982, 7, 1, tzinfo=timezone.utc), 21),
    (datetime(1983, 7, 1, tzinfo=timezone.utc), 22),
    (datetime(1985, 7, 1, tzinfo=timezone.utc), 23),
    (datetime(1988, 1, 1, tzinfo=timezone.utc), 24),
    (datetime(1990, 1, 1, tzinfo=timezone.utc), 25),
    (datetime(1991, 1, 1, tzinfo=timezone.utc), 26),
    (datetime(1992, 7, 1, tzinfo=timezone.utc), 27),
    (datetime(1993, 7, 1, tzinfo=timezone.utc), 28),
    (datetime(1994, 7, 1, tzinfo=timezone.utc), 29),
    (datetime(1996, 1, 1, tzinfo=timezone.utc), 30),
    (datetime(1997, 7, 1, tzinfo=timezone.utc), 31),
    (datetime(1999, 1, 1, tzinfo=timezone.utc), 32),
    (datetime(2006, 1, 1, tzinfo=timezone.utc), 33),
    (datetime(2009, 1, 1, tzinfo=timezone.utc), 34),
    (datetime(2012, 7, 1, tzinfo=timezone.utc), 35),
    (datetime(2015, 7, 1, tzinfo=timezone.utc), 36),
    (datetime(2017, 1, 1, tzinfo=timezone.utc), 37),
)

_TT_MINUS_TAI_SEC = 32.184
_JD_UNIX_EPOCH = 2440587.5
_JD_J2000 = 2451545.0
_JD_MARS_EPOCH = 2451549.5
_SOL_IN_EARTH_DAYS = 1.0274912517
_SOL_IN_EARTH_SECONDS = _SOL_IN_EARTH_DAYS * 86400.0
_MSD_EPOCH_OFFSET = 44796.0
_MSD_PRIME_MERIDIAN_CORRECTION = 0.0009626
# Exact match to 5-decimal solar-hour wrapping (5e-6 h / 24 h ≈ 2.0833e-7 sols ≈ 0.0185 Earth s).
_LOCAL_SOL_BOUNDARY_EPS_DAYS = 5.0e-6 / 24.0

# P3-P0.4 fixed-grid illumination and bounded diagnostic refinement constants.
SOL_INTEGRATION_SUBSTEPS = 288
SOL_BASE_GRID_POINTS = SOL_INTEGRATION_SUBSTEPS + 1
SOL_BASE_GRID_STEP_MARS_MINUTES = 1440.0 / SOL_INTEGRATION_SUBSTEPS  # exact 5.0 Mars min
GRAZING_HORIZON_THRESHOLD_DEG = 0.5
MAX_REFINED_EXTREMA = 4
REFINEMENT_SUBINTERVALS_PER_INTERVAL = 16
REFINEMENT_INTERIOR_POINTS_PER_INTERVAL = 15
REFINEMENT_STEP_MARS_SECONDS = (SOL_BASE_GRID_STEP_MARS_MINUTES * 60.0) / REFINEMENT_SUBINTERVALS_PER_INTERVAL  # exact 18.75 Mars s
REFINEMENT_STEP_EARTH_SECONDS = _SOL_IN_EARTH_SECONDS / (SOL_INTEGRATION_SUBSTEPS * REFINEMENT_SUBINTERVALS_PER_INTERVAL)
CLASSIFICATION_BASIS = "fixed_288_substep_grid_unobstructed_ellipsoid"
DURATION_BASIS = "fixed_grid_estimate_unobstructed_ellipsoid"
SAMPLING_LIMITATION_NOTE = (
    "Finite 288-substep base-grid sampling (5 Mars min spacing) and bounded diagnostic refinement "
    "(Option A: up to 4 grouped near-horizon extrema, 16 equal subintervals / 15 new interior "
    "evaluations per flank interval, exact 18.75 Mars s spacing, max 120 additional evaluations) "
    "cannot guarantee detection of arbitrarily short horizon crossings. Boundary candidates at sol "
    "progress 0.0 h and 24.0 h use a one-sided rule and cannot prove a turning point across the "
    "unmodeled sol boundary. All angles assume an unobstructed ellipsoid horizon (local terrain "
    "shadowing is not modeled)."
)

IlluminationRegime = Literal[
    "mixed_diurnal_sampled",
    "always_above_horizon_sampled",
    "always_at_or_below_horizon_sampled",
]
GrazingRefinementStatus = Literal[
    "not_triggered",
    "refined_no_crossing_found",
    "refined_additional_crossing_found",
    "partially_refined_no_crossing_found",
    "partially_refined_additional_crossing_found",
]
SolCurveMode = Literal["from_timestamp", "local_sol"]

# Mars24 Step B-3 perturbers: (amplitude_deg, period_tau, phase_deg)
_PERTURBERS: tuple[tuple[float, float, float], ...] = (
    (0.0071, 2.2353, 49.409),
    (0.0057, 2.7543, 168.173),
    (0.0039, 1.1177, 191.837),
    (0.0037, 15.7866, 21.736),
    (0.0021, 2.1354, 15.704),
    (0.0020, 2.4694, 95.528),
    (0.0018, 32.8493, 49.095),
)

_MARS24_SOURCE_URL = "https://www.giss.nasa.gov/tools/mars24/help/algorithm.html"


def _mod_pos(value: float, modulus: float) -> float:
    return ((value % modulus) + modulus) % modulus


def _round_wrapped(value: float, modulus: float, decimals: int) -> float:
    """Round a periodic value while keeping it strictly inside [0, modulus)."""
    wrapped = _mod_pos(value, modulus)
    rounded = round(wrapped, decimals)
    if rounded >= modulus or rounded == 0.0:
        return 0.0
    return rounded


def _compute_local_sol_number(msd: float, lambda_west_deg: float) -> int:
    """Canonical integer local sol number shared by headers and curve samples."""
    local_msd = msd - lambda_west_deg / 360.0
    return math.floor(local_msd + _LOCAL_SOL_BOUNDARY_EPS_DAYS)


def _normalize_east_lon_deg(lon_east_deg: float) -> float:
    wrapped = _mod_pos(lon_east_deg + 180.0, 360.0) - 180.0
    if wrapped == -180.0 and lon_east_deg > 0.0:
        return 180.0
    return wrapped


def _format_hms(hours: float) -> str:
    wrapped = _mod_pos(hours, 24.0)
    total_sec = int(round(wrapped * 3600.0)) % 86400
    hh = total_sec // 3600
    mm = (total_sec % 3600) // 60
    ss = total_sec % 60
    return f"{hh:02d}:{mm:02d}:{ss:02d}"


def leap_seconds_for_utc(dt_utc: datetime) -> tuple[int, str]:
    """Return (TAI - UTC seconds, assumption note) for a timezone-aware UTC datetime."""
    if dt_utc < _LEAP_SECONDS[0][0]:
        return (
            _LEAP_SECONDS[0][1],
            "Date precedes 1972-01-01; clamped to 10 s UTC-TAI offset (approximate for historical dates).",
        )
    seconds = _LEAP_SECONDS[0][1]
    for effective, value in _LEAP_SECONDS:
        if dt_utc >= effective:
            seconds = value
        else:
            break
    note = (
        f"IERS leap-second offset TAI-UTC={seconds} s; TT-UTC={seconds + _TT_MINUS_TAI_SEC:.3f} s."
        if dt_utc.year <= 2026
        else f"Post-2026 date assumes TAI-UTC={seconds} s (future unscheduled leap seconds are not included)."
    )
    return seconds, note


def _season_label_for_ls(ls_deg: float) -> str:
    ls = _mod_pos(ls_deg, 360.0)
    if ls < 90.0:
        return "Northern Spring / Southern Autumn"
    if ls < 180.0:
        return "Northern Summer / Southern Winter"
    if ls < 270.0:
        return "Northern Autumn / Southern Spring"
    return "Northern Winter / Southern Summer"


class MarsEphemerisResponse(BaseModel):
    """Deterministic NASA GISS Mars24 calculation output with explicit provenance."""

    model_config = ConfigDict(extra="forbid")

    algorithm: str
    evidence_basis: EvidenceCategory = "derived_deterministic_calculation"
    timestamp_utc: str
    julian_date_ut: float
    julian_date_tt: float
    tt_minus_utc_sec: float
    delta_t_j2000_days: float
    mean_anomaly_deg: float
    fictitious_mean_sun_deg: float
    perturbers_pbs_deg: float
    equation_of_center_deg: float
    ls_deg: float = Field(description="Areocentric solar longitude in [0, 360) degrees.")
    season_label: str
    msd: float = Field(description="Continuous Mars Sol Date (Allison & McEwen epoch 1873-12-29).")
    sol_number: int = Field(description="Integer floor of Mars Sol Date.")
    eot_deg: float
    eot_hours: float
    mst_hours: float = Field(description="Mars Coordinated Time / Airy Mean Time at prime meridian [0, 24).")
    mst_hms: str
    lmst_hours: float
    lmst_hms: str
    ltst_hours: float
    ltst_hms: str
    solar_declination_deg: float
    subsolar_lat_deg: float
    subsolar_lon_west_deg: float
    subsolar_lon_east_deg: float
    longitude_input_east_deg: float
    longitude_input_west_deg: float
    latitude_input_deg: float | None = None
    solar_zenith_deg: float | None = None
    solar_elevation_deg: float | None = None
    solar_azimuth_deg: float | None = None
    earth_mars_distance_status: Literal["unavailable_not_computed"] = "unavailable_not_computed"
    earth_mars_light_time_status: Literal["unavailable_not_computed"] = "unavailable_not_computed"
    coordinate_convention: str
    timestamp_assumption: str
    accuracy_note: str
    provenance: ScientificEvidenceRecord


def _format_utc_iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S") + (f".{dt.microsecond // 1000:03d}Z" if dt.microsecond else "Z")


def _normalize_dt_to_utc_ms(dt_utc: datetime) -> datetime:
    if dt_utc.tzinfo is None:
        dt = dt_utc.replace(tzinfo=timezone.utc)
    else:
        dt = dt_utc.astimezone(timezone.utc)
    whole_ms = int(round(dt.microsecond / 1000.0))
    if whole_ms >= 1000:
        return dt.replace(microsecond=0) + timedelta(seconds=1)
    return dt.replace(microsecond=whole_ms * 1000)


def _elevation_sign(elev_deg: float) -> Literal["positive", "non_positive"]:
    """Exact sign convention: 0.0° is treated as non-positive (at or below horizon)."""
    return "positive" if elev_deg > 0.0 else "non_positive"


def is_near_horizon_extremum(elevations: Sequence[float], j: int) -> bool:
    """Return True iff index j qualifies as a candidate grazing-horizon extremum.

    - Interior indices (0 < j < n-1): require BOTH immediate neighbors to share
      the same sign as e[j], abs(e[j]) <= 0.5°, and abs(e[j]) <= abs(neighbor)
      on both sides. Ordinary sunrise/sunset adjacent samples never qualify.
    - Boundary indices (j == 0 or j == n-1): one-sided rule against the single
      in-window neighbor (conservative; cannot prove a turning point across the
      unmodeled sol boundary).
    """
    n = len(elevations)
    if n < 2 or j < 0 or j >= n:
        return False
    e_j = elevations[j]
    if abs(e_j) > GRAZING_HORIZON_THRESHOLD_DEG:
        return False
    s_j = _elevation_sign(e_j)

    if 0 < j < n - 1:
        e_prev = elevations[j - 1]
        e_next = elevations[j + 1]
        return (
            _elevation_sign(e_prev) == s_j
            and _elevation_sign(e_next) == s_j
            and abs(e_j) <= abs(e_prev)
            and abs(e_j) <= abs(e_next)
        )

    neighbor = elevations[1] if j == 0 else elevations[n - 2]
    return _elevation_sign(neighbor) == s_j and abs(e_j) <= abs(neighbor)


def group_grazing_extrema(elevations: Sequence[float]) -> list[dict[str, int | float | str]]:
    """Group contiguous same-sign qualifying indices into single candidate extrema.

    Representative index inside run [a, b] is chosen strictly from indices attaining
    min(abs(e[i])) within [a, b], breaking ties by distance to run center (a+b)/2,
    then lower index.
    """
    n = len(elevations)
    qualifying = [j for j in range(n) if is_near_horizon_extremum(elevations, j)]
    if not qualifying:
        return []

    runs: list[tuple[int, int]] = []
    start = qualifying[0]
    prev = qualifying[0]
    for idx in qualifying[1:]:
        if idx == prev + 1 and _elevation_sign(elevations[idx]) == _elevation_sign(elevations[prev]):
            prev = idx
        else:
            runs.append((start, prev))
            start = idx
            prev = idx
    runs.append((start, prev))

    grouped: list[dict[str, int | float | str]] = []
    for a, b in runs:
        min_abs = min(abs(elevations[i]) for i in range(a, b + 1))
        attaining = [i for i in range(a, b + 1) if abs(elevations[i]) == min_abs]
        center = (a + b) / 2.0
        rep = min(attaining, key=lambda i: (abs(i - center), i))
        grouped.append(
            {
                "start_idx": a,
                "end_idx": b,
                "rep_idx": rep,
                "abs_elev_deg": abs(elevations[rep]),
                "sign": _elevation_sign(elevations[rep]),
            }
        )
    grouped.sort(key=lambda item: (float(item["abs_elev_deg"]), int(item["rep_idx"])))
    return grouped


def compute_fixed_grid_sunlit_hours(elevations: Sequence[float]) -> tuple[float, int]:
    """Integrate estimated time with Sun above ellipsoid (Mars hours) and zero crossings.

    Uses linear 0° crossing interpolation with e == 0° treated as non-positive.
    Rounded to 2 decimals; completely independent of display sample count and
    diagnostic refinement.
    """
    n_intervals = len(elevations) - 1
    if n_intervals <= 0:
        return 0.0, 0
    step_hours = 24.0 / n_intervals
    total_hours = 0.0
    crossings = 0
    for j in range(n_intervals):
        e0 = elevations[j]
        e1 = elevations[j + 1]
        s0 = e0 > 0.0
        s1 = e1 > 0.0
        if s0 and s1:
            total_hours += step_hours
        elif not s0 and not s1:
            continue
        elif not s0 and s1:
            crossings += 1
            frac = (0.0 - e0) / (e1 - e0)
            total_hours += (1.0 - frac) * step_hours
        else:
            crossings += 1
            frac = e0 / (e0 - e1)
            total_hours += frac * step_hours
    return round(total_hours, 2), crossings


def classify_sampled_illumination(elevations: Sequence[float]) -> IlluminationRegime:
    has_pos = any(e > 0.0 for e in elevations)
    has_non_pos = any(e <= 0.0 for e in elevations)
    if has_pos and has_non_pos:
        return "mixed_diurnal_sampled"
    if has_pos:
        return "always_above_horizon_sampled"
    return "always_at_or_below_horizon_sampled"


def analyze_sol_elevation_grid(
    base_times: Sequence[datetime],
    base_elevations: Sequence[float],
    eval_elevation_fn: Callable[[datetime], float],
) -> dict[str, object]:
    """Analyze a fixed 289-point sol elevation grid and run bounded Option A refinement.

    Diagnostic refinement evaluates strictly 15 new interior timestamps per unique
    flanking interval (16 equal subintervals; exact 18.75 Mars s spacing), reusing
    both base-grid endpoints without re-evaluation. It NEVER alters the fixed-grid
    duration estimate or illumination classification.
    """
    if len(base_times) != len(base_elevations):
        raise ValueError("base_times and base_elevations must have identical length")
    n = len(base_elevations)
    if n != SOL_BASE_GRID_POINTS:
        raise ValueError(f"Expected {SOL_BASE_GRID_POINTS} base-grid points, got {n}")

    regime = classify_sampled_illumination(base_elevations)
    sunlit_hours, base_crossings = compute_fixed_grid_sunlit_hours(base_elevations)
    grouped = group_grazing_extrema(base_elevations)
    total_extrema = len(grouped)
    selected = grouped[:MAX_REFINED_EXTREMA]
    refined_extrema_count = len(selected)
    unrefined_extrema_count = total_extrema - refined_extrema_count
    truncated = unrefined_extrema_count > 0

    boundary_indices: list[int] = []
    for item in grouped:
        if int(item["start_idx"]) == 0 and 0 not in boundary_indices:
            boundary_indices.append(0)
        if int(item["end_idx"]) == n - 1 and (n - 1) not in boundary_indices:
            boundary_indices.append(n - 1)

    unique_intervals: list[tuple[int, int]] = []
    seen_intervals: set[tuple[int, int]] = set()
    for item in selected:
        a = int(item["start_idx"])
        b = int(item["end_idx"])
        run_sign = str(item["sign"])
        if a > 0 and _elevation_sign(base_elevations[a - 1]) == run_sign:
            key = (a - 1, a)
            if key not in seen_intervals:
                seen_intervals.add(key)
                unique_intervals.append(key)
        if b < n - 1 and _elevation_sign(base_elevations[b + 1]) == run_sign:
            key = (b, b + 1)
            if key not in seen_intervals:
                seen_intervals.add(key)
                unique_intervals.append(key)

    additional_evaluations = 0
    additional_crossing_found = False
    for left_idx, right_idx in unique_intervals:
        t0 = base_times[left_idx]
        t1 = base_times[right_idx]
        span_sec = (t1 - t0).total_seconds()
        prev_elev = base_elevations[left_idx]
        for k in range(1, REFINEMENT_SUBINTERVALS_PER_INTERVAL):
            frac = k / float(REFINEMENT_SUBINTERVALS_PER_INTERVAL)
            t_mid = t0 + timedelta(seconds=frac * span_sec)
            mid_elev = eval_elevation_fn(t_mid)
            additional_evaluations += 1
            if _elevation_sign(mid_elev) != _elevation_sign(prev_elev):
                additional_crossing_found = True
            prev_elev = mid_elev
        if _elevation_sign(base_elevations[right_idx]) != _elevation_sign(prev_elev):
            additional_crossing_found = True

    if total_extrema == 0:
        refinement_status: GrazingRefinementStatus = "not_triggered"
        refinement_note = (
            f"No near-horizon extrema detected (<={GRAZING_HORIZON_THRESHOLD_DEG}° heuristic); "
            "diagnostic refinement was not triggered."
        )
    elif len(unique_intervals) == 0:
        refinement_status = (
            "partially_refined_no_crossing_found"
            if truncated
            else "refined_no_crossing_found"
        )
        refinement_note = (
            f"Near-horizon candidate(s) detected ({total_extrema}), but 0 eligible flanking intervals "
            "were available for subdivision (0 additional Mars24 evaluations executed — no interval "
            "refinement was performed)."
        )
    elif truncated:
        refinement_status = (
            "partially_refined_additional_crossing_found"
            if additional_crossing_found
            else "partially_refined_no_crossing_found"
        )
        refinement_note = (
            f"Diagnostic refinement truncated by {MAX_REFINED_EXTREMA}-extrema cap: "
            f"{refined_extrema_count}/{total_extrema} extrema refined across {len(unique_intervals)} "
            f"unique flank interval(s) ({unrefined_extrema_count} unrefined; "
            f"{additional_evaluations} additional evaluations) — not complete."
        )
    else:
        refinement_status = (
            "refined_additional_crossing_found"
            if additional_crossing_found
            else "refined_no_crossing_found"
        )
        extremum_word = "extremum" if total_extrema == 1 else "extrema"
        refinement_note = (
            f"Refined {total_extrema} grouped near-horizon {extremum_word} across "
            f"{len(unique_intervals)} unique flank interval(s) ({additional_evaluations} "
            f"additional evaluations @ {REFINEMENT_STEP_MARS_SECONDS} Mars s spacing)."
        )

    return {
        "illumination_regime": regime,
        "classification_basis": CLASSIFICATION_BASIS,
        "estimated_sun_above_ellipsoid_mars_hours": sunlit_hours,
        "duration_basis": DURATION_BASIS,
        "base_grid_substeps": SOL_INTEGRATION_SUBSTEPS,
        "base_grid_point_count": SOL_BASE_GRID_POINTS,
        "base_grid_step_mars_minutes": SOL_BASE_GRID_STEP_MARS_MINUTES,
        "base_grid_crossing_count": base_crossings,
        "grazing_horizon_risk": total_extrema > 0,
        "grazing_horizon_threshold_deg": GRAZING_HORIZON_THRESHOLD_DEG,
        "grazing_extremum_count": total_extrema,
        "grazing_refined_extremum_count": refined_extrema_count,
        "grazing_unrefined_extremum_count": unrefined_extrema_count,
        "grazing_refinement_truncated": truncated,
        "grazing_refined_interval_count": len(unique_intervals),
        "grazing_additional_evaluations": additional_evaluations,
        "grazing_refinement_status": refinement_status,
        "grazing_refinement_note": refinement_note,
        "grazing_boundary_candidate_indices": boundary_indices,
        "refinement_subintervals_per_interval": REFINEMENT_SUBINTERVALS_PER_INTERVAL,
        "refinement_interior_points_per_interval": REFINEMENT_INTERIOR_POINTS_PER_INTERVAL,
        "refinement_step_mars_seconds": REFINEMENT_STEP_MARS_SECONDS,
        "refinement_step_earth_seconds": round(REFINEMENT_STEP_EARTH_SECONDS, 9),
        "sampling_limitation_note": SAMPLING_LIMITATION_NOTE,
    }


def _compute_mars24_core(
    dt_utc: datetime | None = None,
    lon_east_deg: float = 0.0,
    lat_deg: float | None = None,
) -> dict[str, object]:
    if dt_utc is None:
        dt = datetime.now(timezone.utc)
    elif dt_utc.tzinfo is None:
        dt = dt_utc.replace(tzinfo=timezone.utc)
    else:
        dt = dt_utc.astimezone(timezone.utc)

    if not math.isfinite(lon_east_deg):
        raise ValueError("lon_east_deg must be finite")
    if lat_deg is not None and (not math.isfinite(lat_deg) or abs(lat_deg) > 90.0):
        raise ValueError("lat_deg must be finite and within [-90, 90]")

    lon_east = _normalize_east_lon_deg(lon_east_deg)
    # Mars24 longitude Lambda is degrees West positive [0, 360).
    lambda_west = _mod_pos(-lon_east, 360.0)

    # Step A: UTC -> JD_UT -> JD_TT -> delta_t_J2000
    unix_sec = dt.timestamp()
    jd_ut = _JD_UNIX_EPOCH + unix_sec / 86400.0
    leap_sec, leap_note = leap_seconds_for_utc(dt)
    tt_minus_utc = leap_sec + _TT_MINUS_TAI_SEC
    jd_tt = jd_ut + tt_minus_utc / 86400.0
    dt_j2000 = jd_tt - _JD_J2000

    # Step B: Mars orbital parameters (2015 Allison revision)
    m_deg = _mod_pos(19.3871 + 0.52402073 * dt_j2000, 360.0)
    alpha_fms_deg = _mod_pos(270.3871 + 0.524038496 * dt_j2000, 360.0)
    pbs_deg = sum(
        amp * math.cos(math.radians((0.985626 * dt_j2000 / tau) + phase))
        for amp, tau, phase in _PERTURBERS
    )
    m_rad = math.radians(m_deg)
    eq_center_deg = (
        (10.691 + 3.0e-7 * dt_j2000) * math.sin(m_rad)
        + 0.623 * math.sin(2.0 * m_rad)
        + 0.050 * math.sin(3.0 * m_rad)
        + 0.005 * math.sin(4.0 * m_rad)
        + 0.0005 * math.sin(5.0 * m_rad)
        + pbs_deg
    )
    ls_deg = _mod_pos(alpha_fms_deg + eq_center_deg, 360.0)

    # Step C: Mars time (MSD, EOT, MST/MTC, LMST, LTST, subsolar longitude)
    ls_rad = math.radians(ls_deg)
    eot_deg = (
        2.861 * math.sin(2.0 * ls_rad)
        - 0.071 * math.sin(4.0 * ls_rad)
        + 0.002 * math.sin(6.0 * ls_rad)
        - eq_center_deg
    )
    eot_hours = eot_deg / 15.0
    msd = ((jd_tt - _JD_MARS_EPOCH) / _SOL_IN_EARTH_DAYS) + _MSD_EPOCH_OFFSET - _MSD_PRIME_MERIDIAN_CORRECTION
    sol_number = math.floor(msd)
    mst_hours = _mod_pos(24.0 * msd, 24.0)
    lmst_hours = _mod_pos(mst_hours - lambda_west / 15.0, 24.0)
    ltst_hours = _mod_pos(lmst_hours + eot_hours, 24.0)
    subsolar_lon_west_deg = _mod_pos(mst_hours * 15.0 + eot_deg + 180.0, 360.0)
    subsolar_lon_east_deg = _normalize_east_lon_deg(-subsolar_lon_west_deg)

    # Step D-1: Solar declination (planetographic, A1997 eq. 5)
    solar_decl_deg = math.degrees(math.asin(max(-1.0, min(1.0, 0.42565 * math.sin(ls_rad))))) + 0.25 * math.sin(ls_rad)

    solar_zenith_deg: float | None = None
    solar_elevation_deg: float | None = None
    solar_azimuth_deg: float | None = None
    if lat_deg is not None:
        phi = math.radians(lat_deg)
        dec = math.radians(solar_decl_deg)
        hour_angle = math.radians(lambda_west - subsolar_lon_west_deg)
        cos_z = max(-1.0, min(1.0, math.sin(dec) * math.sin(phi) + math.cos(dec) * math.cos(phi) * math.cos(hour_angle)))
        solar_zenith_deg = math.degrees(math.acos(cos_z))
        solar_elevation_deg = 90.0 - solar_zenith_deg
        denom = math.cos(phi) * math.tan(dec) - math.sin(phi) * math.cos(hour_angle)
        solar_azimuth_deg = _mod_pos(math.degrees(math.atan2(math.sin(hour_angle), denom)), 360.0)

    return {
        "dt": dt,
        "ts_iso": _format_utc_iso(dt),
        "lon_east": lon_east,
        "lambda_west": lambda_west,
        "lat_deg": lat_deg,
        "jd_ut": jd_ut,
        "jd_tt": jd_tt,
        "tt_minus_utc": tt_minus_utc,
        "dt_j2000": dt_j2000,
        "leap_note": leap_note,
        "m_deg": m_deg,
        "alpha_fms_deg": alpha_fms_deg,
        "pbs_deg": pbs_deg,
        "eq_center_deg": eq_center_deg,
        "ls_deg": ls_deg,
        "eot_deg": eot_deg,
        "eot_hours": eot_hours,
        "msd": msd,
        "sol_number": sol_number,
        "mst_hours": mst_hours,
        "lmst_hours": lmst_hours,
        "ltst_hours": ltst_hours,
        "subsolar_lon_west_deg": subsolar_lon_west_deg,
        "subsolar_lon_east_deg": subsolar_lon_east_deg,
        "solar_decl_deg": solar_decl_deg,
        "solar_zenith_deg": solar_zenith_deg,
        "solar_elevation_deg": solar_elevation_deg,
        "solar_azimuth_deg": solar_azimuth_deg,
    }


def compute_mars24_ephemeris(
    dt_utc: datetime | None = None,
    lon_east_deg: float = 0.0,
    lat_deg: float | None = None,
) -> MarsEphemerisResponse:
    """Compute Mars solar time, Ls, MSD, declination, and subsolar coordinates via Mars24."""
    core = _compute_mars24_core(dt_utc=dt_utc, lon_east_deg=lon_east_deg, lat_deg=lat_deg)
    ts_iso = str(core["ts_iso"])
    leap_note = str(core["leap_note"])
    lon_east = float(core["lon_east"])
    lambda_west = float(core["lambda_west"])
    jd_ut = float(core["jd_ut"])
    jd_tt = float(core["jd_tt"])
    tt_minus_utc = float(core["tt_minus_utc"])
    dt_j2000 = float(core["dt_j2000"])
    m_deg = float(core["m_deg"])
    alpha_fms_deg = float(core["alpha_fms_deg"])
    pbs_deg = float(core["pbs_deg"])
    eq_center_deg = float(core["eq_center_deg"])
    ls_deg = float(core["ls_deg"])
    eot_deg = float(core["eot_deg"])
    eot_hours = float(core["eot_hours"])
    msd = float(core["msd"])
    sol_number = int(core["sol_number"])
    mst_hours = float(core["mst_hours"])
    lmst_hours = float(core["lmst_hours"])
    ltst_hours = float(core["ltst_hours"])
    subsolar_lon_west_deg = float(core["subsolar_lon_west_deg"])
    subsolar_lon_east_deg = float(core["subsolar_lon_east_deg"])
    solar_decl_deg = float(core["solar_decl_deg"])
    solar_zenith_deg = core["solar_zenith_deg"]
    solar_elevation_deg = core["solar_elevation_deg"]
    solar_azimuth_deg = core["solar_azimuth_deg"]
    provenance = ScientificEvidenceRecord(
        category="derived_deterministic_calculation",
        source=_MARS24_SOURCE_URL,
        product_or_collection_id="NASA-GISS-Mars24-AM2000-rev2015",
        spatial_coverage="Global Mars surface (planetographic declination convention)",
        resolution="Analytic ephemeris (~0.01° Ls / few-second solar time accuracy per Allison & McEwen 2000)",
        date_value=ts_iso,
        date_verified=True,
        crs="Mars IAU 2000 Prime Meridian (Airy-0); returns both East-positive and Mars24 West-positive longitudes",
        vertical_reference="Not applicable (celestial solar geometry; ignores local horizon/terrain shadowing)",
        processing_method=(
            "Deterministic analytic evaluation of NASA GISS Mars24 equations A-1..A-6, B-1..B-5, C-1..C-5, D-1"
            + (", D-5..D-6" if lat_deg is not None else "")
            + "."
        ),
        limitations=[
            "Analytic approximation valid to roughly 0.01° in Ls and a few seconds in solar time near 2000-2100.",
            "Solar elevation/azimuth assume an unobstructed ellipsoid horizon (do not include crater rims or scarps).",
            "Earth-Mars distance and one-way light time are intentionally omitted pending a validated planetary ephemeris (e.g., JPL DE440).",
            "Declination uses planetographic latitude formula per Mars24 D-1; small offset vs planetocentric latitude occurs at mid-latitudes.",
            leap_note,
        ],
        missing_data_state="earth_mars_distance_and_light_time_not_computed",
    )

    return MarsEphemerisResponse(
        algorithm="NASA GISS Mars24 (Allison & McEwen 2000; 2015-06-30 revision)",
        timestamp_utc=ts_iso,
        julian_date_ut=round(jd_ut, 6),
        julian_date_tt=round(jd_tt, 6),
        tt_minus_utc_sec=round(tt_minus_utc, 3),
        delta_t_j2000_days=round(dt_j2000, 6),
        mean_anomaly_deg=_round_wrapped(m_deg, 360.0, 5),
        fictitious_mean_sun_deg=_round_wrapped(alpha_fms_deg, 360.0, 5),
        perturbers_pbs_deg=round(pbs_deg, 5),
        equation_of_center_deg=round(eq_center_deg, 5),
        ls_deg=_round_wrapped(ls_deg, 360.0, 5),
        season_label=_season_label_for_ls(ls_deg),
        msd=round(msd, 6),
        sol_number=sol_number,
        eot_deg=round(eot_deg, 5),
        eot_hours=round(eot_hours, 5),
        mst_hours=_round_wrapped(mst_hours, 24.0, 5),
        mst_hms=_format_hms(mst_hours),
        lmst_hours=_round_wrapped(lmst_hours, 24.0, 5),
        lmst_hms=_format_hms(lmst_hours),
        ltst_hours=_round_wrapped(ltst_hours, 24.0, 5),
        ltst_hms=_format_hms(ltst_hours),
        solar_declination_deg=round(solar_decl_deg, 5),
        subsolar_lat_deg=round(solar_decl_deg, 5),
        subsolar_lon_west_deg=_round_wrapped(subsolar_lon_west_deg, 360.0, 5),
        subsolar_lon_east_deg=round(subsolar_lon_east_deg, 5),
        longitude_input_east_deg=round(lon_east, 6),
        longitude_input_west_deg=_round_wrapped(lambda_west, 360.0, 6),
        latitude_input_deg=round(lat_deg, 6) if lat_deg is not None else None,
        solar_zenith_deg=round(solar_zenith_deg, 5) if solar_zenith_deg is not None else None,
        solar_elevation_deg=round(solar_elevation_deg, 5) if solar_elevation_deg is not None else None,
        solar_azimuth_deg=_round_wrapped(solar_azimuth_deg, 360.0, 5) if solar_azimuth_deg is not None else None,
        coordinate_convention="Input lon_east_deg is East-positive [-180, 180]; Mars24 Lambda is West-positive [0, 360).",
        timestamp_assumption=leap_note,
        accuracy_note="Mars24 analytic accuracy (~0.01° Ls; few seconds solar time). Not a JPL DE440/SPICE ephemeris.",
        provenance=provenance,
    )


def _parse_utc_timestamp(raw: str | None) -> datetime | None:
    if raw is None or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        raise ValueError("timestamp must include an explicit timezone offset or trailing 'Z'")
    return parsed.astimezone(timezone.utc)


class MarsSolCurveSample(BaseModel):
    """Single deterministic Mars24 point along a 1-sol elevation curve."""

    model_config = ConfigDict(extra="forbid")

    sample_index: int
    timestamp_utc: str
    sol_progress_hours: float = Field(description="Elapsed Mars hours in [0.0, 24.0] from start_utc (LMST axis).")
    is_sol_end_boundary: bool = False
    local_sol_number: int
    sol_number: int
    msd: float
    ls_deg: float
    lmst_hours: float
    lmst_hms: str
    ltst_hours: float
    ltst_hms: str
    solar_elevation_deg: float
    solar_zenith_deg: float
    solar_azimuth_deg: float


class MarsSolCurveIllumination(BaseModel):
    """Fixed-grid illumination classification, duration estimate, and grazing diagnostics."""

    model_config = ConfigDict(extra="forbid")

    illumination_regime: IlluminationRegime
    classification_basis: Literal["fixed_288_substep_grid_unobstructed_ellipsoid"]
    estimated_sun_above_ellipsoid_mars_hours: float
    duration_basis: Literal["fixed_grid_estimate_unobstructed_ellipsoid"]
    base_grid_substeps: int
    base_grid_point_count: int
    base_grid_step_mars_minutes: float
    base_grid_crossing_count: int
    grazing_horizon_risk: bool
    grazing_horizon_threshold_deg: float
    grazing_extremum_count: int
    grazing_refined_extremum_count: int
    grazing_unrefined_extremum_count: int
    grazing_refinement_truncated: bool
    grazing_refined_interval_count: int
    grazing_additional_evaluations: int
    grazing_refinement_status: GrazingRefinementStatus
    grazing_refinement_note: str
    grazing_boundary_candidate_indices: list[int]
    refinement_subintervals_per_interval: int
    refinement_interior_points_per_interval: int
    refinement_step_mars_seconds: float
    refinement_step_earth_seconds: float
    sampling_limitation_note: str


class MarsSolCurveResponse(BaseModel):
    """1-sol deterministic Mars24 solar elevation curve reusing compute_mars24_ephemeris()."""

    model_config = ConfigDict(extra="forbid")

    algorithm: str
    evidence_basis: EvidenceCategory = "derived_deterministic_calculation"
    mode: SolCurveMode
    reference_timestamp_utc: str
    start_utc: str
    end_utc: str
    local_sol_start_number: int
    longitude_input_east_deg: float
    longitude_input_west_deg: float
    latitude_input_deg: float
    sample_count: int
    sol_duration_earth_seconds: float
    x_axis_convention: str
    periodicity_note: str
    reference_snapshot: MarsEphemerisResponse
    illumination: MarsSolCurveIllumination
    samples: list[MarsSolCurveSample]
    earth_mars_distance_status: Literal["unavailable_not_computed"] = "unavailable_not_computed"
    earth_mars_light_time_status: Literal["unavailable_not_computed"] = "unavailable_not_computed"
    coordinate_convention: str
    timestamp_assumption: str
    accuracy_note: str
    provenance: ScientificEvidenceRecord


def _anchor_local_sol_start(dt_ref: datetime, lon_east_deg: float) -> datetime:
    """Anchor closed [start_utc, end_utc] to unrounded LMST midnight (00:00:00)."""
    core = _compute_mars24_core(dt_utc=dt_ref, lon_east_deg=lon_east_deg)
    lmst_raw = float(core["lmst_hours"])
    candidate = dt_ref - timedelta(seconds=(lmst_raw / 24.0) * _SOL_IN_EARTH_SECONDS)
    # Single refinement pass handles rare leap-second boundaries around midnight.
    check = _compute_mars24_core(dt_utc=candidate, lon_east_deg=lon_east_deg)
    err_hours = float(check["lmst_hours"])
    if err_hours >= 12.0:
        err_hours -= 24.0
    candidate = candidate - timedelta(seconds=(err_hours / 24.0) * _SOL_IN_EARTH_SECONDS)
    return _normalize_dt_to_utc_ms(candidate)


def compute_mars24_sol_curve(
    dt_utc: datetime | None = None,
    lon_east_deg: float = 0.0,
    lat_deg: float = 0.0,
    samples: int = 49,
    mode: SolCurveMode = "local_sol",
) -> MarsSolCurveResponse:
    """Compute a 1-sol Mars24 solar elevation curve and fixed-grid illumination diagnostics."""
    if not math.isfinite(lon_east_deg):
        raise ValueError("lon_east_deg must be finite")
    if not math.isfinite(lat_deg) or abs(lat_deg) > 90.0:
        raise ValueError("lat_deg must be finite and within [-90, 90]")
    if samples < 2 or samples > 97:
        raise ValueError("samples must be within [2, 97]")
    if mode not in ("from_timestamp", "local_sol"):
        raise ValueError("mode must be 'from_timestamp' or 'local_sol'")

    ref_dt = _normalize_dt_to_utc_ms(dt_utc if dt_utc is not None else datetime.now(timezone.utc))
    ref_snap = compute_mars24_ephemeris(dt_utc=ref_dt, lon_east_deg=lon_east_deg, lat_deg=lat_deg)

    if mode == "local_sol":
        start_dt = _anchor_local_sol_start(ref_dt, lon_east_deg)
    else:
        start_dt = ref_dt
    end_dt = _normalize_dt_to_utc_ms(start_dt + timedelta(seconds=_SOL_IN_EARTH_SECONDS))

    start_core = _compute_mars24_core(dt_utc=start_dt, lon_east_deg=lon_east_deg, lat_deg=lat_deg)
    local_sol_start_number = _compute_local_sol_number(float(start_core["msd"]), float(start_core["lambda_west"]))

    # Fixed 288-substep / 289-point base grid (independent of requested display sample count).
    base_times: list[datetime] = []
    base_elevations: list[float] = []
    for j in range(SOL_BASE_GRID_POINTS):
        frac = j / float(SOL_INTEGRATION_SUBSTEPS)
        t_j = _normalize_dt_to_utc_ms(start_dt + timedelta(seconds=frac * _SOL_IN_EARTH_SECONDS))
        pt = compute_mars24_ephemeris(dt_utc=t_j, lon_east_deg=lon_east_deg, lat_deg=lat_deg)
        if pt.solar_elevation_deg is None:
            raise ValueError("solar_elevation_deg unexpectedly missing for finite latitude")
        base_times.append(t_j)
        base_elevations.append(float(pt.solar_elevation_deg))

    def _eval_elevation(dt_mid: datetime) -> float:
        t_norm = _normalize_dt_to_utc_ms(dt_mid)
        pt = compute_mars24_ephemeris(dt_utc=t_norm, lon_east_deg=lon_east_deg, lat_deg=lat_deg)
        if pt.solar_elevation_deg is None:
            raise ValueError("solar_elevation_deg unexpectedly missing for finite latitude")
        return float(pt.solar_elevation_deg)

    illum_dict = analyze_sol_elevation_grid(base_times, base_elevations, _eval_elevation)
    illumination = MarsSolCurveIllumination(**illum_dict)

    # Display curve samples over closed [start_utc, end_utc] in [2, 97].
    curve_samples: list[MarsSolCurveSample] = []
    for i in range(samples):
        frac = i / float(samples - 1)
        is_end = i == samples - 1
        t_i = end_dt if is_end else (start_dt if i == 0 else _normalize_dt_to_utc_ms(start_dt + timedelta(seconds=frac * _SOL_IN_EARTH_SECONDS)))
        pt = ref_snap if (mode == "from_timestamp" and i == 0) else compute_mars24_ephemeris(
            dt_utc=t_i,
            lon_east_deg=lon_east_deg,
            lat_deg=lat_deg,
        )
        if pt.solar_elevation_deg is None or pt.solar_zenith_deg is None or pt.solar_azimuth_deg is None:
            raise ValueError("solar geometry unexpectedly missing for finite latitude")
        if mode == "local_sol":
            sample_local_sol = local_sol_start_number + (1 if is_end else 0)
        else:
            sample_core = _compute_mars24_core(dt_utc=t_i, lon_east_deg=lon_east_deg)
            sample_local_sol = _compute_local_sol_number(float(sample_core["msd"]), float(sample_core["lambda_west"]))
        curve_samples.append(
            MarsSolCurveSample(
                sample_index=i,
                timestamp_utc=pt.timestamp_utc,
                sol_progress_hours=24.0 if is_end else round(frac * 24.0, 5),
                is_sol_end_boundary=is_end,
                local_sol_number=sample_local_sol,
                sol_number=pt.sol_number,
                msd=pt.msd,
                ls_deg=pt.ls_deg,
                lmst_hours=pt.lmst_hours,
                lmst_hms=pt.lmst_hms,
                ltst_hours=pt.ltst_hours,
                ltst_hms=pt.ltst_hms,
                solar_elevation_deg=pt.solar_elevation_deg,
                solar_zenith_deg=pt.solar_zenith_deg,
                solar_azimuth_deg=pt.solar_azimuth_deg,
            )
        )

    provenance = ScientificEvidenceRecord(
        category="derived_deterministic_calculation",
        source=_MARS24_SOURCE_URL,
        product_or_collection_id="NASA-GISS-Mars24-AM2000-rev2015-sol-curve",
        spatial_coverage="Single surface coordinate (unobstructed ellipsoid horizon)",
        resolution="Fixed 288-substep base grid (5 Mars min) + optional bounded Option A diagnostic refinement (18.75 Mars s)",
        date_value=ref_snap.timestamp_utc,
        date_verified=True,
        crs="Mars IAU 2000 Prime Meridian (Airy-0); East-positive input and West-positive Mars24 reported",
        vertical_reference="Not applicable (celestial solar geometry; local terrain shadows not modeled)",
        processing_method=(
            f"1-sol closed [start_utc, end_utc] curve in mode='{mode}' reusing compute_mars24_ephemeris() "
            f"with fixed 288-substep integration and Option A diagnostic refinement."
        ),
        limitations=[
            SAMPLING_LIMITATION_NOTE,
            "Solar elevation assumes an unobstructed ellipsoid horizon (does not model crater rims, scarps, or boulders).",
            "The curve is not strictly periodic across adjacent sols due to Mars orbital progression (ΔLs).",
            "Earth-Mars distance and one-way light time are intentionally omitted (unavailable_not_computed).",
            ref_snap.timestamp_assumption,
        ],
        missing_data_state="earth_mars_distance_and_light_time_not_computed",
    )

    return MarsSolCurveResponse(
        algorithm=ref_snap.algorithm,
        mode=mode,
        reference_timestamp_utc=ref_snap.timestamp_utc,
        start_utc=_format_utc_iso(start_dt),
        end_utc=_format_utc_iso(end_dt),
        local_sol_start_number=local_sol_start_number,
        longitude_input_east_deg=ref_snap.longitude_input_east_deg,
        longitude_input_west_deg=ref_snap.longitude_input_west_deg,
        latitude_input_deg=float(ref_snap.latitude_input_deg) if ref_snap.latitude_input_deg is not None else round(lat_deg, 6),
        sample_count=samples,
        sol_duration_earth_seconds=round(_SOL_IN_EARTH_SECONDS, 8),
        x_axis_convention="sol_progress_hours tracks uniform LMST progression [0.0, 24.0] across one Martian sol; LTST differs by the equation of time (EOT) and is reported separately per sample.",
        periodicity_note="Closed [start_utc, end_utc] single-sol interval; solar elevation at 24.0 h need not equal 0.0 h because Ls advances over one sol.",
        reference_snapshot=ref_snap,
        illumination=illumination,
        samples=curve_samples,
        coordinate_convention=ref_snap.coordinate_convention,
        timestamp_assumption=ref_snap.timestamp_assumption,
        accuracy_note=ref_snap.accuracy_note,
        provenance=provenance,
    )


@router.get(
    "/ephemeris",
    response_model=MarsEphemerisResponse,
    summary="Deterministic Mars solar time, Ls, MSD, declination, and subsolar point (NASA GISS Mars24)",
)
def get_mars_ephemeris(
    timestamp: str | None = Query(
        default=None,
        description="Optional ISO-8601 UTC timestamp with timezone (e.g. 2000-01-06T00:00:00Z). Defaults to current UTC.",
    ),
    lon_deg: float = Query(default=0.0, ge=-180.0, le=180.0, description="East-positive Mars longitude in degrees."),
    lat_deg: float | None = Query(default=None, ge=-90.0, le=90.0, description="Optional planetographic latitude for solar elevation/azimuth."),
) -> MarsEphemerisResponse:
    try:
        dt = _parse_utc_timestamp(timestamp)
        return compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=lon_deg, lat_deg=lat_deg)
    except ValueError as exc:
        raise HTTPException(422, f"Invalid ephemeris parameter: {exc}") from exc


@router.get(
    "/ephemeris/sol-curve",
    response_model=MarsSolCurveResponse,
    summary="1-sol deterministic Mars24 solar elevation curve and fixed-grid illumination diagnostics",
)
def get_mars_sol_curve(
    timestamp: str | None = Query(
        default=None,
        description="Optional ISO-8601 UTC reference timestamp with timezone. Defaults to current UTC.",
    ),
    lon_deg: float = Query(default=0.0, ge=-180.0, le=180.0, description="East-positive Mars longitude in degrees."),
    lat_deg: float = Query(..., ge=-90.0, le=90.0, description="Planetographic latitude in degrees."),
    samples: int = Query(default=49, ge=2, le=97, description="Display sample count along the 1-sol curve [2, 97]."),
    mode: SolCurveMode = Query(
        default="local_sol",
        description="Curve window mode: 'local_sol' (closed LMST midnight-to-midnight) or 'from_timestamp'.",
    ),
) -> MarsSolCurveResponse:
    try:
        dt = _parse_utc_timestamp(timestamp)
        return compute_mars24_sol_curve(dt_utc=dt, lon_east_deg=lon_deg, lat_deg=lat_deg, samples=samples, mode=mode)
    except ValueError as exc:
        raise HTTPException(422, f"Invalid sol-curve parameter: {exc}") from exc
