"""Option C Mars 2000 coordinate frames, provenance validation, and geodesic solvers.

Scientific & epistemic disclosures:
  1. Explicit convention declaration is NOT independent source authentication.
     `source_convention_independently_verified` remains False until a trusted
     server-side coordinate-convention registry resolves an authoritative record.
  2. Structural validation guarantees internal consistency and immutability only;
     it does NOT independently verify external source metadata truthfulness.
  3. Surface-only latitude conversions assume h = 0 on the Mars 2000 reference
     ellipsoid (not valid for arbitrary elevations or orbital positions).
  4. Cesium linear-angle rendering coordinates are visual approximations only
     (~1.5-20 km chord displacement vs. physical ellipsoidal ECEF).
  5. Exact-pole meridional arcs use fixed composite Simpson quadrature (n = 4000).
     `converged=True` indicates quadrature met its numerical contract, NOT
     Vincenty iteration.
  6. Runtime float64 residuals are empirical unless separately certified.
  7. Legacy raw-as-planetodetic behavior is unverified.
  8. Unknown convention means unavailable — never safe, absent, or implicitly coerced.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any, Literal

# Mars 2000 IAU biaxial ellipsoid constants (exact defining semi-axes).
MARS_EQUATORIAL_RADIUS_M = 3_396_190.0
MARS_POLAR_RADIUS_M = 3_376_200.0
MARS_FLATTENING = (MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M) / MARS_EQUATORIAL_RADIUS_M
MARS_ECCENTRICITY_SQ = (
    MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M
    - MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M
) / (MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M)
MARS_MEAN_RADIUS_M = (2.0 * MARS_EQUATORIAL_RADIUS_M + MARS_POLAR_RADIUS_M) / 3.0

# Precomputed squares for conventional atan2(y, x) conversions.
_A_SQ = MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M
_B_SQ = MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M

# Vincenty and meridional-arc numerical parameters.
VINCENTY_TOL = 1e-12
VINCENTY_MAX_ITERATIONS = 100
MERIDIONAL_SIMPSON_SUBINTERVALS = 4000

CoordinateFrame = Literal[
    "planetocentric_mars2000",
    "planetodetic_mars2000",
    "cesium_linear_angle_slot",
    "raster_projected_crs",
    "unknown",
]

LatitudeConventionLiteral = Literal["planetocentric", "planetodetic", "unknown"]
VerifiedLatitudeConvention = Literal["planetocentric", "planetodetic"]

TransformId = Literal[
    "planetocentric_to_planetodetic_surface_v1",
    "planetodetic_to_planetocentric_surface_v1",
    "planetocentric_to_cesium_linear_slot_v1",
]

GeodesicMethod = Literal[
    "vincenty_mars2000_ellipsoid",
    "mars2000_exact_meridional_arc",
    "spherical_mean_radius_fallback",
]

BearingStatus = Literal[
    "defined_ellipsoidal",
    "defined_spherical_fallback",
    "undefined_coincident",
    "undefined_exact_antipodal",
    "undefined_polar_singularity",
]

# Closed allowlist of legal single-step transformations (direct planetodetic -> cesium forbidden).
ALLOWED_TRANSFORMS: dict[str, tuple[CoordinateFrame, CoordinateFrame]] = {
    "planetocentric_to_planetodetic_surface_v1": ("planetocentric_mars2000", "planetodetic_mars2000"),
    "planetodetic_to_planetocentric_surface_v1": ("planetodetic_mars2000", "planetocentric_mars2000"),
    "planetocentric_to_cesium_linear_slot_v1": ("planetocentric_mars2000", "cesium_linear_angle_slot"),
}

# Comparison-only canonical linear unit equivalence map (original trimmed strings are preserved).
_LINEAR_UNIT_CANONICAL: dict[str, str] = {
    "m": "metre",
    "meter": "metre",
    "meters": "metre",
    "metre": "metre",
    "metres": "metre",
    "km": "kilometre",
    "kilometer": "kilometre",
    "kilometers": "kilometre",
    "kilometre": "kilometre",
    "kilometres": "kilometre",
    "ft": "foot",
    "foot": "foot",
    "feet": "foot",
}


# Module-private capability token reserved for a future trusted server-side registry.
# No trusted coordinate-convention registry currently exists; ordinary public callers
# cannot construct or pass verification_status="independently_verified".
_INTERNAL_REGISTRY_TOKEN = object()
_REGISTRY_CREATION_ACTIVE = False


class CoordinateValidationError(ValueError):
    """Raised when coordinate values, provenance, units, or transform history fail validation."""


def _require_non_empty_str(value: Any, field_name: str) -> str:
    if not isinstance(value, str):
        raise CoordinateValidationError(f"{field_name} must be a string")
    trimmed = value.strip()
    if not trimmed:
        raise CoordinateValidationError(f"{field_name} must be non-empty")
    return trimmed


def _require_finite_real(value: Any, field_name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CoordinateValidationError(f"{field_name} must be a finite real number")
    try:
        out = float(value)
    except OverflowError as exc:
        raise CoordinateValidationError(f"{field_name} exceeds finite float64 range") from exc
    if not math.isfinite(out):
        raise CoordinateValidationError(f"{field_name} must be finite")
    return out


def normalize_lon_deg(lon_deg: float) -> float:
    """Wrap east-positive longitude into [-180, 180], preserving exact in-range values and +180."""
    lon = _require_finite_real(lon_deg, "lon_deg")
    if -180.0 <= lon <= 180.0:
        return 0.0 if lon == 0.0 else lon
    wrapped = ((lon + 180.0) % 360.0 + 360.0) % 360.0 - 180.0
    if wrapped == -180.0 and lon > 0.0:
        return 180.0
    if wrapped == 0.0:
        return 0.0
    return wrapped


def canonicalize_linear_unit(raw_unit: str) -> str:
    """Return comparison-only canonical linear unit token without altering stored metadata."""
    cleaned = _require_non_empty_str(raw_unit, "linear_unit").lower()
    return _LINEAR_UNIT_CANONICAL.get(cleaned, cleaned)


@dataclass(frozen=True, slots=True)
class TransformStep:
    transform_id: TransformId
    from_frame: CoordinateFrame
    to_frame: CoordinateFrame

    def __post_init__(self) -> None:
        sig = ALLOWED_TRANSFORMS.get(self.transform_id)
        if sig is None:
            raise CoordinateValidationError(f"Forbidden or unknown transform_id: {self.transform_id!r}")
        if (self.from_frame, self.to_frame) != sig:
            raise CoordinateValidationError(
                f"Transform {self.transform_id!r} requires edge {sig[0]} -> {sig[1]}, "
                f"got {self.from_frame} -> {self.to_frame}"
            )


@dataclass(frozen=True, slots=True)
class GeographicSourceProvenance:
    raw_lat_deg: float
    raw_lon_deg: float
    latitude_convention: LatitudeConventionLiteral
    source_id: str
    source_crs: str
    elevation_reference: str
    verification_status: Literal["declared_unverified", "independently_verified", "unverified"] = "declared_unverified"
    longitude_direction: Literal["east_positive"] = "east_positive"
    source_kind: Literal["geographic_source"] = "geographic_source"

    def __post_init__(self) -> None:
        if self.source_kind != "geographic_source":
            raise CoordinateValidationError("Invalid source_kind for GeographicSourceProvenance")
        lat = _require_finite_real(self.raw_lat_deg, "raw_lat_deg")
        lon = _require_finite_real(self.raw_lon_deg, "raw_lon_deg")
        if abs(lat) > 90.0:
            raise CoordinateValidationError("raw_lat_deg must lie within [-90, 90]")
        if self.latitude_convention not in ("planetocentric", "planetodetic", "unknown"):
            raise CoordinateValidationError(f"Invalid latitude_convention: {self.latitude_convention!r}")
        if self.longitude_direction != "east_positive":
            raise CoordinateValidationError("longitude_direction must be 'east_positive'")
        _require_non_empty_str(self.source_id, "source_id")
        _require_non_empty_str(self.source_crs, "source_crs")
        _require_non_empty_str(self.elevation_reference, "elevation_reference")
        if self.latitude_convention == "unknown" and self.verification_status != "unverified":
            raise CoordinateValidationError("Unknown latitude convention must have verification_status='unverified'")
        if self.verification_status == "independently_verified" and not _REGISTRY_CREATION_ACTIVE:
            raise CoordinateValidationError(
                "verification_status='independently_verified' cannot be supplied by callers; "
                "requires a trusted server-side registry record."
            )
        object.__setattr__(self, "raw_lat_deg", lat)
        object.__setattr__(self, "raw_lon_deg", lon)


@dataclass(frozen=True, slots=True)
class CrsAxisDescriptor:
    name: str
    direction: str
    unit: str

    def __post_init__(self) -> None:
        object.__setattr__(self, "name", _require_non_empty_str(self.name, "axis.name"))
        object.__setattr__(self, "direction", _require_non_empty_str(self.direction, "axis.direction"))
        object.__setattr__(self, "unit", _require_non_empty_str(self.unit, "axis.unit"))


def validate_axis_order(
    axis_order: tuple[CrsAxisDescriptor, ...],
    linear_unit: str,
) -> tuple[CrsAxisDescriptor, CrsAxisDescriptor]:
    if not isinstance(axis_order, tuple) or len(axis_order) != 2:
        raise CoordinateValidationError("axis_order must be an immutable tuple of exactly 2 CrsAxisDescriptor items")
    a0, a1 = axis_order
    if not isinstance(a0, CrsAxisDescriptor) or not isinstance(a1, CrsAxisDescriptor):
        raise CoordinateValidationError("axis_order items must be CrsAxisDescriptor instances")
    if a0.name.lower() == a1.name.lower():
        raise CoordinateValidationError(f"Duplicate axis names are forbidden: {a0.name!r}")
    canon_linear = canonicalize_linear_unit(linear_unit)
    canon_0 = canonicalize_linear_unit(a0.unit)
    canon_1 = canonicalize_linear_unit(a1.unit)
    if canon_0 != canon_1:
        raise CoordinateValidationError(f"Mixed axis units are forbidden: {a0.unit!r} vs {a1.unit!r}")
    if canon_0 != canon_linear:
        raise CoordinateValidationError(
            f"Axis unit {a0.unit!r} contradicts declared linear_unit {linear_unit!r}"
        )
    return (a0, a1)


@dataclass(frozen=True, slots=True)
class ProjectedSourceProvenance:
    source_kind: Literal["projected_crs_source"]
    crs_id: str
    linear_unit: str
    axis_order: tuple[CrsAxisDescriptor, CrsAxisDescriptor]
    original_x: float
    original_y: float
    source_id: str = "unspecified_projected_source"
    elevation_reference: str = "unspecified"
    verification_status: Literal["declared_unverified", "independently_verified", "unverified"] = "declared_unverified"

    def __post_init__(self) -> None:
        if self.source_kind != "projected_crs_source":
            raise CoordinateValidationError("Invalid source_kind for ProjectedSourceProvenance")
        crs_id = _require_non_empty_str(self.crs_id, "crs_id")
        linear_unit = _require_non_empty_str(self.linear_unit, "linear_unit")
        axes = validate_axis_order(self.axis_order, linear_unit)
        ox = _require_finite_real(self.original_x, "original_x")
        oy = _require_finite_real(self.original_y, "original_y")
        _require_non_empty_str(self.source_id, "source_id")
        _require_non_empty_str(self.elevation_reference, "elevation_reference")
        if self.verification_status == "independently_verified" and not _REGISTRY_CREATION_ACTIVE:
            raise CoordinateValidationError(
                "verification_status='independently_verified' cannot be supplied by callers; "
                "requires a trusted server-side registry record."
            )
        object.__setattr__(self, "crs_id", crs_id)
        object.__setattr__(self, "linear_unit", linear_unit)
        object.__setattr__(self, "axis_order", axes)
        object.__setattr__(self, "original_x", ox)
        object.__setattr__(self, "original_y", oy)


SourceProvenance = GeographicSourceProvenance | ProjectedSourceProvenance


def _create_registry_verified_geographic_source(
    *,
    raw_lat_deg: float,
    raw_lon_deg: float,
    latitude_convention: VerifiedLatitudeConvention,
    source_id: str,
    source_crs: str,
    elevation_reference: str,
    _registry_token: object,
) -> GeographicSourceProvenance:
    """Internal-only factory requiring the module-private registry capability token."""
    global _REGISTRY_CREATION_ACTIVE
    if _registry_token is not _INTERNAL_REGISTRY_TOKEN:
        raise CoordinateValidationError("Unauthorized attempt to create independently_verified provenance")
    if latitude_convention not in ("planetocentric", "planetodetic"):
        raise CoordinateValidationError("Only planetocentric or planetodetic conventions may be verified")
    _REGISTRY_CREATION_ACTIVE = True
    try:
        return GeographicSourceProvenance(
            raw_lat_deg=raw_lat_deg,
            raw_lon_deg=raw_lon_deg,
            latitude_convention=latitude_convention,
            source_id=source_id,
            source_crs=source_crs,
            elevation_reference=elevation_reference,
            verification_status="independently_verified",
        )
    finally:
        _REGISTRY_CREATION_ACTIVE = False


def derive_source_frame(source: SourceProvenance) -> CoordinateFrame:
    """Authoritative derivation of initial coordinate frame from immutable source provenance."""
    if isinstance(source, GeographicSourceProvenance):
        if source.latitude_convention == "planetocentric":
            return "planetocentric_mars2000"
        if source.latitude_convention == "planetodetic":
            return "planetodetic_mars2000"
        if source.latitude_convention == "unknown":
            return "unknown"
        raise CoordinateValidationError(f"Unsupported latitude_convention: {source.latitude_convention!r}")
    if isinstance(source, ProjectedSourceProvenance):
        return "raster_projected_crs"
    raise CoordinateValidationError(f"Unsupported source provenance type: {type(source).__name__}")


def validate_history(
    source: SourceProvenance,
    final_frame: CoordinateFrame,
    history: tuple[TransformStep, ...],
) -> tuple[TransformStep, ...]:
    """Validate transformation history strictly against derive_source_frame(source)."""
    if not isinstance(history, tuple):
        raise CoordinateValidationError("history must be an immutable tuple of TransformStep items")
    expected_frame = derive_source_frame(source)
    if expected_frame == "unknown":
        if history:
            raise CoordinateValidationError("Unknown source provenance must have empty transformation history")
        if final_frame != "unknown":
            raise CoordinateValidationError("Unknown source provenance cannot produce a verified coordinate frame")
        return ()

    seen_ids: set[str] = set()
    for step in history:
        if not isinstance(step, TransformStep):
            raise CoordinateValidationError("history items must be TransformStep instances")
        sig = ALLOWED_TRANSFORMS.get(step.transform_id)
        if sig is None:
            raise CoordinateValidationError(f"Forbidden transform_id: {step.transform_id!r}")
        if (step.from_frame, step.to_frame) != sig:
            raise CoordinateValidationError(f"Invalid frame edge for transform {step.transform_id!r}")
        if step.from_frame != expected_frame:
            raise CoordinateValidationError(
                f"History discontinuity: expected from_frame={expected_frame!r}, got {step.from_frame!r}"
            )
        if step.transform_id in seen_ids:
            raise CoordinateValidationError(
                f"Duplicate transform_id in history (non-consecutive cycles forbidden): {step.transform_id!r}"
            )
        seen_ids.add(step.transform_id)
        expected_frame = step.to_frame

    if expected_frame != final_frame:
        raise CoordinateValidationError(
            f"Final frame mismatch: history ends at {expected_frame!r}, coordinate declares {final_frame!r}"
        )
    return history


@dataclass(frozen=True, slots=True)
class PlanetocentricCoord:
    lat_deg: float
    lon_deg: float
    source: GeographicSourceProvenance
    history: tuple[TransformStep, ...] = ()
    frame: Literal["planetocentric_mars2000"] = "planetocentric_mars2000"

    def __post_init__(self) -> None:
        if self.frame != "planetocentric_mars2000":
            raise CoordinateValidationError("Invalid frame for PlanetocentricCoord")
        lat = _require_finite_real(self.lat_deg, "lat_deg")
        if abs(lat) > 90.0:
            raise CoordinateValidationError("Planetocentric latitude must lie within [-90, 90]")
        lon = normalize_lon_deg(self.lon_deg)
        if not isinstance(self.source, GeographicSourceProvenance):
            raise CoordinateValidationError("PlanetocentricCoord requires GeographicSourceProvenance")
        hist = validate_history(self.source, self.frame, self.history)
        object.__setattr__(self, "lat_deg", lat)
        object.__setattr__(self, "lon_deg", lon)
        object.__setattr__(self, "history", hist)


@dataclass(frozen=True, slots=True)
class PlanetodeticCoord:
    lat_deg: float
    lon_deg: float
    source: GeographicSourceProvenance
    history: tuple[TransformStep, ...] = ()
    frame: Literal["planetodetic_mars2000"] = "planetodetic_mars2000"

    def __post_init__(self) -> None:
        if self.frame != "planetodetic_mars2000":
            raise CoordinateValidationError("Invalid frame for PlanetodeticCoord")
        lat = _require_finite_real(self.lat_deg, "lat_deg")
        if abs(lat) > 90.0:
            raise CoordinateValidationError("Planetodetic latitude must lie within [-90, 90]")
        lon = normalize_lon_deg(self.lon_deg)
        if not isinstance(self.source, GeographicSourceProvenance):
            raise CoordinateValidationError("PlanetodeticCoord requires GeographicSourceProvenance")
        hist = validate_history(self.source, self.frame, self.history)
        object.__setattr__(self, "lat_deg", lat)
        object.__setattr__(self, "lon_deg", lon)
        object.__setattr__(self, "history", hist)


@dataclass(frozen=True, slots=True)
class CesiumRenderingCoord:
    """Visual linear-angle rendering slot ONLY (~1.5-20 km chord offset vs physical ECEF).

    Never pass CesiumRenderingCoord to Vincenty, Mars24, or terrain calculations.
    """

    lat_deg: float
    lon_deg: float
    source: GeographicSourceProvenance
    history: tuple[TransformStep, ...]
    frame: Literal["cesium_linear_angle_slot"] = "cesium_linear_angle_slot"

    def __post_init__(self) -> None:
        if self.frame != "cesium_linear_angle_slot":
            raise CoordinateValidationError("Invalid frame for CesiumRenderingCoord")
        lat = _require_finite_real(self.lat_deg, "lat_deg")
        if abs(lat) > 90.0:
            raise CoordinateValidationError("Cesium rendering latitude must lie within [-90, 90]")
        lon = normalize_lon_deg(self.lon_deg)
        if not isinstance(self.source, GeographicSourceProvenance):
            raise CoordinateValidationError("CesiumRenderingCoord requires GeographicSourceProvenance")
        if not self.history:
            raise CoordinateValidationError("CesiumRenderingCoord requires non-empty transform history")
        hist = validate_history(self.source, self.frame, self.history)
        object.__setattr__(self, "lat_deg", lat)
        object.__setattr__(self, "lon_deg", lon)
        object.__setattr__(self, "history", hist)


@dataclass(frozen=True, slots=True)
class TerrainCrsCoord:
    """Native projected raster coordinate. NO generic geographic degree bounds apply."""

    x: float
    y: float
    crs_id: str
    linear_unit: str
    axis_order: tuple[CrsAxisDescriptor, CrsAxisDescriptor]
    source: ProjectedSourceProvenance
    history: tuple[TransformStep, ...] = ()
    frame: Literal["raster_projected_crs"] = "raster_projected_crs"

    def __post_init__(self) -> None:
        if self.frame != "raster_projected_crs":
            raise CoordinateValidationError("Invalid frame for TerrainCrsCoord")
        xv = _require_finite_real(self.x, "x")
        yv = _require_finite_real(self.y, "y")
        crs_id = _require_non_empty_str(self.crs_id, "crs_id")
        linear_unit = _require_non_empty_str(self.linear_unit, "linear_unit")
        axes = validate_axis_order(self.axis_order, linear_unit)
        if not isinstance(self.source, ProjectedSourceProvenance):
            raise CoordinateValidationError("TerrainCrsCoord requires ProjectedSourceProvenance")
        hist = validate_history(self.source, self.frame, self.history)
        if not hist:
            if crs_id != self.source.crs_id or linear_unit != self.source.linear_unit or axes != self.source.axis_order:
                raise CoordinateValidationError(
                    "When history is empty, TerrainCrsCoord crs_id, linear_unit, and axis_order must match source provenance"
                )
        object.__setattr__(self, "x", xv)
        object.__setattr__(self, "y", yv)
        object.__setattr__(self, "crs_id", crs_id)
        object.__setattr__(self, "linear_unit", linear_unit)
        object.__setattr__(self, "axis_order", axes)
        object.__setattr__(self, "history", hist)


@dataclass(frozen=True, slots=True)
class UnknownCoord:
    """Coordinate with unknown/unverified latitude convention. Blocked from verified math."""

    lat_deg: float
    lon_deg: float
    source: GeographicSourceProvenance
    history: tuple[TransformStep, ...] = ()
    frame: Literal["unknown"] = "unknown"
    verification_status: Literal["unverified"] = "unverified"

    def __post_init__(self) -> None:
        if self.frame != "unknown":
            raise CoordinateValidationError("Invalid frame for UnknownCoord")
        if self.verification_status != "unverified":
            raise CoordinateValidationError("UnknownCoord must remain unverified")
        lat = _require_finite_real(self.lat_deg, "lat_deg")
        if abs(lat) > 90.0:
            raise CoordinateValidationError("Latitude must lie within [-90, 90]")
        lon = normalize_lon_deg(self.lon_deg)
        if not isinstance(self.source, GeographicSourceProvenance) or self.source.latitude_convention != "unknown":
            raise CoordinateValidationError("UnknownCoord requires GeographicSourceProvenance with latitude_convention='unknown'")
        hist = validate_history(self.source, self.frame, self.history)
        object.__setattr__(self, "lat_deg", lat)
        object.__setattr__(self, "lon_deg", lon)
        object.__setattr__(self, "history", hist)


# ============================================================
# Surface-only Mars 2000 latitude conversions (h = 0 assumption)
# ============================================================


def planetocentric_deg_to_planetodetic_rad(psi_deg: float) -> float:
    """Convert surface planetocentric latitude psi (deg) to planetodetic phi (rad), h = 0."""
    psi = _require_finite_real(psi_deg, "psi_deg")
    if abs(psi) > 90.0:
        raise CoordinateValidationError("Planetocentric latitude must lie within [-90, 90]")
    if psi == 90.0:
        return math.pi / 2.0
    if psi == -90.0:
        return -math.pi / 2.0
    if psi == 0.0:
        return 0.0
    psi_rad = math.radians(psi)
    # Conventional atan2(y, x): y = a^2 sin(psi), x = b^2 cos(psi) >= 0 on [-90, 90].
    return math.atan2(_A_SQ * math.sin(psi_rad), _B_SQ * math.cos(psi_rad))


def planetodetic_deg_to_planetocentric_rad(phi_deg: float) -> float:
    """Convert surface planetodetic latitude phi (deg) to planetocentric psi (rad), h = 0."""
    phi = _require_finite_real(phi_deg, "phi_deg")
    if abs(phi) > 90.0:
        raise CoordinateValidationError("Planetodetic latitude must lie within [-90, 90]")
    if phi == 90.0:
        return math.pi / 2.0
    if phi == -90.0:
        return -math.pi / 2.0
    if phi == 0.0:
        return 0.0
    phi_rad = math.radians(phi)
    # Conventional atan2(y, x): y = b^2 sin(phi), x = a^2 cos(phi) >= 0 on [-90, 90].
    return math.atan2(_B_SQ * math.sin(phi_rad), _A_SQ * math.cos(phi_rad))


def planetocentric_deg_to_planetodetic_deg(psi_deg: float) -> float:
    return math.degrees(planetocentric_deg_to_planetodetic_rad(psi_deg))


def planetodetic_deg_to_planetocentric_deg(phi_deg: float) -> float:
    return math.degrees(planetodetic_deg_to_planetocentric_rad(phi_deg))


def reduced_latitude_from_planetocentric_rad(psi_rad: float) -> float:
    """Parametric/reduced latitude U from planetocentric latitude psi: atan2(a sin psi, b cos psi)."""
    return math.atan2(MARS_EQUATORIAL_RADIUS_M * math.sin(psi_rad), MARS_POLAR_RADIUS_M * math.cos(psi_rad))


def reduced_latitude_from_planetodetic_rad(phi_rad: float) -> float:
    """Parametric/reduced latitude U from planetodetic latitude phi: atan2(b sin phi, a cos phi)."""
    return math.atan2(MARS_POLAR_RADIUS_M * math.sin(phi_rad), MARS_EQUATORIAL_RADIUS_M * math.cos(phi_rad))


def planetocentric_to_planetodetic(coord: PlanetocentricCoord) -> PlanetodeticCoord:
    if not isinstance(coord, PlanetocentricCoord):
        raise CoordinateValidationError("Expected PlanetocentricCoord")
    new_lat = planetocentric_deg_to_planetodetic_deg(coord.lat_deg)
    step = TransformStep(
        transform_id="planetocentric_to_planetodetic_surface_v1",
        from_frame="planetocentric_mars2000",
        to_frame="planetodetic_mars2000",
    )
    return PlanetodeticCoord(
        lat_deg=new_lat,
        lon_deg=coord.lon_deg,
        source=coord.source,
        history=coord.history + (step,),
    )


def planetodetic_to_planetocentric(coord: PlanetodeticCoord) -> PlanetocentricCoord:
    if not isinstance(coord, PlanetodeticCoord):
        raise CoordinateValidationError("Expected PlanetodeticCoord")
    new_lat = planetodetic_deg_to_planetocentric_deg(coord.lat_deg)
    step = TransformStep(
        transform_id="planetodetic_to_planetocentric_surface_v1",
        from_frame="planetodetic_mars2000",
        to_frame="planetocentric_mars2000",
    )
    return PlanetocentricCoord(
        lat_deg=new_lat,
        lon_deg=coord.lon_deg,
        source=coord.source,
        history=coord.history + (step,),
    )


def planetocentric_to_cesium_slot(coord: PlanetocentricCoord) -> CesiumRenderingCoord:
    """Place a PlanetocentricCoord into Cesium's visual linear-angle slot."""
    if not isinstance(coord, PlanetocentricCoord):
        raise CoordinateValidationError(
            "Only PlanetocentricCoord may enter Cesium directly; convert PlanetodeticCoord via planetodetic_to_planetocentric first."
        )
    step = TransformStep(
        transform_id="planetocentric_to_cesium_linear_slot_v1",
        from_frame="planetocentric_mars2000",
        to_frame="cesium_linear_angle_slot",
    )
    return CesiumRenderingCoord(
        lat_deg=coord.lat_deg,
        lon_deg=coord.lon_deg,
        source=coord.source,
        history=coord.history + (step,),
    )


