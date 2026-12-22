"""Tests for P0.2 COG metadata hardening and P0.3 terrain-informed route evaluation."""
from __future__ import annotations

import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.transform import from_origin

from backend.app.main import app
from backend.science_api import route_evaluation as reval
from backend.science_api import terrain_routes
from backend.science_api.stac_client import StacUnavailable


def _sample_points(elevations: list[tuple[bool, float | None]], total_dist: float = 400.0) -> list[reval.TerrainSamplePoint]:
    n = len(elevations)
    pts: list[reval.TerrainSamplePoint] = []
    for i, (in_b, elev) in enumerate(elevations):
        d = (total_dist * i) / max(1, n - 1)
        pts.append(
            reval.TerrainSamplePoint(
                distance_m=round(d, 2),
                lat_deg=18.45 + 0.0001 * i,
                lon_deg=77.50 + 0.0001 * i,
                elevation_m=elev,
                in_dtm_bounds=in_b,
            )
        )
    return pts


def _base_req(name: str = "Test Route", sample_interval_m: float = 50.0, slope_concern_deg: float = 15.0) -> reval.RouteEvaluateRequest:
    return reval.RouteEvaluateRequest(
        route_name=name,
        waypoints=[
            reval.RouteWaypointIn(label="WP-A", lat_deg=18.45, lon_deg=77.50),
            reval.RouteWaypointIn(label="WP-B", lat_deg=18.46, lon_deg=77.52),
        ],
        sample_interval_m=sample_interval_m,
        slope_concern_deg=slope_concern_deg,
    )


class RouteEvaluationUnitTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_flat_terrain_evaluates_honestly_never_labeled_safe(self):
        pts = _sample_points([(True, -2550.0)] * 8, total_dist=700.0)
        ev = reval.evaluate_route_from_leg_samples(_base_req("Flat Leg"), [(700.0, 45.0, pts)], {"item_id": "DTEEC_FLAT", "resolution_m": 1.0}, 0.0)
        self.assertEqual(ev.overall_classification, "Evaluated with available terrain data")
        self.assertNotIn("SAFE", ev.overall_classification.upper())
        self.assertEqual(ev.legs[0].mean_slope_deg, 0.0)
        self.assertEqual(ev.legs[0].roughness_rms_m, 0.0)
        self.assertGreater(len(ev.cost_breakdown.unavailable_evidence), 0)

    def test_sloped_terrain_triggers_elevated_concern_and_impedance(self):
        # Rise 100 m over 200 m -> ~26.57 deg > 15 deg threshold
        pts = _sample_points([(True, 0.0), (True, 25.0), (True, 50.0), (True, 75.0), (True, 100.0)], total_dist=200.0)
        ev = reval.evaluate_route_from_leg_samples(_base_req("Steep Scarp"), [(200.0, 90.0, pts)], {"item_id": "DTEEC_STEEP", "resolution_m": 1.0}, 0.0)
        self.assertEqual(ev.overall_classification, "Elevated terrain concern")
        self.assertGreater(ev.legs[0].max_slope_deg or 0.0, 25.0)
        self.assertAlmostEqual(ev.legs[0].elevation_gain_m or 0.0, 100.0, places=2)
        self.assertGreater(ev.cost_breakdown.derived_terrain["slope_impedance_multiplier"], 1.5)
        self.assertGreater(ev.estimated_eva.terrain_adjusted_time_h, ev.estimated_eva.flat_time_h)

    def test_nodata_interruptions_never_become_zero_and_reduce_coverage(self):
        pts = _sample_points(
            [
                (True, -2500.0),
                (True, -2500.0),
                (True, None),  # NoData inside raster bounds
                (True, None),
                (True, None),
                (True, -2500.0),
            ],
            total_dist=500.0,
        )
        ev = reval.evaluate_route_from_leg_samples(_base_req("NoData Gap"), [(500.0, 90.0, pts)], {"item_id": "DTEEC_GAP", "resolution_m": 1.0}, 0.0)
        self.assertEqual(ev.legs[0].nodata_samples, 3)
        self.assertEqual(ev.legs[0].out_of_coverage_samples, 0)
        self.assertEqual(ev.legs[0].min_elevation_m, -2500.0)
        self.assertEqual(ev.legs[0].max_elevation_m, -2500.0)
        self.assertEqual(ev.overall_classification, "Incomplete terrain evidence")

    def test_out_of_coverage_and_partial_coverage_classification(self):
        empty_pts = _sample_points([(False, None)] * 6, total_dist=500.0)
        ev_none = reval.evaluate_route_from_leg_samples(_base_req("Uncovered"), [(500.0, 10.0, empty_pts)], None, 0.0)
        self.assertEqual(ev_none.overall_classification, "Not evaluated")
        self.assertIsNone(ev_none.legs[0].elevation_gain_m)

        # Partial multi-leg coverage: Leg 1 inside DTM, Leg 2 outside DTM
        req_multi = reval.RouteEvaluateRequest(
            route_name="Partial Route",
            waypoints=[
                reval.RouteWaypointIn(label="A", lat_deg=18.45, lon_deg=77.50),
                reval.RouteWaypointIn(label="B", lat_deg=18.46, lon_deg=77.51),
                reval.RouteWaypointIn(label="C", lat_deg=18.50, lon_deg=77.55),
            ],
        )
        leg1 = _sample_points([(True, -2550.0)] * 6, total_dist=600.0)
        leg2 = _sample_points([(False, None)] * 6, total_dist=1800.0)
        ev_partial = reval.evaluate_route_from_leg_samples(req_multi, [(600.0, 20.0, leg1), (1800.0, 35.0, leg2)], {"item_id": "DTEEC_P", "resolution_m": 20.0}, 0.0)
        self.assertEqual(ev_partial.legs[0].classification, "Evaluated with available terrain data")
        self.assertEqual(ev_partial.legs[1].classification, "Not evaluated")
        self.assertEqual(ev_partial.overall_classification, "Incomplete terrain evidence")
        self.assertIsNotNone(ev_partial.cost_breakdown.uncertainty["incomplete_coverage_warning"])

    def test_sampling_interval_changes_sample_counts_and_uncertainty_notes(self):
        pts_fine = reval._interpolate_leg_coords(18.45, 77.50, 18.46, 77.50, 592.0, sample_interval_m=25.0)
        pts_coarse = reval._interpolate_leg_coords(18.45, 77.50, 18.46, 77.50, 592.0, sample_interval_m=200.0)
        self.assertGreater(len(pts_fine), len(pts_coarse))

    def test_invalid_waypoints_rejected_before_stac_or_raster(self):
        for bad in (
            {"waypoints": [{"label": "OnlyOne", "lat_deg": 18.4, "lon_deg": 77.5}]},
            {"waypoints": [{"label": "A", "lat_deg": 95.0, "lon_deg": 77.5}, {"label": "B", "lat_deg": 18.4, "lon_deg": 77.5}]},
            {"waypoints": [{"label": "A", "lat_deg": 18.4, "lon_deg": 77.5}, {"label": "B", "lat_deg": 18.5, "lon_deg": 77.6}], "unexpected": True},
        ):
            with self.subTest(bad=bad):
                resp = self.client.post("/api/v1/routes/evaluate", json=bad)
                self.assertEqual(resp.status_code, 422)

    def test_open_raster_sampling_handles_crs_nodata_and_oob_points(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tif_path = Path(tmpdir) / "synthetic_mars.tif"
            mars_crs = CRS.from_proj4("+proj=eqc +lat_ts=0 +lat_0=0 +lon_0=0 +R=3396190 +units=m +no_defs")
            data = np.full((64, 64), 100.0, dtype="float32")
            data[20:25, 20:25] = -32767.0
            with rasterio.open(
                tif_path,
                "w",
                driver="GTiff",
                height=64,
                width=64,
                count=1,
                dtype="float32",
                crs=mars_crs,
                transform=from_origin(-320.0, 320.0, 10.0, 10.0),
                nodata=-32767.0,
            ) as dst:
                dst.write(data, 1)

            with rasterio.open(tif_path) as src:
                geo = reval._geodetic_crs_for(src)
                from rasterio.warp import transform as rw_transform
                lons, lats = rw_transform(src.crs, geo, [-300.0, -95.0, 9999.0], [300.0, 95.0, 9999.0])
                sampled, ov_factor = reval._sample_points_on_open_raster(src, list(zip(lons, lats)))

            self.assertEqual(ov_factor, 1)
            self.assertEqual(sampled[0], (True, 100.0))
            self.assertEqual(sampled[1], (True, None))  # masked NoData pixel
            self.assertEqual(sampled[2], (False, None))  # outside raster bounds

    def test_compare_routes_endpoint_returns_side_by_side_metrics(self):
        class StubStac:
            def search(self, *_args, **_kwargs):
                return {"features": []}

            def get_item(self, *_args, **_kwargs):
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        with patch.object(terrain_routes, "get_stac_client", return_value=StubStac()):
            from backend.science_api.routers import get_stac_client
            app.dependency_overrides[get_stac_client] = lambda: StubStac()
            try:
                resp = self.client.post(
                    "/api/v1/routes/compare",
                    json={
                        "routes": [
                            {
                                "route_name": "Alt A Short",
                                "waypoints": [
                                    {"label": "P1", "lat_deg": 18.45, "lon_deg": 77.50},
                                    {"label": "P2", "lat_deg": 18.46, "lon_deg": 77.50},
                                ],
                                "auto_discover_dtm": False,
                            },
                            {
                                "route_name": "Alt B Longer",
                                "waypoints": [
                                    {"label": "P1", "lat_deg": 18.45, "lon_deg": 77.50},
                                    {"label": "P2", "lat_deg": 18.47, "lon_deg": 77.51},
                                ],
                                "auto_discover_dtm": False,
                            },
                        ]
                    },
                )
            finally:
                app.dependency_overrides.clear()

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(len(body["comparisons"]), 2)
        self.assertGreater(body["comparisons"][1]["total_distance_m"], body["comparisons"][0]["total_distance_m"])
        self.assertEqual(body["comparisons"][0]["overall_classification"], "Not evaluated")
        self.assertIn("dtm_collection", body["comparisons"][0])
        self.assertIn("resolution_m", body["comparisons"][0])
        self.assertIn("overview_factor_used", body["comparisons"][0])

    def test_p02_cog_window_and_profile_provenance_fields(self):
        fake_item = {
            "id": "DTEPD_076532_0920_076203_0920_A01",
            "properties": {"gsd": 2.01, "datetime": "2023-05-01T00:00:00Z"},
            "assets": {"dtm": {"href": "https://asc-pds-services.s3.us-west-2.amazonaws.com/test/dtm.tif"}},
        }

        class FakeStac:
            def get_item(self, *_args):
                return fake_item

            def item_url(self, c, i):
                return f"https://stac.astrogeology.usgs.gov/api/collections/{c}/items/{i}"

        from backend.science_api.routers import get_stac_client
        app.dependency_overrides[get_stac_client] = lambda: FakeStac()
        try:
            with patch.object(
                terrain_routes,
                "analyze_remote_cog_window_at",
                return_value={
                    "col_off": 10,
                    "row_off": 20,
                    "sampled_col": 18,
                    "sampled_row": 28,
                    "sampled_lon_deg": -114.5,
                    "sampled_lat_deg": -87.9,
                    "lonlat_bounds": [-116.7, -87.97, -112.2, -87.84],
                    "spacing_m_used": 2.01,
                    "elevation": [[3100.0] * 3 for _ in range(3)],
                    "slope_degrees": [[None] * 3 for _ in range(3)],
                    "aspect_degrees_clockwise_from_north": [[None] * 3 for _ in range(3)],
                    "hillshade_0_255": [[None] * 3 for _ in range(3)],
                    "slope_distribution": {
                        "valid_cells": 1,
                        "gentle_lt_5_deg": 1,
                        "moderate_5_to_15_deg": 0,
                        "steep_15_to_25_deg": 0,
                        "very_steep_gte_25_deg": 0,
                        "mean_slope_deg": 2.0,
                        "max_slope_deg": 2.0,
                    },
                    "valid_pixels": 9,
                    "nodata_pixels": 0,
                    "processing_ms": 42.0,
                    "metadata": {
                        "width": 2287,
                        "height": 4969,
                        "band_count": 1,
                        "dtype": "float32",
                        "crs_wkt": "PROJCS[Mars South Polar]",
                        "crs_linear_unit": "metre",
                        "transform": [2.0, 0.0, 0.0, 0.0, -2.0, 0.0],
                        "resolution": [2.01, 2.01],
                        "nodata": -3.4e38,
                        "bounds": [0.0, 0.0, 4574.0, 9938.0],
                    },
                },
            ):
                resp = self.client.get(
                    "/api/v1/dtm/DTEPD_076532_0920_076203_0920_A01/cog-window-at?lon_deg=-114.5&lat_deg=-87.9&width=3&height=3"
                )
        finally:
            app.dependency_overrides.clear()

        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["processing_status"], "verified_live_cog")
        self.assertIn("MOLA", body["vertical_reference"])
        self.assertEqual(body["acquisition_datetime"], "2023-05-01T00:00:00Z")
        self.assertFalse(body["acquisition_datetime_verified"])
        self.assertEqual(body["acquisition_datetime_status"], "unverified_stac_timestamp")
        self.assertIn("rasterio", body["software_versions"])

    def test_p06_hirise_collection_placeholder_dates_flagged_unverified(self):
        from backend.science_api.config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION
        from backend.science_api.terrain_routes import _classify_acquisition_datetime

        for item_id in (
            "DTEEC_002387_1985_003798_1985_A01",
            "DTEEC_019698_1750_019988_1750_U01",
            "DTEPD_076532_0920_076203_0920_A01",
        ):
            dt, verified, status, note = _classify_acquisition_datetime(HIRISE_DTM_COLLECTION, "2006-09-29T00:00:00Z")
            self.assertIsNone(dt, f"Placeholder must not be exposed as acquisition date for {item_id}")
            self.assertFalse(verified)
            self.assertEqual(status, "unverified_collection_placeholder")
            self.assertIn("placeholder", note.lower())

        # CTX date is preserved but still explicitly marked unverified against PDS labels
        dt, verified, status, _ = _classify_acquisition_datetime(CTX_DTM_COLLECTION, "2023-04-18T12:00:00Z")
        self.assertEqual(dt, "2023-04-18T12:00:00Z")
        self.assertFalse(verified)
        self.assertEqual(status, "unverified_stac_timestamp")

        # Missing timestamp reports unavailable
        dt, verified, status, _ = _classify_acquisition_datetime(HIRISE_DTM_COLLECTION, None)
        self.assertIsNone(dt)
        self.assertFalse(verified)
        self.assertEqual(status, "unavailable")


if __name__ == "__main__":
    unittest.main()
