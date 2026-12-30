"""Tests for G4-A Option C Mars 2000 coordinate architecture, geodesy, and fixture."""
from __future__ import annotations

from dataclasses import FrozenInstanceError
import json
import math
from pathlib import Path
import unittest

from backend.science_api import mars_coordinates as mc

FIXTURE_PATH = Path(__file__).resolve().parents[2] / "shared" / "fixtures" / "geodesic_test_vectors.v1.json"


def _ocentric_source(lat: float = 18.4446, lon: float = 77.4509) -> mc.GeographicSourceProvenance:
    return mc.GeographicSourceProvenance(
        raw_lat_deg=lat,
        raw_lon_deg=lon,
        latitude_convention="planetocentric",
        source_id="test_source",
        source_crs="Mars_2000_IAU_Ocentric",
        elevation_reference="surface_h_eq_0",
    )


def _odetic_source(lat: float = 18.6486, lon: float = 77.4509) -> mc.GeographicSourceProvenance:
    return mc.GeographicSourceProvenance(
        raw_lat_deg=lat,
        raw_lon_deg=lon,
        latitude_convention="planetodetic",
        source_id="test_source",
        source_crs="Mars_2000_IAU_Odetic",
        elevation_reference="surface_h_eq_0",
    )


def _unknown_source(lat: float = 18.4446, lon: float = 77.4509) -> mc.GeographicSourceProvenance:
    return mc.GeographicSourceProvenance(
        raw_lat_deg=lat,
        raw_lon_deg=lon,
        latitude_convention="unknown",
        source_id="unknown_source",
        source_crs="unknown",
        elevation_reference="unspecified",
        verification_status="unverified",
    )