def planetodetic_to_cesium_slot(coord: PlanetodeticCoord) -> CesiumRenderingCoord:
    """Explicit 2-step composed helper: planetodetic -> planetocentric -> cesium_linear_angle_slot."""
    if not isinstance(coord, PlanetodeticCoord):
        raise CoordinateValidationError("Expected PlanetodeticCoord")
    centric = planetodetic_to_planetocentric(coord)
    return planetocentric_to_cesium_slot(centric)


# ============================================================
# Exact-pole meridional arc & structured geodesic solver
# ============================================================


def mars_meridional_radius_m(phi_rad: float) -> float:
    """Exact Mars 2000 meridional radius of curvature M(phi) for planetodetic latitude phi (rad)."""
    s = math.sin(phi_rad)
    denom = 1.0 - MARS_ECCENTRICITY_SQ * s * s
    return (MARS_EQUATORIAL_RADIUS_M * (1.0 - MARS_ECCENTRICITY_SQ)) / (denom * math.sqrt(denom))


def mars_exact_meridional_arc_m(
    phi1_rad: float,
    phi2_rad: float,
    subintervals: int = MERIDIONAL_SIMPSON_SUBINTERVALS,
) -> float:
    """Composite Simpson integration of M(phi) between planetodetic latitudes phi1_rad and phi2_rad.

    Uses n = 4000 even subintervals by default. Float64 runtime residual is empirical
    unless separately certified.
    """
    if subintervals <= 0 or subintervals % 2 != 0:
        raise ValueError("Simpson subintervals must be a positive even integer")
    if phi1_rad == phi2_rad:
        return 0.0
    lo, hi = (phi1_rad, phi2_rad) if phi1_rad < phi2_rad else (phi2_rad, phi1_rad)
    h = (hi - lo) / float(subintervals)
    total = mars_meridional_radius_m(lo) + mars_meridional_radius_m(hi)
    for k in range(1, subintervals):
        w = 4.0 if (k % 2 == 1) else 2.0
        total += w * mars_meridional_radius_m(lo + h * k)
    return abs(total * h / 3.0)


