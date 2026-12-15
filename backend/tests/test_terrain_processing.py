from __future__ import annotations

import tempfile
import unittest
import os
import json
from pathlib import Path
from unittest.mock import patch

import numpy as np
import rasterio
from rasterio.transform import from_origin

from backend.science_api.dataset_registry import RasterDataset
from backend.science_api.terrain_processing import analyze_window, elevation_profile, statistics

NODATA = -3.4028226550889045e38


class RasterFixture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        cls.path = Path(cls.temp.name) / "synthetic.tif"
        cls.data = (np.indices((7, 7))[1] * 2).astype("float32")
        cls.data[5, 5] = NODATA
        with rasterio.open(cls.path, "w", driver="GTiff", width=7, height=7, count=1,
                           dtype="float32", crs="EPSG:3857", transform=from_origin(100, 200, 2, 2),
                           nodata=NODATA) as dst:
            dst.write(cls.data, 1)
        cls.dataset = RasterDataset(
            item_id="synthetic-test", path=cls.path, collection="test", instrument="test", mission="test",
            producer="test", target="Mars", region="fixture", elevation_units="m", vertical_datum="test",
            resolution_m_per_pixel=2, provenance=("synthetic unit-test fixture",),
        )

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_statistics_excludes_nodata(self):
        result = statistics(self.dataset)
        self.assertEqual(result["valid_pixels"], 48)
        self.assertEqual(result["nodata_pixels"], 1)
        self.assertAlmostEqual(result["minimum"], 0)
        self.assertAlmostEqual(result["maximum"], 12)
        self.assertAlmostEqual(result["mean"], float(self.data[self.data != NODATA].mean()), places=6)

    def test_assistant_context_uses_computed_raster_summaries_without_pixel_arrays(self):
        from backend.app.assistant import TerrainSummaryRequest, _collect_measured_context

        request = TerrainSummaryRequest(
            item_id="synthetic-test", col_off=1, row_off=1, width=3, height=3,
            profile_start_col=0, profile_start_row=0, profile_end_col=6, profile_end_row=6,
        )
        with patch("backend.app.assistant.get_dataset", return_value=self.dataset), \
             patch("backend.app.assistant.validate_raster"):
            measured = _collect_measured_context(request)
        self.assertEqual(measured["statistics"]["valid_pixels"], 48)
        self.assertEqual(measured["window"]["elevation"]["valid_cells"], 9)
        self.assertEqual(measured["profile"]["sample_count"], 7)
        self.assertIn("NoData", measured["provenance"]["nodata_treatment"])
        self.assertEqual(set(measured["window"]["elevation"]), {"valid_cells", "minimum", "maximum", "mean"})

    def test_horn_slope_aspect_and_hillshade(self):
        result = analyze_window(self.dataset, 1, 1, 3, 3, 270, 45)
        self.assertAlmostEqual(result["slope_degrees"][1][1], 45, places=5)
        self.assertAlmostEqual(result["aspect_degrees_clockwise_from_north"][1][1], 270, places=5)
        self.assertAlmostEqual(result["hillshade_0_255"][1][1], 255, places=4)
        self.assertEqual(result["slope_distribution"]["valid_cells"], 9)
        self.assertEqual(result["slope_distribution"]["very_steep_gte_25_deg"], 9)

    def test_aspect_is_null_on_flat_surface(self):
        flat = np.full((7, 7), 12, dtype="float32")
        with rasterio.open(self.path, "r+") as dst:
            dst.write(flat, 1)
        try:
            result = analyze_window(self.dataset, 2, 2, 3, 3)
            self.assertEqual(result["slope_degrees"][1][1], 0)
            self.assertIsNone(result["aspect_degrees_clockwise_from_north"][1][1])
        finally:
            with rasterio.open(self.path, "r+") as dst:
                dst.write(self.data, 1)

    def test_edges_and_incomplete_nodata_neighborhoods_are_null(self):
        result = analyze_window(self.dataset, 0, 0, 7, 7)
        self.assertIsNone(result["slope_degrees"][0][0])
        self.assertIsNone(result["slope_degrees"][5][4])
        self.assertIsNone(result["elevation"][5][5])

    def test_window_bounds_and_sizes_are_rejected(self):
        for args in ((6, 6, 2, 2), (-1, 0, 1, 1), (0, 0, 513, 1), (0, 0, 0, 1)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                analyze_window(self.dataset, *args)

    def test_profile_calculates_pixels_and_distance(self):
        result = elevation_profile(self.dataset, 0, 0, 6, 0, 7)
        self.assertEqual(len(result["samples"]), 7)
        self.assertEqual([p["elevation"] for p in result["samples"]], [0, 2, 4, 6, 8, 10, 12])
        self.assertEqual([p["distance_crs_units"] for p in result["samples"]], [0, 2, 4, 6, 8, 10, 12])

    def test_diagonal_profile_preserves_nodata_and_strips(self):
        with patch("backend.science_api.terrain_processing.MAX_WINDOW_CELLS", 9):
            result = elevation_profile(self.dataset, 0, 0, 6, 6, 7)
        self.assertEqual(len(result["samples"]), 7)
        self.assertIsNone(result["samples"][5]["elevation"])
        self.assertEqual(result["samples"][6]["elevation"], 12.0)

    def test_profile_invalid_inputs_rejected(self):
        with self.assertRaises(ValueError):
            elevation_profile(self.dataset, 0, 0, 7, 0, 4)
        with self.assertRaises(ValueError):
            elevation_profile(self.dataset, 0, 0, 1, 1, 1)

    def test_versioned_api_with_synthetic_raster_and_invalid_or_missing_data(self):
        from backend.science_api.dataset_registry import HIRISE_PRODUCT_ID
        from backend.science_api.terrain_routes import (
            _dataset,
            list_registered_dtms,
            product_provenance,
            product_statistics,
            profile,
            terrain_window,
        )
        from fastapi import HTTPException
        from backend.app.main import app

        api_paths = app.openapi()["paths"]
        self.assertIn("/health", api_paths)
        self.assertIn("/datasets", api_paths)
        self.assertIn("/dtm/{item_id}/metadata", api_paths)
        self.assertIn("/api/v1/dtm", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/statistics", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/window", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/profile", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/provenance", api_paths)
        from starlette.middleware.cors import CORSMiddleware
        cors = next(middleware for middleware in app.user_middleware if middleware.cls is CORSMiddleware)
        self.assertIn("http://localhost:5173", cors.kwargs["allow_origins"])

        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("MARSIGHT_DTM_PATH", None)
            with self.assertRaises(HTTPException) as missing:
                _dataset(HIRISE_PRODUCT_ID)
            unconfigured_prov = product_provenance(HIRISE_PRODUCT_ID)
            self.assertEqual(unconfigured_prov.raster_status, "unconfigured")
            self.assertIsNone(unconfigured_prov.raster)
            listed = list_registered_dtms()
            self.assertEqual(len(listed), 1)
            self.assertEqual(listed[0].raster_status, "unconfigured")
        self.assertEqual(missing.exception.status_code, 503)
        with self.assertRaises(HTTPException) as unknown_prov:
            product_provenance("NOT_REGISTERED")
        self.assertEqual(unknown_prov.exception.status_code, 404)
        with patch.dict(os.environ, {"MARSIGHT_DTM_PATH": str(self.path) + ".absent"}):
            with self.assertRaises(HTTPException) as absent_file:
                _dataset(HIRISE_PRODUCT_ID)
        self.assertEqual(absent_file.exception.status_code, 503)
        self.assertNotIn("absent", absent_file.exception.detail)
        with self.assertRaises(HTTPException) as unknown:
            _dataset("NOT_REGISTERED")
        self.assertEqual(unknown.exception.status_code, 404)
        with patch.dict(os.environ, {"MARSIGHT_DTM_PATH": str(self.path)}), \
             patch("backend.science_api.terrain_routes.validate_raster"):
            with self.assertRaises(HTTPException) as invalid_size:
                terrain_window(HIRISE_PRODUCT_ID, 0, 0, 513, 1)
            stats = product_statistics(HIRISE_PRODUCT_ID)
            window = terrain_window(HIRISE_PRODUCT_ID, 0, 0, 3, 3, 315.0, 45.0)
            profile_result = profile(HIRISE_PRODUCT_ID, 0, 0, 6, 0, 7)
            with self.assertRaises(HTTPException) as outside:
                terrain_window(HIRISE_PRODUCT_ID, 6, 6, 2, 2, 315.0, 45.0)
        self.assertEqual(stats.valid_pixels, 48)
        self.assertEqual(invalid_size.exception.status_code, 422)
        self.assertEqual(stats.product.vertical_datum, "Mars 2000 Datum; metres above the Martian equipotential surface")
        self.assertIn("Welford", stats.algorithm)
        self.assertEqual(stats.parameters["row_window_height"], 256)
        self.assertEqual(window.product.item_id, HIRISE_PRODUCT_ID)
        self.assertEqual(window.parameters["sun_azimuth_deg"], 315.0)
        window_json = window.model_dump(mode="json")
        self.assertIsNone(window_json["slope_degrees"][0][0])
        self.assertNotIn(str(self.path), json.dumps(window_json, allow_nan=False))
        self.assertEqual(profile_result.requested_samples, 7)
        self.assertEqual(profile_result.parameters["start_col"], 0)
        self.assertEqual([s.elevation for s in profile_result.samples], [0, 2, 4, 6, 8, 10, 12])
        self.assertEqual(outside.exception.status_code, 422)

    def test_remote_cog_window_and_profile_endpoints(self):
        from backend.science_api.config import HIRISE_DTM_COLLECTION, Settings
        from backend.science_api.raster_meta import AssetHostNotAllowed
        from backend.science_api.terrain_routes import remote_cog_profile_route, remote_cog_window
        from backend.tests.test_source_api import ASSET_URL, FakeStac, make_feature
        from fastapi import HTTPException
        from backend.app.main import app

        api_paths = app.openapi()["paths"]
        self.assertIn("/api/v1/dtm/{item_id}/cog-window", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/cog-profile", api_paths)

        stac = FakeStac(items={(HIRISE_DTM_COLLECTION, "DTM_A"): make_feature("DTM_A", gsd=2.0)})
        settings = Settings()

        def local_remote_runner(url, s, callback):
            from backend.science_api.raster_meta import check_asset_url
            check_asset_url(url, s)
            with rasterio.open(self.path) as src:
                return callback(src)

        with patch("backend.science_api.terrain_processing._open_remote_and_run", side_effect=local_remote_runner):
            win = remote_cog_window("DTM_A", "hirise_dtm", 1, 1, 3, 3, 270.0, 45.0, stac, settings)
            prof = remote_cog_profile_route("DTM_A", "hirise_dtm", 0, 0, 6, 6, 7, stac, settings)
            with self.assertRaises(HTTPException) as bad_bounds:
                remote_cog_window("DTM_A", "hirise_dtm", 5, 5, 4, 4, 315.0, 45.0, stac, settings)
        self.assertEqual(bad_bounds.exception.status_code, 422)
        self.assertAlmostEqual(win.slope_degrees[1][1], 45.0, places=5)
        self.assertEqual(win.slope_distribution.valid_cells, 9)
        self.assertGreaterEqual(win.processing_ms, 0.0)
        self.assertEqual(win.asset_url, ASSET_URL)
        self.assertIsNone(prof.samples[5].elevation)
        self.assertEqual(prof.samples[6].elevation, 12.0)

        bad_feature = make_feature("DTM_BAD")
        bad_feature["assets"]["dtm"]["href"] = "https://evil.example/dtm.tif"
        bad_stac = FakeStac(items={(HIRISE_DTM_COLLECTION, "DTM_BAD"): bad_feature})
        with self.assertRaises(HTTPException) as untrusted:
            remote_cog_window("DTM_BAD", "hirise_dtm", 0, 0, 3, 3, 315.0, 45.0, bad_stac, settings)
        self.assertEqual(untrusted.exception.status_code, 502)

    def test_geo_to_pixel_window_and_profile_endpoints(self):
        from rasterio.crs import CRS
        from rasterio.warp import transform as crs_transform
        from backend.science_api.config import HIRISE_DTM_COLLECTION, Settings
        from backend.science_api.terrain_routes import remote_cog_profile_between_route, remote_cog_window_at
        from backend.tests.test_source_api import FakeStac, make_feature
        from fastapi import HTTPException
        from backend.app.main import app

        api_paths = app.openapi()["paths"]
        self.assertIn("/api/v1/dtm/{item_id}/cog-window-at", api_paths)
        self.assertIn("/api/v1/dtm/{item_id}/cog-profile-between", api_paths)

        mars_eqc = CRS.from_proj4("+proj=eqc +lat_ts=0 +lat_0=0 +lon_0=0 +R=3396190 +units=m +no_defs")
        geo_crs = mars_eqc.geodetic_crs
        cx, cy = crs_transform(geo_crs, mars_eqc, [78.208], [18.155])
        geo_path = Path(self.temp.name) / "mars_eqc.tif"
        elev_grid = (np.indices((20, 20))[0] * 1.5 + np.indices((20, 20))[1] * 0.5).astype("float32")
        with rasterio.open(
            geo_path,
            "w",
            driver="GTiff",
            width=20,
            height=20,
            count=1,
            dtype="float32",
            crs=mars_eqc,
            transform=from_origin(cx[0] - 20.0, cy[0] + 20.0, 2.0, 2.0),
            nodata=NODATA,
        ) as dst:
            dst.write(elev_grid, 1)

        stac = FakeStac(items={(HIRISE_DTM_COLLECTION, "DTM_MARS"): make_feature("DTM_MARS", gsd=2.0)})
        settings = Settings()

        def mars_remote_runner(url, s, callback):
            from backend.science_api.raster_meta import check_asset_url
            check_asset_url(url, s)
            with rasterio.open(geo_path) as src:
                return callback(src)

        with patch("backend.science_api.terrain_processing._open_remote_and_run", side_effect=mars_remote_runner):
            win = remote_cog_window_at("DTM_MARS", "hirise_dtm", 78.208, 18.155, 6, 6, 315.0, 45.0, stac, settings)
            self.assertEqual(win.sampled_col, 10)
            self.assertEqual(win.sampled_row, 10)
            self.assertIsNotNone(win.lonlat_bounds)
            self.assertEqual(win.valid_pixels, 36)
            self.assertGreater(win.slope_distribution.max_slope_deg, 0.0)

            start_lon, start_lat = crs_transform(mars_eqc, geo_crs, [cx[0] - 12.0], [cy[0] + 12.0])
            end_lon, end_lat = crs_transform(mars_eqc, geo_crs, [cx[0] + 8.0], [cy[0] - 8.0])
            prof = remote_cog_profile_between_route(
                "DTM_MARS",
                "hirise_dtm",
                start_lon[0],
                start_lat[0],
                end_lon[0],
                end_lat[0],
                11,
                stac,
                settings,
            )
            self.assertEqual(len(prof.samples), 11)
            self.assertIsNotNone(prof.samples[-1].distance_m)
            self.assertGreater(prof.samples[-1].distance_m, 20.0)

            with self.assertRaises(HTTPException) as oob:
                remote_cog_window_at("DTM_MARS", "hirise_dtm", 0.0, 0.0, 6, 6, 315.0, 45.0, stac, settings)
            self.assertEqual(oob.exception.status_code, 422)
            self.assertIn("outside raster bounds", oob.exception.detail)

    def test_cog_preview_png_transparency_cache_and_geology_relay(self):
        import struct
        import zlib
        import httpx
        from fastapi import HTTPException
        from rasterio.crs import CRS
        from rasterio.warp import transform as crs_transform
        from backend.app.main import app
        from backend.science_api import terrain_processing as tp
        from backend.science_api.config import HIRISE_DTM_COLLECTION, Settings
        from backend.science_api.terrain_routes import (
            _geology_cache,
            relay_mars_geology_tile,
            remote_cog_preview_png,
        )
        from backend.tests.test_source_api import FakeStac, make_feature

        api_paths = app.openapi()["paths"]
        self.assertIn("/api/v1/dtm/{item_id}/cog-preview.png", api_paths)
        self.assertIn("/api/v1/tiles/mars-geology/{z}/{y}/{x}.png", api_paths)

        mars_eqc = CRS.from_proj4("+proj=eqc +lat_ts=0 +lat_0=0 +lon_0=0 +R=3396190 +units=m +no_defs")
        cx, cy = crs_transform(mars_eqc.geodetic_crs, mars_eqc, [78.208], [18.155])
        preview_tif = Path(self.temp.name) / "preview_nodata.tif"
        elev = (np.indices((32, 32))[0] * 1.2 + np.indices((32, 32))[1] * 0.6).astype("float32")
        elev[:8, :8] = NODATA  # Explicit NoData corner must render transparent
        with rasterio.open(
            preview_tif,
            "w",
            driver="GTiff",
            width=32,
            height=32,
            count=1,
            dtype="float32",
            crs=mars_eqc,
            transform=from_origin(cx[0] - 32.0, cy[0] + 32.0, 2.0, 2.0),
            nodata=NODATA,
        ) as dst:
            dst.write(elev, 1)

        stac = FakeStac(items={(HIRISE_DTM_COLLECTION, "DTM_PREV"): make_feature("DTM_PREV", gsd=2.0)})
        settings = Settings()
        tp._preview_cache.clear()
        _geology_cache.clear()

        def local_runner(url, s, callback):
            from backend.science_api.raster_meta import check_asset_url
            check_asset_url(url, s)
            with rasterio.open(preview_tif) as src:
                return callback(src)

        with patch("backend.science_api.terrain_processing._open_remote_and_run", side_effect=local_runner):
            resp = remote_cog_preview_png("DTM_PREV", "hirise_dtm", "hillshade", 64, 315.0, 45.0, stac, settings)
            self.assertEqual(resp.media_type, "image/png")
            self.assertEqual(resp.headers["X-Marsight-Cache-Hit"], "false")
            self.assertTrue(resp.body.startswith(b"\x89PNG\r\n\x1a\n"))
            # Decode IHDR & IDAT to verify transparent corner and opaque data pixels
            w, h = struct.unpack("!II", resp.body[16:24])
            idat_start = resp.body.index(b"IDAT") + 4
            idat_len = struct.unpack("!I", resp.body[idat_start - 8 : idat_start - 4])[0]
            raw = zlib.decompress(resp.body[idat_start : idat_start + idat_len])
            stride = 1 + w * 4
            top_left_alpha = raw[4]
            bottom_right_alpha = raw[(h - 1) * stride + 1 + (w - 1) * 4 + 3]
            self.assertEqual(top_left_alpha, 0)
            self.assertEqual(bottom_right_alpha, 255)

            # Second request serves bounded cache hit
            resp2 = remote_cog_preview_png("DTM_PREV", "hirise_dtm", "hillshade", 64, 315.0, 45.0, stac, settings)
            self.assertEqual(resp2.headers["X-Marsight-Cache-Hit"], "true")

            # Elevation relief mode also produces valid PNG
            resp_rel = remote_cog_preview_png("DTM_PREV", "hirise_dtm", "elevation_relief", 64, 315.0, 45.0, stac, settings)
            self.assertTrue(resp_rel.body.startswith(b"\x89PNG\r\n\x1a\n"))

        # Geology tile relay validation, upstream fetch, and cache hit
        with self.assertRaises(HTTPException) as bad_tile:
            relay_mars_geology_tile(z=1, y=2, x=0)
        self.assertEqual(bad_tile.exception.status_code, 422)

        sample_png = tp.encode_rgba_png(np.full((4, 4, 4), 200, dtype=np.uint8))
        mock_http = httpx.Client(transport=httpx.MockTransport(lambda _req: httpx.Response(200, content=sample_png, headers={"content-type": "image/png"})))
        with patch("backend.science_api.terrain_routes._get_geology_client", return_value=mock_http):
            t1 = relay_mars_geology_tile(z=2, y=1, x=2)
            self.assertEqual(t1.headers["X-Marsight-Tile-Cache"], "miss")
            self.assertEqual(t1.body, sample_png)
            t2 = relay_mars_geology_tile(z=2, y=1, x=2)
            self.assertEqual(t2.headers["X-Marsight-Tile-Cache"], "hit")

    def test_geology_client_threadsafe_lifecycle_and_antimeridian_preview_error(self):
        from concurrent.futures import ThreadPoolExecutor
        from fastapi import HTTPException
        from backend.science_api import terrain_processing as tp
        from backend.science_api import terrain_routes as tr
        from backend.science_api.config import HIRISE_DTM_COLLECTION, Settings
        from backend.tests.test_source_api import FakeStac, make_feature

        # Safe when uninitialized
        tr.close_geology_client()
        self.assertEqual(tr._geology_http, [])

        # Concurrent initialization creates exactly one client instance
        with ThreadPoolExecutor(max_workers=8) as pool:
            clients = list(pool.map(lambda _: tr._get_geology_client(), range(16)))
        self.assertEqual(len({id(c) for c in clients}), 1)
        self.assertEqual(len(tr._geology_http), 1)
        tr.close_geology_client()
        self.assertEqual(tr._geology_http, [])
        self.assertTrue(clients[0].is_closed)

        # Antimeridian-crossing raster preview fails explicitly rather than rendering warped globe-wide image
        stac = FakeStac(items={(HIRISE_DTM_COLLECTION, "DTM_ANTI"): make_feature("DTM_ANTI", gsd=2.0)})
        tp._preview_cache.clear()
        with (
            patch("backend.science_api.terrain_processing.mars_lonlat_bounds", return_value=[178.0, -5.0, -178.0, 5.0]),
            patch("backend.science_api.terrain_processing._open_remote_and_run", side_effect=lambda _u, _s, cb: cb(type("DummySrc", (), {"crs": object()})())),
        ):
            with self.assertRaises(HTTPException) as anti:
                tr.remote_cog_preview_png("DTM_ANTI", "hirise_dtm", "hillshade", 64, 315.0, 45.0, stac, Settings())
            self.assertEqual(anti.exception.status_code, 422)
            self.assertIn("antimeridian", anti.exception.detail)

        with (
            patch("backend.science_api.terrain_processing.mars_lonlat_bounds", return_value=[10.0, 20.0, 20.0, 10.0]),
            patch("backend.science_api.terrain_processing._open_remote_and_run", side_effect=lambda _u, _s, cb: cb(type("DummySrc", (), {"crs": object()})())),
        ):
            with self.assertRaises(HTTPException) as bad_lat:
                tr.remote_cog_preview_png("DTM_ANTI", "hirise_dtm", "hillshade", 64, 315.0, 45.0, stac, Settings())
            self.assertEqual(bad_lat.exception.status_code, 422)
            self.assertIn("latitude", bad_lat.exception.detail)

        # Nearest-valid-neighbor boundary propagation avoids flat 145 rim on steep raster
        with rasterio.open(self.path) as src:
            steep = np.tile(np.arange(16, dtype=np.float32) * 5.0, (16, 1))
            hs_u8, valid_m = tp._compute_preview_layers(src, steep, 2.0, 315.0, 45.0)
            self.assertTrue(np.all(valid_m))
            # Top-left perimeter cell inherits real steep gradient rather than neutral 145
            self.assertEqual(int(hs_u8[0, 0]), int(hs_u8[1, 1]))

    @unittest.skipUnless(os.environ.get("MARSIGHT_DTM_PATH"), "Set MARSIGHT_DTM_PATH to verify the real HiRISE DTM")
    def test_real_hirise_statistics_match_verified_reference(self):
        from backend.science_api.dataset_registry import HIRISE_PRODUCT_ID
        from backend.science_api.terrain_routes import product_statistics, terrain_window, profile
        result = product_statistics(HIRISE_PRODUCT_ID)
        self.assertEqual(result.valid_pixels, 9_537_521)
        self.assertEqual(result.nodata_pixels, 1_826_582)
        self.assertEqual(result.total_pixels, 11_364_103)
        self.assertAlmostEqual(result.minimum, 2908.5302734375, places=7)
        self.assertAlmostEqual(result.maximum, 3259.0, places=7)
        self.assertAlmostEqual(result.mean, 3116.5411207628954, places=8)
        self.assertAlmostEqual(result.population_standard_deviation, 80.14356621471661, places=8)
        self.assertIn("POLAR_STEREOGRAPHIC MARS", result.raster.crs_wkt)
        self.assertEqual(result.raster.crs_linear_unit, "unknown")
        window = terrain_window(HIRISE_PRODUCT_ID, 1000, 1000, 3, 3, 315.0, 45.0)
        self.assertEqual(window.valid_pixels, 9)
        self.assertIsNotNone(window.elevation[1][1])
        self.assertIsNotNone(window.slope_degrees[1][1])
        real_profile = profile(HIRISE_PRODUCT_ID, 1000, 1000, 1010, 1000, 6)
        self.assertEqual(len(real_profile.samples), 6)
        self.assertTrue(all(sample.elevation is not None for sample in real_profile.samples))


if __name__ == "__main__":
    unittest.main()