class MarsCoordinateModelTests(unittest.TestCase):
    def test_source_frame_derivation_and_immutability(self) -> None:
        self.assertEqual(mc.derive_source_frame(_ocentric_source()), "planetocentric_mars2000")
        self.assertEqual(mc.derive_source_frame(_odetic_source()), "planetodetic_mars2000")
        self.assertEqual(mc.derive_source_frame(_unknown_source()), "unknown")
        axes = (
            mc.CrsAxisDescriptor("Northing", "south along 0 deg E", "meter"),
            mc.CrsAxisDescriptor("Easting", "south along 90 deg E", "m"),
        )
        proj_src = mc.ProjectedSourceProvenance(
            source_kind="projected_crs_source",
            crs_id="DTEPD_TEST",
            linear_unit="metre",
            axis_order=axes,
            original_x=4_500_000.0,
            original_y=-120_000.0,
        )
        self.assertEqual(mc.derive_source_frame(proj_src), "raster_projected_crs")
        coord = mc.TerrainCrsCoord(
            x=4_500_000.0,
            y=-120_000.0,
            crs_id="DTEPD_TEST",
            linear_unit="metre",
            axis_order=axes,
            source=proj_src,
        )
        self.assertEqual(coord.x, 4_500_000.0)
        self.assertEqual(coord.y, -120_000.0)
        # Original unit strings preserved verbatim
        self.assertEqual(coord.axis_order[0].unit, "meter")
        self.assertEqual(coord.axis_order[1].unit, "m")
        self.assertEqual(coord.linear_unit, "metre")
        # Deep frozen immutability
        with self.assertRaises(FrozenInstanceError):
            coord.x = 0.0  # type: ignore[misc]
        with self.assertRaises(FrozenInstanceError):
            coord.source.original_x = 0.0  # type: ignore[misc]
        with self.assertRaises(FrozenInstanceError):
            coord.axis_order[0].unit = "km"  # type: ignore[misc]

    def test_projected_crs_axis_and_unit_rejections(self) -> None:
        # Mixed axis units rejected
        with self.assertRaises(mc.CoordinateValidationError):
            mc.validate_axis_order(
                (mc.CrsAxisDescriptor("Easting", "east", "metre"), mc.CrsAxisDescriptor("Northing", "north", "foot")),
                "metre",
            )
        # Contradictory linear_unit rejected
        with self.assertRaises(mc.CoordinateValidationError):
            mc.validate_axis_order(
                (mc.CrsAxisDescriptor("Easting", "east", "kilometre"), mc.CrsAxisDescriptor("Northing", "north", "km")),
                "metre",
            )
        # Duplicate axis names rejected (case-insensitive)
        with self.assertRaises(mc.CoordinateValidationError):
            mc.validate_axis_order(
                (mc.CrsAxisDescriptor("x", "east", "m"), mc.CrsAxisDescriptor("X", "north", "m")),
                "m",
            )
        # Wrong axis count rejected
        with self.assertRaises(mc.CoordinateValidationError):
            mc.validate_axis_order((mc.CrsAxisDescriptor("Easting", "east", "m"),), "m")

    def test_cesium_composition_and_forbidden_edges(self) -> None:
        oc = mc.PlanetocentricCoord(lat_deg=18.4446, lon_deg=77.4509, source=_ocentric_source())
        cs = mc.planetocentric_to_cesium_slot(oc)
        self.assertEqual(len(cs.history), 1)
        self.assertEqual(cs.history[0].transform_id, "planetocentric_to_cesium_linear_slot_v1")

        od = mc.PlanetodeticCoord(lat_deg=18.6486, lon_deg=77.4509, source=_odetic_source())
        cs2 = mc.planetodetic_to_cesium_slot(od)
        self.assertEqual(len(cs2.history), 2)
        self.assertEqual(cs2.history[0].transform_id, "planetodetic_to_planetocentric_surface_v1")
        self.assertEqual(cs2.history[1].transform_id, "planetocentric_to_cesium_linear_slot_v1")

        # Direct planetodetic -> cesium rejected
        with self.assertRaises(mc.CoordinateValidationError):
            mc.planetocentric_to_cesium_slot(od)  # type: ignore[arg-type]
        with self.assertRaises(mc.CoordinateValidationError):
            mc.TransformStep("planetodetic_to_cesium_linear_slot_v1", "planetodetic_mars2000", "cesium_linear_angle_slot")  # type: ignore[arg-type]

        # Reversed history rejected
        with self.assertRaises(mc.CoordinateValidationError):
            mc.CesiumRenderingCoord(
                lat_deg=18.4,
                lon_deg=77.4,
                source=_odetic_source(),
                history=(
                    mc.TransformStep("planetocentric_to_cesium_linear_slot_v1", "planetocentric_mars2000", "cesium_linear_angle_slot"),
                    mc.TransformStep("planetodetic_to_planetocentric_surface_v1", "planetodetic_mars2000", "planetocentric_mars2000"),
                ),
            )

        # Duplicate consecutive transform rejected
        with self.assertRaises(mc.CoordinateValidationError):
            step = mc.TransformStep("planetocentric_to_planetodetic_surface_v1", "planetocentric_mars2000", "planetodetic_mars2000")
            mc.validate_history(_ocentric_source(), "planetodetic_mars2000", (step, step))

        # M-1: Non-consecutive cyclic duplicate transform rejected
        with self.assertRaises(mc.CoordinateValidationError):
            s_oc_od = mc.TransformStep("planetocentric_to_planetodetic_surface_v1", "planetocentric_mars2000", "planetodetic_mars2000")
            s_od_oc = mc.TransformStep("planetodetic_to_planetocentric_surface_v1", "planetodetic_mars2000", "planetocentric_mars2000")
            mc.validate_history(_ocentric_source(), "planetodetic_mars2000", (s_oc_od, s_od_oc, s_oc_od))

        # M-2: Public constructors cannot forge independently_verified status
        with self.assertRaises(mc.CoordinateValidationError):
            mc.GeographicSourceProvenance(
                raw_lat_deg=18.4446,
                raw_lon_deg=77.4509,
                latitude_convention="planetocentric",
                source_id="forged",
                source_crs="Mars_2000",
                elevation_reference="surface_h_eq_0",
                verification_status="independently_verified",
            )
        with self.assertRaises(mc.CoordinateValidationError):
            axes = (mc.CrsAxisDescriptor("Easting", "east", "m"), mc.CrsAxisDescriptor("Northing", "north", "m"))
            mc.ProjectedSourceProvenance(
                source_kind="projected_crs_source",
                crs_id="CRS_FORGED",
                linear_unit="m",
                axis_order=axes,
                original_x=100.0,
                original_y=200.0,
                verification_status="independently_verified",
            )
        with self.assertRaises(mc.CoordinateValidationError):
            mc._create_registry_verified_geographic_source(
                raw_lat_deg=18.4446,
                raw_lon_deg=77.4509,
                latitude_convention="planetocentric",
                source_id="forged",
                source_crs="Mars_2000",
                elevation_reference="surface_h_eq_0",
                _registry_token=object(),
            )
        reg_src = mc._create_registry_verified_geographic_source(
            raw_lat_deg=18.4446,
            raw_lon_deg=77.4509,
            latitude_convention="planetocentric",
            source_id="trusted_test",
            source_crs="Mars_2000",
            elevation_reference="surface_h_eq_0",
            _registry_token=mc._INTERNAL_REGISTRY_TOKEN,
        )
        self.assertEqual(reg_src.verification_status, "independently_verified")

        # Unknown coord blocked from verified geodesic solver
        unk = mc.UnknownCoord(lat_deg=18.4, lon_deg=77.4, source=_unknown_source())
        with self.assertRaises(mc.CoordinateValidationError):
            mc.mars_geodesic_solve_verified(unk, oc)  # type: ignore[arg-type]
        with self.assertRaises(mc.CoordinateValidationError):
            mc.mars_geodesic_solve_verified(cs, oc)  # type: ignore[arg-type]

    def test_unknown_provenance_cannot_forge_history(self) -> None:
        with self.assertRaises(mc.CoordinateValidationError):
            mc.UnknownCoord(
                lat_deg=18.4,
                lon_deg=77.4,
                source=_unknown_source(),
                history=(mc.TransformStep("planetocentric_to_cesium_linear_slot_v1", "planetocentric_mars2000", "cesium_linear_angle_slot"),),
            )


class MarsConversionAndGeodesicTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.fixture_bytes = FIXTURE_PATH.read_bytes()
        cls.fixture_text = cls.fixture_bytes.decode("utf-8")
        cls.fixture = json.loads(cls.fixture_text)

    def test_fixture_formatting_and_certificate_metadata(self) -> None:
        self.assertFalse(self.fixture_bytes.startswith(b"\xef\xbb\xbf"), "UTF-8 BOM forbidden")
        self.assertNotIn("\r\n", self.fixture_text, "CRLF forbidden; must use LF")
        self.assertTrue(self.fixture_text.endswith("\n") and not self.fixture_text.endswith("\n\n"))
        self.assertNotIn("-0.0000000", self.fixture_text)
        meta = self.fixture["metadata"]
        self.assertEqual(meta["reference_formula"], "S5_rev8_factored")
        self.assertEqual(meta["analytic_certificate"]["b_pub_m_per_rad"], "2.041361966e-8")
        self.assertEqual(meta["analytic_certificate"]["b_clean_m_per_rad"], "2.0413620e-8")
        self.assertEqual(meta["analytic_certificate"]["full_meridian_truncation_bound_m"], "6.4131279e-8")
        self.assertEqual(meta["series_truncation_bounds_certified_upper"]["machin_pi_k54_k16"], "9.567e-78")
        self.assertEqual(meta["series_truncation_bounds_certified_upper"]["sin_pi_over_4_k27"], "1.338e-79")
        self.assertEqual(meta["series_truncation_bounds_certified_upper"]["cos_pi_over_4_k28"], "1.876e-81")
        self.assertEqual(meta["series_truncation_bounds_certified_upper"]["reduced_atan_m6_k20_times64"], "6.919e-79")

    def test_surface_conversion_round_trip_and_invalid_inputs(self) -> None:
        for row in self.fixture["conversion_vectors"]:
            psi = float(row["planetocentric_lat_deg"])
            phi = mc.planetocentric_deg_to_planetodetic_deg(psi)
            self.assertLessEqual(abs(phi - float(row["planetodetic_lat_deg"])), 1e-12)
            rt = mc.planetodetic_deg_to_planetocentric_deg(phi)
            self.assertLessEqual(abs(rt - psi), 1e-13, f"Round-trip failed for psi={psi}")
            if psi < 0:
                self.assertLess(phi, 0)
            elif psi > 0:
                self.assertGreater(phi, 0)
            else:
                self.assertEqual(phi, 0.0)
        for bad in (float("nan"), float("inf"), float("-inf"), 90.0001, -90.0001):
            with self.assertRaises(mc.CoordinateValidationError):
                mc.planetocentric_deg_to_planetodetic_rad(bad)

    def test_exact_pole_coincident_antipodal_and_equatorial_fixture_parity(self) -> None:
        for group_name in ("exact_pole_vectors", "coincident_vectors", "antipodal_vectors", "equatorial_vectors"):
            for vec in self.fixture[group_name]:
                with self.subTest(vector=vec["id"]):
                    res = mc.mars_geodesic_solve_from_planetocentric(
                        vec["from_lat_deg"],
                        vec["from_lon_deg"],
                        vec["to_lat_deg"],
                        vec["to_lon_deg"],
                    )
                    self.assertLessEqual(abs(res.distance_m - vec["expected_distance_m"]), 1e-6)
                    self.assertEqual(res.actual_method, vec["expected_method"])
                    self.assertEqual(res.bearing_status, vec["expected_bearing_status"])
                    self.assertEqual(res.converged, vec["expected_converged"])
                    self.assertEqual(res.fallback_used, vec["expected_fallback_used"])
                    if "expected_iterations" in vec:
                        self.assertEqual(res.convergence_iterations, vec["expected_iterations"])
                    if vec["expected_initial_bearing_deg"] is None:
                        self.assertIsNone(res.initial_bearing_deg)
                    else:
                        self.assertAlmostEqual(res.initial_bearing_deg or 0.0, vec["expected_initial_bearing_deg"], places=4)

    def test_simpson_refinement_n2000_vs_n4000(self) -> None:
        full_2000 = mc.mars_exact_meridional_arc_m(-math.pi / 2.0, math.pi / 2.0, subintervals=2000)
        full_4000 = mc.mars_exact_meridional_arc_m(-math.pi / 2.0, math.pi / 2.0, subintervals=4000)
        self.assertLessEqual(abs(full_4000 - full_2000), 2.61e-8)

    def test_near_antipodal_vincenty_fallback_or_converged_invariants(self) -> None:
        res = mc.mars_geodesic_solve_from_planetodetic(0.0, 0.0, 0.0001, 179.9999)
        self.assertGreater(res.distance_m, 10_000_000.0)
        self.assertEqual(res.fallback_used, res.actual_method == "spherical_mean_radius_fallback")
        if res.fallback_used:
            self.assertFalse(res.converged)
            self.assertEqual(res.bearing_status, "defined_spherical_fallback")
            self.assertIsNotNone(res.initial_bearing_deg)


if __name__ == "__main__":
    unittest.main()