def _spherical_haversine_mean_radius(
    phi1_rad: float,
    phi2_rad: float,
    dlon_rad: float,
) -> tuple[float, float]:
    dphi = phi2_rad - phi1_rad
    sh = math.sin(dphi / 2.0)
    sl = math.sin(dlon_rad / 2.0)
    h = sh * sh + math.cos(phi1_rad) * math.cos(phi2_rad) * sl * sl
    central = 2.0 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1.0 - h)))
    y = math.sin(dlon_rad) * math.cos(phi2_rad)
    x = math.cos(phi1_rad) * math.sin(phi2_rad) - math.sin(phi1_rad) * math.cos(phi2_rad) * math.cos(dlon_rad)
    az_deg = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    return MARS_MEAN_RADIUS_M * central, az_deg


@dataclass(frozen=True, slots=True)
class GeodesicCalculationResult:
    distance_m: float
    initial_bearing_deg: float | None
    bearing_status: BearingStatus
    bearing_reason: str
    requested_method: GeodesicMethod
    actual_method: GeodesicMethod
    converged: bool
    fallback_used: bool
    convergence_iterations: int | None
    diagnostic_reason: str

    def __post_init__(self) -> None:
        if self.fallback_used != (self.actual_method == "spherical_mean_radius_fallback"):
            raise CoordinateValidationError("fallback_used must match actual_method == 'spherical_mean_radius_fallback'")
        if self.fallback_used and self.converged:
            raise CoordinateValidationError("Fallback result must report converged=False")
        is_undefined = self.bearing_status.startswith("undefined_")
        if is_undefined and self.initial_bearing_deg is not None:
            raise CoordinateValidationError(f"Bearing must be None for status {self.bearing_status!r}")
        if not is_undefined and self.initial_bearing_deg is None:
            raise CoordinateValidationError(f"Bearing must be finite for status {self.bearing_status!r}")


