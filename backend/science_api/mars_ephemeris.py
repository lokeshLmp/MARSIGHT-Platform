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

from datetime import datetime, timezone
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
_MSD_EPOCH_OFFSET = 44796.0
_MSD_PRIME_MERIDIAN_CORRECTION = 0.0009626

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


def compute_mars24_ephemeris(
    dt_utc: datetime | None = None,
    lon_east_deg: float = 0.0,
    lat_deg: float | None = None,
) -> MarsEphemerisResponse:
    """Compute Mars solar time, Ls, MSD, declination, and subsolar coordinates via Mars24."""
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

    ts_iso = dt.strftime("%Y-%m-%dT%H:%M:%S") + (f".{dt.microsecond // 1000:03d}Z" if dt.microsecond else "Z")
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
        mean_anomaly_deg=round(m_deg, 5),
        fictitious_mean_sun_deg=round(alpha_fms_deg, 5),
        perturbers_pbs_deg=round(pbs_deg, 5),
        equation_of_center_deg=round(eq_center_deg, 5),
        ls_deg=round(ls_deg, 5),
        season_label=_season_label_for_ls(ls_deg),
        msd=round(msd, 6),
        sol_number=sol_number,
        eot_deg=round(eot_deg, 5),
        eot_hours=round(eot_hours, 5),
        mst_hours=round(mst_hours, 5),
        mst_hms=_format_hms(mst_hours),
        lmst_hours=round(lmst_hours, 5),
        lmst_hms=_format_hms(lmst_hours),
        ltst_hours=round(ltst_hours, 5),
        ltst_hms=_format_hms(ltst_hours),
        solar_declination_deg=round(solar_decl_deg, 5),
        subsolar_lat_deg=round(solar_decl_deg, 5),
        subsolar_lon_west_deg=round(subsolar_lon_west_deg, 5),
        subsolar_lon_east_deg=round(subsolar_lon_east_deg, 5),
        longitude_input_east_deg=round(lon_east, 6),
        longitude_input_west_deg=round(lambda_west, 6),
        latitude_input_deg=round(lat_deg, 6) if lat_deg is not None else None,
        solar_zenith_deg=round(solar_zenith_deg, 5) if solar_zenith_deg is not None else None,
        solar_elevation_deg=round(solar_elevation_deg, 5) if solar_elevation_deg is not None else None,
        solar_azimuth_deg=round(solar_azimuth_deg, 5) if solar_azimuth_deg is not None else None,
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
