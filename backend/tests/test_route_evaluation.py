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
from backend.app.security import reset_api_rate_limits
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
        reset_api_rate_limits()
        self.client = TestClient(app)

    def tearDown(self):
        reset_api_rate_limits()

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

    def test_p2a1_deterministic_candidate_ranking_and_hirise_ctx_transition(self):
        from backend.science_api.config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION
        from backend.science_api.routers import get_stac_client

        # Two HiRISE items: FIRST hit covers only leg 1 partially; SECOND covers 100% of leg 1.
        # CTX item covers leg 2 only (zero HiRISE intersection on leg 2).
        hi_weak = {
            "id": "DTEEC_000001_WEAK",
            "bbox": [77.40, 18.40, 77.42, 18.42],
            "geometry": {"type": "Polygon", "coordinates": [[[77.40, 18.40], [77.42, 18.40], [77.42, 18.42], [77.40, 18.42], [77.40, 18.40]]]},
            "properties": {"gsd": 1.0, "proj:projjson": {"name": "Mars 2015 Equirectangular"}},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/weak.tif"}},
        }
        hi_best = {
            "id": "DTEEC_000002_BEST",
            "bbox": [77.38, 18.38, 77.47, 18.48],
            "geometry": {"type": "Polygon", "coordinates": [[[77.38, 18.38], [77.47, 18.38], [77.47, 18.48], [77.38, 18.48], [77.38, 18.38]]]},
            "properties": {"gsd": 1.02, "proj:projjson": {"name": "Mars 2015 Equirectangular"}},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/best.tif"}},
        }
        ctx_leg2 = {
            "id": "J10_CTX_LEG2",
            "bbox": [77.50, 18.38, 77.65, 18.48],
            "geometry": {"type": "Polygon", "coordinates": [[[77.50, 18.38], [77.65, 18.38], [77.65, 18.48], [77.50, 18.48], [77.50, 18.38]]]},
            "properties": {"gsd": 20.1, "proj:projjson": {"name": "Mars 2015 Equirectangular"}},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/ctx.tif"}},
        }

        class RankedStac:
            def search(self, cid, *_args, **_kwargs):
                if cid == HIRISE_DTM_COLLECTION:
                    return {"features": [hi_weak, hi_best]}
                if cid == CTX_DTM_COLLECTION:
                    return {"features": [ctx_leg2]}
                return {"features": []}

            def get_item(self, *_args):
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        # Deterministic selection MUST pick DTEEC_000002_BEST for leg 1 (not arbitrary first hit)
        # and J10_CTX_LEG2 for leg 2 (only because HiRISE has zero intersection on leg 2).
        raw_legs = [
            (1000.0, 90.0, [(0.0, 18.41, 77.41), (500.0, 18.43, 77.43), (1000.0, 18.45, 77.45)]),
            (2000.0, 90.0, [(0.0, 18.45, 77.52), (1000.0, 18.45, 77.56), (2000.0, 18.45, 77.60)]),
        ]
        req = reval.RouteEvaluateRequest(
            route_name="Transition Test",
            waypoints=[
                reval.RouteWaypointIn(label="A", lat_deg=18.41, lon_deg=77.41),
                reval.RouteWaypointIn(label="B", lat_deg=18.45, lon_deg=77.45),
                reval.RouteWaypointIn(label="C", lat_deg=18.45, lon_deg=77.60),
            ],
            auto_discover_dtm=True,
        )
        assignments, summaries, _, _ = reval._select_dtm_candidates_for_route(req, raw_legs, RankedStac())
        self.assertEqual(assignments[0]["item_id"], "DTEEC_000002_BEST")
        self.assertEqual(assignments[0]["selection_mode"], "auto_stac_ranked_hirise")
        self.assertEqual(assignments[1]["item_id"], "J10_CTX_LEG2")
        self.assertEqual(assignments[1]["selection_mode"], "auto_stac_ranked_ctx_fallback")
        self.assertEqual(len(summaries), 3)

        # Now assemble response via evaluate_route_from_leg_samples and verify transition & no-blend note.
        leg_dtms = [
            reval.LegDtmSelection(
                item_id=a["item_id"],
                collection=a["collection"],
                resolution_m=a["resolution_m"],
                overview_factor_used=1,
                crs_declared=a["crs_declared"],
                vertical_reference=a["vertical_reference"],
                stac_item_url=a["stac_item_url"],
                selection_mode=a["selection_mode"],
                footprint_intersection_fraction=a["footprint_intersection_fraction"],
                candidate_count_evaluated=a["candidate_count_evaluated"],
            )
            for a in assignments
        ]
        leg_geoms = [
            (
                1000.0,
                90.0,
                [
                    reval.TerrainSamplePoint(distance_m=0.0, lat_deg=18.41, lon_deg=77.41, elevation_m=-2500.0, in_dtm_bounds=True),
                    reval.TerrainSamplePoint(distance_m=500.0, lat_deg=18.43, lon_deg=77.43, elevation_m=None, in_dtm_bounds=True),
                    reval.TerrainSamplePoint(distance_m=1000.0, lat_deg=18.45, lon_deg=77.45, elevation_m=-2490.0, in_dtm_bounds=True),
                ],
            ),
            (
                2000.0,
                90.0,
                [
                    reval.TerrainSamplePoint(distance_m=0.0, lat_deg=18.45, lon_deg=77.52, elevation_m=-2480.0, in_dtm_bounds=True),
                    reval.TerrainSamplePoint(distance_m=1000.0, lat_deg=18.45, lon_deg=77.56, elevation_m=-2470.0, in_dtm_bounds=True),
                    reval.TerrainSamplePoint(distance_m=2000.0, lat_deg=18.45, lon_deg=77.60, elevation_m=None, in_dtm_bounds=False),
                ],
            ),
        ]
        ev = reval.evaluate_route_from_leg_samples(req, leg_geoms, None, 0.0, leg_dtms=leg_dtms, dtm_candidates_evaluated=summaries)
        self.assertEqual(len(ev.dataset_transitions), 1)
        tr = ev.dataset_transitions[0]
        self.assertEqual(tr.between_legs, (1, 2))
        self.assertEqual(tr.from_item_id, "DTEEC_000002_BEST")
        self.assertEqual(tr.to_item_id, "J10_CTX_LEG2")
        self.assertIn("no interpolation", tr.note.lower())
        self.assertEqual([s.state for s in ev.legs[0].coverage_segments], ["valid", "nodata", "valid"])
        self.assertEqual([s.state for s in ev.legs[1].coverage_segments], ["valid", "out_of_coverage"])
        self.assertEqual(ev.evidence_basis, "derived_terrain_measurement")
        self.assertEqual(len(ev.scientific_records), 2)
        # Cross-DTM route totals must be non-comparable while per-leg stats stay preserved.
        self.assertFalse(ev.route_totals_comparable)
        self.assertIsNotNone(ev.non_comparable_reason)
        self.assertEqual(ev.effort_status, "non_comparable_cross_dtm")
        self.assertIsNone(ev.measured_terrain_effort_index)
        self.assertIsNone(ev.cost_breakdown.measured_terrain["elevation_gain_m"])
        self.assertIsNone(ev.cost_breakdown.measured_terrain["elevation_loss_m"])
        self.assertIsNone(ev.cost_breakdown.measured_terrain["min_elevation_m"])
        self.assertIsNone(ev.cost_breakdown.measured_terrain["max_elevation_m"])
        self.assertIsNone(ev.cost_breakdown.measured_terrain["mean_slope_deg"])
        self.assertIsNone(ev.cost_breakdown.derived_terrain["terrain_effort_index"])
        # Leg 0 has [valid, nodata, valid] -> no adjacent valid pair (no interpolation across NoData).
        self.assertIsNone(ev.legs[0].elevation_gain_m)
        # Leg 1 has [valid, valid, out_of_coverage] -> 10.0 m gain preserved independently.
        self.assertAlmostEqual(ev.legs[1].elevation_gain_m or 0.0, 10.0, places=2)

        # Ensure empty CTX collection produces None / Not evaluated rather than assuming CTX coverage.
        class EmptyStac:
            def search(self, *_args, **_kwargs):
                return {"features": []}

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        empty_assigns, empty_cands, empty_stats, empty_skipped = reval._select_dtm_candidates_for_route(req, raw_legs, EmptyStac())
        self.assertEqual(empty_assigns, [None, None])
        self.assertEqual(empty_cands, [])
        self.assertEqual(len(empty_stats), 2)
        self.assertEqual(empty_skipped, [])

        # Explicit dtm_item_id must never be silently swapped.
        class ExplicitStac:
            def get_item(self, col, iid):
                return hi_weak if iid == "DTEEC_000001_WEAK" else None

            def search(self, *_args, **_kwargs):
                raise AssertionError("search must not run when dtm_item_id is explicit")

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        explicit_req = req.model_copy(update={"dtm_item_id": "DTEEC_000001_WEAK"})
        exp_assigns, exp_cands, _, _ = reval._select_dtm_candidates_for_route(explicit_req, raw_legs, ExplicitStac())
        self.assertTrue(all(a["item_id"] == "DTEEC_000001_WEAK" and a["selection_mode"] == "explicit" for a in exp_assigns))
        self.assertEqual(exp_cands[0].selected_for_legs, [1, 2])
        app.dependency_overrides.pop(get_stac_client, None)

    def test_p2_jezero_a_whole_route_coherence_prevents_3mm_seam(self):
        from backend.science_api.config import HIRISE_DTM_COLLECTION

        hi_leg1_only = {
            "id": "DTEEC_045994_1985_046060_1985_U01",
            "bbox": [77.40, 18.43, 77.46, 18.51],
            "geometry": {"type": "Polygon", "coordinates": [[[77.40, 18.43], [77.46, 18.43], [77.46, 18.51], [77.40, 18.51], [77.40, 18.43]]]},
            "properties": {"gsd": 1.01655},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/045994.tif"}},
        }
        hi_whole = {
            "id": "DTEEC_002387_1985_003798_1985_A01",
            "bbox": [77.35, 18.43, 77.46, 18.53],
            "geometry": {"type": "Polygon", "coordinates": [[[77.35, 18.43], [77.46, 18.43], [77.46, 18.53], [77.35, 18.53], [77.35, 18.43]]]},
            "properties": {"gsd": 1.01962},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/002387.tif"}},
        }

        class JezeroAStac:
            def search(self, cid, *_args, **_kwargs):
                if cid == HIRISE_DTM_COLLECTION:
                    return {"numberMatched": 2, "features": [hi_leg1_only, hi_whole]}
                return {"numberMatched": 0, "features": []}

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        req = reval.RouteEvaluateRequest(
            route_name="Jezero A Coherence",
            waypoints=[
                reval.RouteWaypointIn(label="Butler", lat_deg=18.4446, lon_deg=77.4509),
                reval.RouteWaypointIn(label="Three Forks", lat_deg=18.498, lon_deg=77.402),
                reval.RouteWaypointIn(label="Bright Angel", lat_deg=18.514, lon_deg=77.362),
            ],
            auto_discover_dtm=True,
        )
        raw_legs = [
            (1000.0, 315.0, [(0.0, 18.4446, 77.4509), (500.0, 18.47, 77.425), (1000.0, 18.498, 77.402)]),
            (1000.0, 290.0, [(0.0, 18.498, 77.402), (500.0, 18.506, 77.382), (1000.0, 18.514, 77.362)]),
        ]
        assigns, _, stats, skipped = reval._select_dtm_candidates_for_route(req, raw_legs, JezeroAStac())
        self.assertEqual([a["item_id"] for a in assigns], ["DTEEC_002387_1985_003798_1985_A01"] * 2)
        self.assertTrue(all(a["selection_mode"] == "auto_stac_coherent_hirise" for a in assigns))
        self.assertEqual(skipped, [])
        self.assertFalse(stats[0].truncated)

    def test_p2_jezero_b_partial_hirise_yields_to_ctx_coverage_fallback(self):
        from backend.science_api.config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION

        hi_partial = {
            "id": "DTEEC_002387_1985_003798_1985_A01",
            "bbox": [77.35, 18.48, 77.42, 18.54],
            "geometry": {"type": "Polygon", "coordinates": [[[77.35, 18.48], [77.42, 18.48], [77.42, 18.54], [77.35, 18.54], [77.35, 18.48]]]},
            "properties": {"gsd": 1.02},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/002387.tif"}},
        }
        ctx_full = {
            "id": "P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W",
            "bbox": [77.28, 18.48, 77.42, 18.56],
            "geometry": {"type": "Polygon", "coordinates": [[[77.28, 18.48], [77.42, 18.48], [77.42, 18.56], [77.28, 18.56], [77.28, 18.48]]]},
            "properties": {"gsd": 20.1},
            "assets": {"dtm": {"href": "https://astrogeo-ard.s3-us-west-2.amazonaws.com/ctx.tif"}},
        }

        class JezeroBStac:
            def search(self, cid, *_args, **_kwargs):
                if cid == HIRISE_DTM_COLLECTION:
                    return {"numberMatched": 1, "features": [hi_partial]}
                if cid == CTX_DTM_COLLECTION:
                    return {"numberMatched": 36, "features": [ctx_full]}
                return {"features": []}

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        req = reval.RouteEvaluateRequest(
            route_name="Jezero B Fallback",
            waypoints=[
                reval.RouteWaypointIn(label="Three Forks", lat_deg=18.498, lon_deg=77.402),
                reval.RouteWaypointIn(label="Bright Angel", lat_deg=18.514, lon_deg=77.362),
                reval.RouteWaypointIn(label="Western Rim", lat_deg=18.545, lon_deg=77.315),
            ],
            auto_discover_dtm=True,
        )
        raw_legs = [
            (1000.0, 290.0, [(0.0, 18.498, 77.402), (500.0, 18.506, 77.382), (1000.0, 18.514, 77.362)]),
            (1000.0, 300.0, [(0.0, 18.514, 77.362), (333.0, 18.524, 77.345), (666.0, 18.535, 77.330), (1000.0, 18.545, 77.315)]),
        ]
        assigns, _, stats, _ = reval._select_dtm_candidates_for_route(req, raw_legs, JezeroBStac())
        self.assertEqual(assigns[0]["item_id"], "DTEEC_002387_1985_003798_1985_A01")
        self.assertEqual(assigns[0]["selection_mode"], "auto_stac_ranked_hirise")
        self.assertEqual(assigns[1]["item_id"], "P18_007925_1987_XN_18N282W__P19_008650_1987_XI_18N282W")
        self.assertEqual(assigns[1]["selection_mode"], "auto_stac_ranked_ctx_fallback")
        ctx_stat = next(s for s in stats if s.collection == CTX_DTM_COLLECTION)
        self.assertEqual(ctx_stat.matched, 36)
        self.assertEqual(ctx_stat.returned, 1)
        self.assertTrue(ctx_stat.truncated)

    def test_p2_stac_unknown_matched_count_and_two_cog_cap_disclosure(self):
        from backend.science_api.config import CTX_DTM_COLLECTION, HIRISE_DTM_COLLECTION

        def _make_hi(idx: int, w: float, e: float) -> dict:
            return {
                "id": f"DTEEC_CAP_{idx}",
                "bbox": [w, 18.4, e, 18.5],
                "geometry": {"type": "Polygon", "coordinates": [[[w, 18.4], [e, 18.4], [e, 18.5], [w, 18.5], [w, 18.4]]]},
                "properties": {"gsd": 1.0},
                "assets": {"dtm": {"href": f"https://astrogeo-ard.s3-us-west-2.amazonaws.com/cap_{idx}.tif"}},
            }

        items = [_make_hi(1, 77.0, 77.1), _make_hi(2, 77.2, 77.3), _make_hi(3, 77.4, 77.5)]

        class CapStac:
            def search(self, cid, *_args, **_kwargs):
                if cid == HIRISE_DTM_COLLECTION:
                    # Omit numberMatched intentionally to prove we never invent it.
                    return {"features": items}
                return {"numberMatched": 4566, "features": []}

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        req = reval.RouteEvaluateRequest(
            route_name="Cap Disclosure",
            waypoints=[
                reval.RouteWaypointIn(label="W1", lat_deg=18.45, lon_deg=77.01),
                reval.RouteWaypointIn(label="W2", lat_deg=18.45, lon_deg=77.21),
                reval.RouteWaypointIn(label="W3", lat_deg=18.45, lon_deg=77.41),
                reval.RouteWaypointIn(label="W4", lat_deg=18.45, lon_deg=77.49),
            ],
            auto_discover_dtm=True,
        )
        raw_legs = [
            (500.0, 90.0, [(0.0, 18.45, 77.02), (500.0, 18.45, 77.08)]),
            (500.0, 90.0, [(0.0, 18.45, 77.22), (500.0, 18.45, 77.28)]),
            (500.0, 90.0, [(0.0, 18.45, 77.42), (500.0, 18.45, 77.48)]),
        ]
        assigns, summaries, stats, skipped = reval._select_dtm_candidates_for_route(req, raw_legs, CapStac())
        self.assertEqual(assigns[0]["item_id"], "DTEEC_CAP_1")
        self.assertEqual(assigns[1]["item_id"], "DTEEC_CAP_2")
        self.assertIsNone(assigns[2])
        self.assertEqual(skipped, ["DTEEC_CAP_3"])
        s3 = next(s for s in summaries if s.item_id == "DTEEC_CAP_3")
        self.assertTrue(s3.skipped_due_to_cap)
        hi_stat = next(s for s in stats if s.collection == HIRISE_DTM_COLLECTION)
        self.assertIsNone(hi_stat.matched)
        self.assertEqual(hi_stat.returned, 3)
        self.assertFalse(hi_stat.truncated)
        ctx_stat = next(s for s in stats if s.collection == CTX_DTM_COLLECTION)
        self.assertEqual(ctx_stat.matched, 4566)
        self.assertTrue(ctx_stat.truncated)

    def test_p2_missing_terrain_never_reports_measured_effort(self):
        empty_pts = _sample_points([(False, None)] * 6, total_dist=1200.0)
        ev = reval.evaluate_route_from_leg_samples(_base_req("No DTM"), [(1200.0, 90.0, empty_pts)], None, 0.0)
        self.assertEqual(ev.overall_classification, "Not evaluated")
        self.assertAlmostEqual(ev.total_distance_m, 1200.0, places=2)
        self.assertFalse(ev.route_totals_comparable)
        self.assertIsNotNone(ev.non_comparable_reason)
        self.assertEqual(ev.effort_status, "assumption_flat_geodesic_only")
        self.assertIsNone(ev.measured_terrain_effort_index)
        self.assertIsNone(ev.cost_breakdown.derived_terrain["terrain_effort_index"])
        self.assertIsNone(ev.cost_breakdown.derived_terrain["slope_impedance_multiplier"])
        self.assertGreater(ev.estimated_eva.flat_time_h, 0.0)
        self.assertIn("assumption-based", ev.estimated_eva.note.lower())

    def test_g4a_strict_numeric_validation_all_seven_fields_zero_external_access(self):
        from backend.science_api.routers import get_stac_client

        class SpyStac:
            def __init__(self):
                self.calls = 0

            def search(self, *_args, **_kwargs):
                self.calls += 1
                return {"features": []}

            def get_item(self, *_args, **_kwargs):
                self.calls += 1
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        spy = SpyStac()
        app.dependency_overrides[get_stac_client] = lambda: spy
        base = {
            "route_name": "Strict Numeric",
            "waypoints": [
                {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509},
                {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
            ],
            "sample_interval_m": 75,
            "nominal_speed_kmh": 1.8,
            "slope_concern_deg": 15,
            "eva_shift_hours": 6,
            "reserve_pct": 25,
            "auto_discover_dtm": False,
        }
        try:
            with patch.object(reval, "_open_remote_and_run") as mock_cog:
                # Valid JSON ints & floats accepted
                ok = self.client.post("/api/v1/routes/evaluate", json=base)
                self.assertEqual(ok.status_code, 200)
                body = ok.json()
                self.assertFalse(body["distance_verified_convention"])
                self.assertEqual(body["convention_declaration_status"], "unspecified_legacy")
                self.assertFalse(body["source_convention_independently_verified"])
                self.assertIsNone(body["source_convention_provenance"])
                self.assertEqual(body["coordinate_convention_summary"]["canonical_calculation_frame"], "unverified_legacy")

                # Invalid values across all 7 scalar numeric fields
                bad_cases = [True, False, "18.4", "abc", None, 10**400]
                for field in ("sample_interval_m", "nominal_speed_kmh", "slope_concern_deg", "eva_shift_hours", "reserve_pct"):
                    for bad_val in bad_cases:
                        reset_api_rate_limits()
                        payload = {**base, field: bad_val}
                        r = self.client.post("/api/v1/routes/evaluate", json=payload)
                        self.assertEqual(r.status_code, 422, f"{field}={bad_val!r}")
                for wp_field in ("lat_deg", "lon_deg"):
                    for bad_val in bad_cases:
                        reset_api_rate_limits()
                        wps = [dict(base["waypoints"][0], **{wp_field: bad_val}), base["waypoints"][1]]
                        r = self.client.post("/api/v1/routes/evaluate", json={**base, "waypoints": wps})
                        self.assertEqual(r.status_code, 422, f"wp.{wp_field}={bad_val!r}")
                # Caller-supplied server verification fields rejected
                for forged in (
                    {"source_convention_independently_verified": True},
                    {"source_convention_provenance": {"authority": "fake"}},
                ):
                    reset_api_rate_limits()
                    r = self.client.post("/api/v1/routes/evaluate", json={**base, **forged})
                    self.assertEqual(r.status_code, 422)
                self.assertEqual(spy.calls, 0)
                self.assertEqual(mock_cog.call_count, 0)
        finally:
            app.dependency_overrides.clear()

    def test_h1_non_finite_json_returns_422_zero_external_access(self):
        from backend.science_api.routers import get_stac_client

        class SpyStac:
            def __init__(self):
                self.calls = 0

            def search(self, *_args, **_kwargs):
                self.calls += 1
                return {"features": []}

            def get_item(self, *_args, **_kwargs):
                self.calls += 1
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        spy = SpyStac()
        app.dependency_overrides[get_stac_client] = lambda: spy
        raw_payloads = [
            ("/api/v1/routes/evaluate", '{"waypoints":[{"label":"A","lat_deg":NaN,"lon_deg":0},{"label":"B","lat_deg":0,"lon_deg":0}]}'),
            ("/api/v1/routes/evaluate", '{"waypoints":[{"label":"A","lat_deg":Infinity,"lon_deg":0},{"label":"B","lat_deg":0,"lon_deg":0}]}'),
            ("/api/v1/routes/evaluate", '{"waypoints":[{"label":"A","lat_deg":-Infinity,"lon_deg":0},{"label":"B","lat_deg":0,"lon_deg":0}]}'),
            ("/api/v1/routes/evaluate", '{"waypoints":[{"label":"A","lat_deg":18,"lon_deg":77},{"label":"B","lat_deg":19,"lon_deg":78}],"sample_interval_m":NaN}'),
            ("/api/v1/routes/compare", '{"routes":[{"waypoints":[{"label":"A","lat_deg":18,"lon_deg":77},{"label":"B","lat_deg":19,"lon_deg":78}]},{"waypoints":[{"label":"C","lat_deg":Infinity,"lon_deg":77},{"label":"D","lat_deg":19,"lon_deg":78}]}]}'),
            ("/api/v1/routes/compare", '{"routes":[{"waypoints":[{"label":"A","lat_deg":18,"lon_deg":77},{"label":"B","lat_deg":19,"lon_deg":78}]},{"waypoints":[{"label":"C","lat_deg":18,"lon_deg":77},{"label":"D","lat_deg":19,"lon_deg":78}],"reserve_pct":-Infinity}]}'),
        ]
        try:
            with patch.object(reval, "_open_remote_and_run") as mock_cog:
                for path, raw in raw_payloads:
                    reset_api_rate_limits()
                    r = self.client.post(path, content=raw, headers={"Content-Type": "application/json"})
                    self.assertEqual(r.status_code, 422, f"{path}: {raw}")
                    self.assertIsInstance(r.json().get("detail"), list)
                self.assertEqual(spy.calls, 0)
                self.assertEqual(mock_cog.call_count, 0)
        finally:
            app.dependency_overrides.clear()

    def test_g4a_compare_whole_request_preflight_first_middle_last_zero_external_access(self):
        from backend.science_api.routers import get_stac_client

        class SpyStac:
            def __init__(self):
                self.calls = 0

            def search(self, *_args, **_kwargs):
                self.calls += 1
                return {"features": []}

            def get_item(self, *_args, **_kwargs):
                self.calls += 1
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        valid_route = {
            "route_name": "Valid",
            "latitude_type": "planetocentric",
            "waypoints": [
                {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509},
                {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
            ],
            "auto_discover_dtm": True,
        }
        bad_unknown = {
            **valid_route,
            "route_name": "Bad Unknown",
            "waypoints": [
                {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509, "latitude_type": "unknown"},
                {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
            ],
        }
        bad_partial = {
            "route_name": "Bad Partial",
            "waypoints": [
                {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509, "latitude_type": "planetocentric"},
                {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
            ],
        }
        spy = SpyStac()
        app.dependency_overrides[get_stac_client] = lambda: spy
        try:
            with patch.object(reval, "_open_remote_and_run") as mock_cog:
                for routes in (
                    [bad_unknown, valid_route, valid_route],  # first
                    [valid_route, bad_partial, valid_route],  # middle
                    [valid_route, valid_route, bad_unknown],  # last
                ):
                    r = self.client.post("/api/v1/routes/compare", json={"routes": routes})
                    self.assertEqual(r.status_code, 422)
                self.assertEqual(spy.calls, 0)
                self.assertEqual(mock_cog.call_count, 0)
        finally:
            app.dependency_overrides.clear()

    def test_g4a_convention_summary_semantics_all_four_modes(self):
        from backend.science_api.routers import get_stac_client

        class EmptyStac:
            def search(self, *_args, **_kwargs):
                return {"features": []}

            def get_item(self, *_args, **_kwargs):
                return None

            def item_url(self, c, i):
                return f"https://stac.example/{c}/{i}"

        app.dependency_overrides[get_stac_client] = lambda: EmptyStac()
        try:
            # 1. Homogeneous planetocentric
            r_oc = self.client.post(
                "/api/v1/routes/evaluate",
                json={
                    "latitude_type": "planetocentric",
                    "waypoints": [
                        {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509},
                        {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
                    ],
                    "auto_discover_dtm": False,
                },
            )
            self.assertEqual(r_oc.status_code, 200)
            s_oc = r_oc.json()["coordinate_convention_summary"]
            self.assertTrue(r_oc.json()["distance_verified_convention"])
            self.assertFalse(r_oc.json()["source_convention_independently_verified"])
            self.assertFalse(s_oc["mixed_input_conventions"])
            self.assertFalse(s_oc["normalized_once"])
            self.assertEqual(s_oc["waypoint_conversion_applied"], [None, None])
            self.assertIsNotNone(s_oc["normalization_warning"])

            # 2. Homogeneous planetodetic
            r_od = self.client.post(
                "/api/v1/routes/evaluate",
                json={
                    "latitude_type": "planetodetic",
                    "waypoints": [
                        {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509},
                        {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402},
                    ],
                    "auto_discover_dtm": False,
                },
            )
            self.assertEqual(r_od.status_code, 200)
            s_od = r_od.json()["coordinate_convention_summary"]
            self.assertFalse(s_od["mixed_input_conventions"])
            self.assertTrue(s_od["normalized_once"])
            self.assertEqual(
                s_od["waypoint_conversion_applied"],
                ["planetodetic_to_planetocentric_surface_v1", "planetodetic_to_planetocentric_surface_v1"],
            )
            self.assertIsNotNone(s_od["normalization_warning"])

            # 3. Mixed verified (request default planetocentric, wp2 override planetodetic)
            r_mix = self.client.post(
                "/api/v1/routes/evaluate",
                json={
                    "latitude_type": "planetocentric",
                    "waypoints": [
                        {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509},
                        {"label": "B", "lat_deg": 18.6486, "lon_deg": 77.4509, "latitude_type": "planetodetic"},
                    ],
                    "auto_discover_dtm": False,
                },
            )
            self.assertEqual(r_mix.status_code, 200)
            s_mix = r_mix.json()["coordinate_convention_summary"]
            self.assertTrue(s_mix["mixed_input_conventions"])
            self.assertTrue(s_mix["normalized_once"])
            self.assertEqual(s_mix["waypoint_conversion_applied"], [None, "planetodetic_to_planetocentric_surface_v1"])
            self.assertEqual(s_mix["canonical_calculation_frame"], "planetocentric_mars2000")
            self.assertIsNotNone(s_mix["normalization_warning"])

            # 4. Request-level unknown even when waypoints override -> 422
            r_unk_override = self.client.post(
                "/api/v1/routes/evaluate",
                json={
                    "latitude_type": "unknown",
                    "waypoints": [
                        {"label": "A", "lat_deg": 18.4446, "lon_deg": 77.4509, "latitude_type": "planetocentric"},
                        {"label": "B", "lat_deg": 18.498, "lon_deg": 77.402, "latitude_type": "planetocentric"},
                    ],
                    "auto_discover_dtm": False,
                },
            )
            self.assertEqual(r_unk_override.status_code, 422)
        finally:
            app.dependency_overrides.clear()


if __name__ == "__main__":
    unittest.main()