def _solve_geodesic_internal(
    lat1_deg: float,
    lon1_deg: float,
    lat2_deg: float,
    lon2_deg: float,
    *,
    is_planetocentric: bool,
    requested_method: GeodesicMethod = "vincenty_mars2000_ellipsoid",
) -> GeodesicCalculationResult:
    lat1 = _require_finite_real(lat1_deg, "lat1_deg")
    lon1 = normalize_lon_deg(lon1_deg)
    lat2 = _require_finite_real(lat2_deg, "lat2_deg")
    lon2 = normalize_lon_deg(lon2_deg)
    if abs(lat1) > 90.0 or abs(lat2) > 90.0:
        raise CoordinateValidationError("Latitude must lie within [-90, 90]")

    dlon_deg = normalize_lon_deg(lon2 - lon1)
    is_pole1 = lat1 == 90.0 or lat1 == -90.0
    is_pole2 = lat2 == 90.0 or lat2 == -90.0

    # Precedence 1: COINCIDENT PHYSICAL POINT
    if (is_pole1 and is_pole2 and lat1 == lat2) or (lat1 == lat2 and dlon_deg == 0.0):
        method: GeodesicMethod = "mars2000_exact_meridional_arc" if is_pole1 else requested_method
        return GeodesicCalculationResult(
            distance_m=0.0,
            initial_bearing_deg=None,
            bearing_status="undefined_coincident",
            bearing_reason="Endpoints represent the same physical point; forward azimuth is undefined.",
            requested_method=requested_method,
            actual_method=method,
            converged=True,
            fallback_used=False,
            convergence_iterations=0,
            diagnostic_reason="Coincident endpoint short-circuit (exact zero distance).",
        )

    # Convert to planetodetic radians once for meridional arc / spherical fallback.
    if is_planetocentric:
        phi1_rad = planetocentric_deg_to_planetodetic_rad(lat1)
        phi2_rad = planetocentric_deg_to_planetodetic_rad(lat2)
    else:
        phi1_rad = math.radians(lat1)
        phi2_rad = math.radians(lat2)

    # Precedence 2: EXACT-POLE SINGULARITY (never Vincenty or spherical fallback)
    if is_pole1 or is_pole2:
        dist_m = mars_exact_meridional_arc_m(phi1_rad, phi2_rad)
        return GeodesicCalculationResult(
            distance_m=float(dist_m),
            initial_bearing_deg=None,
            bearing_status="undefined_polar_singularity",
            bearing_reason="At least one endpoint lies at an exact pole; azimuth is singular.",
            requested_method=requested_method,
            actual_method="mars2000_exact_meridional_arc",
            converged=True,
            fallback_used=False,
            convergence_iterations=None,
            diagnostic_reason=f"Composite Simpson meridional arc (n={MERIDIONAL_SIMPSON_SUBINTERVALS}).",
        )

    dlon_rad = math.radians(dlon_deg)

    # Precedence 3: NON-POLAR EXACT ANTIPODAL
    if lat1 == -lat2 and abs(dlon_deg) == 180.0:
        return GeodesicCalculationResult(
            distance_m=float(math.pi * MARS_MEAN_RADIUS_M),
            initial_bearing_deg=None,
            bearing_status="undefined_exact_antipodal",
            bearing_reason="Exact non-polar antipodes have infinitely many equal-length great-circle azimuths.",
            requested_method=requested_method,
            actual_method="spherical_mean_radius_fallback",
            converged=False,
            fallback_used=True,
            convergence_iterations=None,
            diagnostic_reason="Exact non-polar antipodal short-circuit: pi * R_mean spherical fallback.",
        )

    # Precedence 4: GENERAL VINCENTY (reduced latitude computed without double conversion)
    if is_planetocentric:
        u1 = reduced_latitude_from_planetocentric_rad(math.radians(lat1))
        u2 = reduced_latitude_from_planetocentric_rad(math.radians(lat2))
    else:
        u1 = reduced_latitude_from_planetodetic_rad(phi1_rad)
        u2 = reduced_latitude_from_planetodetic_rad(phi2_rad)

    sin_u1, cos_u1 = math.sin(u1), math.cos(u1)
    sin_u2, cos_u2 = math.sin(u2), math.cos(u2)
    lam = dlon_rad
    sin_sigma = cos_sigma = sigma = sin_alpha = cos_sq_alpha = cos_2sigma_m = 0.0
    iters_used = 0
    converged = False

    for i in range(1, VINCENTY_MAX_ITERATIONS + 1):
        iters_used = i
        sin_lam, cos_lam = math.sin(lam), math.cos(lam)
        t1 = cos_u2 * sin_lam
        t2 = cos_u1 * sin_u2 - sin_u1 * cos_u2 * cos_lam
        sin_sigma = math.hypot(t1, t2)
        if sin_sigma == 0.0:
            # Numerical antipodal/coincident degeneracy during iteration -> spherical fallback.
            break
        cos_sigma = sin_u1 * sin_u2 + cos_u1 * cos_u2 * cos_lam
        sigma = math.atan2(sin_sigma, cos_sigma)
        sin_alpha = (cos_u1 * cos_u2 * sin_lam) / sin_sigma
        cos_sq_alpha = 1.0 - sin_alpha * sin_alpha
        cos_2sigma_m = cos_sigma - (2.0 * sin_u1 * sin_u2) / cos_sq_alpha if cos_sq_alpha != 0.0 else 0.0
        c = (MARS_FLATTENING / 16.0) * cos_sq_alpha * (4.0 + MARS_FLATTENING * (4.0 - 3.0 * cos_sq_alpha))
        lam_prev = lam
        lam = dlon_rad + (1.0 - c) * MARS_FLATTENING * sin_alpha * (
            sigma + c * sin_sigma * (cos_2sigma_m + c * cos_sigma * (-1.0 + 2.0 * cos_2sigma_m * cos_2sigma_m))
        )
        if abs(lam - lam_prev) <= VINCENTY_TOL:
            converged = True
            break

    if not converged or sin_sigma == 0.0:
        dist_m, az_deg = _spherical_haversine_mean_radius(phi1_rad, phi2_rad, dlon_rad)
        return GeodesicCalculationResult(
            distance_m=float(dist_m),
            initial_bearing_deg=float(az_deg),
            bearing_status="defined_spherical_fallback",
            bearing_reason="Vincenty did not converge; forward azimuth from mean-radius spherical fallback.",
            requested_method=requested_method,
            actual_method="spherical_mean_radius_fallback",
            converged=False,
            fallback_used=True,
            convergence_iterations=iters_used,
            diagnostic_reason="Vincenty non-convergence fallback (spherical haversine on R_mean).",
        )

    u_sq = cos_sq_alpha * (_A_SQ - _B_SQ) / _B_SQ
    a_coef = 1.0 + (u_sq / 16384.0) * (4096.0 + u_sq * (-768.0 + u_sq * (320.0 - 175.0 * u_sq)))
    b_coef = (u_sq / 1024.0) * (256.0 + u_sq * (-128.0 + u_sq * (74.0 - 47.0 * u_sq)))
    delta_sigma = b_coef * sin_sigma * (
        cos_2sigma_m
        + (b_coef / 4.0)
        * (
            cos_sigma * (-1.0 + 2.0 * cos_2sigma_m * cos_2sigma_m)
            - (b_coef / 6.0)
            * cos_2sigma_m
            * (-3.0 + 4.0 * sin_sigma * sin_sigma)
            * (-3.0 + 4.0 * cos_2sigma_m * cos_2sigma_m)
        )
    )
    dist_m = MARS_POLAR_RADIUS_M * a_coef * (sigma - delta_sigma)
    fwd_az = math.atan2(cos_u2 * math.sin(lam), cos_u1 * sin_u2 - sin_u1 * cos_u2 * math.cos(lam))
    az_deg = (math.degrees(fwd_az) + 360.0) % 360.0
    if az_deg == 360.0:
        az_deg = 0.0
    return GeodesicCalculationResult(
        distance_m=float(dist_m),
        initial_bearing_deg=float(az_deg),
        bearing_status="defined_ellipsoidal",
        bearing_reason="Converged Mars 2000 ellipsoidal Vincenty forward azimuth.",
        requested_method=requested_method,
        actual_method=requested_method,
        converged=True,
        fallback_used=False,
        convergence_iterations=iters_used,
        diagnostic_reason="Converged within 1e-12 rad tolerance.",
    )


def mars_geodesic_solve_from_planetocentric(
    lat1_deg: float,
    lon1_deg: float,
    lat2_deg: float,
    lon2_deg: float,
) -> GeodesicCalculationResult:
    return _solve_geodesic_internal(lat1_deg, lon1_deg, lat2_deg, lon2_deg, is_planetocentric=True)


def mars_geodesic_solve_from_planetodetic(
    lat1_deg: float,
    lon1_deg: float,
    lat2_deg: float,
    lon2_deg: float,
) -> GeodesicCalculationResult:
    return _solve_geodesic_internal(lat1_deg, lon1_deg, lat2_deg, lon2_deg, is_planetocentric=False)


def mars_geodesic_solve_verified(
    a: PlanetocentricCoord | PlanetodeticCoord,
    b: PlanetocentricCoord | PlanetodeticCoord,
) -> GeodesicCalculationResult:
    """Solve geodesic distance between verified Mars geographic coordinates only."""
    if not isinstance(a, (PlanetocentricCoord, PlanetodeticCoord)) or not isinstance(
        b, (PlanetocentricCoord, PlanetodeticCoord)
    ):
        raise CoordinateValidationError(
            "Verified geodesic calculation accepts only PlanetocentricCoord or PlanetodeticCoord."
        )
    a_c = a if isinstance(a, PlanetocentricCoord) else planetodetic_to_planetocentric(a)
    b_c = b if isinstance(b, PlanetocentricCoord) else planetodetic_to_planetocentric(b)
    return mars_geodesic_solve_from_planetocentric(a_c.lat_deg, a_c.lon_deg, b_c.lat_deg, b_c.lon_deg)


def mars_geodesic_legacy_planetodetic(
    lat1_deg: float,
    lon1_deg: float,
    lat2_deg: float,
    lon2_deg: float,
) -> GeodesicCalculationResult:
    """Unverified legacy raw-as-planetodetic calculation (preserves backward-compat API behavior)."""
    return _solve_geodesic_internal(lat1_deg, lon1_deg, lat2_deg, lon2_deg, is_planetocentric=False)
