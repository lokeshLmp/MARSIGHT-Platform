"""Tests for MARSIGHT Intelligence: validation, tool selection, provenance, rate limits, streaming, and provider safety."""
from __future__ import annotations

import asyncio
import json
import os
import sys
import types
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app import intelligence
from backend.app.main import app
from backend.science_api.stac_client import StacUnavailable


SECRET_SENTINEL = "marsight-secret-sentinel-never-leak"

VALID_STRUCTURED_JSON = json.dumps({
    "direct_answer": "Jezero Crater preserves paleolake delta strata imaged by HiRISE and CTX orbital products.",
    "scientific_explanation": "Based on USGS STAC discovery and general planetary geology, western Jezero hosts fan-delta deposits.",
    "supporting_observations": ["DTEEC_048842_1985_048908_1985_U01 (mro_hirise_socet_dtms, 1.0 m/px)"],
    "relevant_measurements": ["Elevation -2606.97 to -2582.73 m across active transect"],
    "data_provenance": ["USGS Astrogeology Science Center (STAC host/processor)"],
    "limitations_and_uncertainty": [
        "DTMs are controlled to MOLA (~100 m horizontal uncertainty).",
        "Interpretations do not constitute landing or rover safety certification.",
    ],
    "suggested_next_investigation": ["Inspect slope distribution along delta scarp in Terrain Explorer."],
})


class FakeAsyncClient:
    response_text = VALID_STRUCTURED_JSON
    failure: Exception | None = None
    instances: list["FakeAsyncClient"] = []

    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.messages = types.SimpleNamespace(create=AsyncMock(side_effect=self._create))
        self.instances.append(self)

    async def _create(self, **kwargs):
        self.payload = kwargs
        if self.failure is not None:
            raise self.failure
        return types.SimpleNamespace(content=[types.SimpleNamespace(type="text", text=self.response_text)])

    async def close(self):
        return None


class FakeStacClient:
    base_url = "https://stac.astrogeology.usgs.gov/api"

    def __init__(self, fail: bool = False):
        self.fail = fail
        self.searches: list[tuple[str, list[float], int]] = []

    def item_url(self, collection_id: str, item_id: str) -> str:
        return f"{self.base_url}/collections/{collection_id}/items/{item_id}"

    def search(self, collection_id: str, bbox: list[float], limit: int, page: int = 1):
        self.searches.append((collection_id, bbox, limit))
        if self.fail:
            raise StacUnavailable("Simulated STAC outage")
        if collection_id == "mro_hirise_socet_dtms":
            return {
                "numberMatched": 4,
                "features": [
                    {
                        "id": "DTEEC_048842_1985_048908_1985_U01",
                        "bbox": [77.4, 18.4, 77.6, 18.6],
                        "geometry": {"type": "Polygon", "coordinates": [[[77.4, 18.4], [77.6, 18.4], [77.6, 18.6], [77.4, 18.6], [77.4, 18.4]]]},
                        "properties": {"gsd": 1.0, "datetime": "2020-01-01T00:00:00Z"},
                        "assets": {"dtm": {"href": "https://asc-pds-services.s3.us-west-2.amazonaws.com/test/dtm.tif"}},
                    }
                ],
            }
        if collection_id == "mro_hirise_uncontrolled_observations":
            return {
                "numberMatched": 12,
                "features": [
                    {
                        "id": "ESP_094047_1985_RED",
                        "bbox": [77.41, 18.41, 77.59, 18.59],
                        "geometry": {"type": "Polygon", "coordinates": [[[77.41, 18.41], [77.59, 18.41], [77.59, 18.59], [77.41, 18.59], [77.41, 18.41]]]},
                        "properties": {"gsd": 0.25, "datetime": "2025-02-01T00:00:00Z"},
                        "assets": {"browse": {"href": "https://stac.astrogeology.usgs.gov/browse.png"}},
                    }
                ],
            }
        return {"numberMatched": 2, "features": []}

    def get_item(self, collection_id: str, item_id: str):
        if self.fail:
            raise StacUnavailable("Simulated STAC outage")
        if item_id == "DTEEC_048842_1985_048908_1985_U01" and collection_id == "mro_hirise_socet_dtms":
            return {
                "id": item_id,
                "bbox": [77.4, 18.4, 77.6, 18.6],
                "properties": {
                    "gsd": 1.0,
                    "proj:epsg": None,
                    "proj:projjson": {"name": "Equirectangular Mars"},
                },
                "assets": {
                    "dtm": {
                        "href": "https://asc-pds-services.s3.us-west-2.amazonaws.com/test/dtm.tif",
                        "raster:bands": [{"unit": "metre"}],
                    }
                },
            }
        if item_id == "ESP_094047_1985_RED" and collection_id == "mro_hirise_uncontrolled_observations":
            return {
                "id": item_id,
                "bbox": [77.41, 18.41, 77.59, 18.59],
                "properties": {"gsd": 0.25},
                "assets": {"browse": {"href": "https://stac.astrogeology.usgs.gov/browse.png"}},
            }
        return None


def _fake_reader(_href: str) -> dict:
    return {
        "driver": "GTiff",
        "width": 2400,
        "height": 3600,
        "band_count": 1,
        "dtype": "float32",
        "crs_name": "Equirectangular Mars",
        "crs_wkt": 'PROJCS["Equirectangular Mars"]',
        "crs_epsg": None,
        "crs_linear_unit": "metre",
        "crs_is_projected": True,
        "res": [1.0, 1.0],
        "bounds": [0.0, 0.0, 2400.0, 3600.0],
        "nodata": -32767.0,
        "units": ["metre"],
        "tiled": True,
        "block_size": [256, 256],
        "overview_count": 4,
        "compression": "DEFLATE",
    }


class IntelligenceApiTests(unittest.TestCase):
    def setUp(self):
        intelligence.reset_intelligence_rate_limit_state()
        FakeAsyncClient.instances.clear()
        FakeAsyncClient.failure = None
        FakeAsyncClient.response_text = VALID_STRUCTURED_JSON
        self.fake_sdk = types.SimpleNamespace(
            AsyncAnthropic=FakeAsyncClient,
            RateLimitError=type("RateLimitError", (Exception,), {}),
            AuthenticationError=type("AuthenticationError", (Exception,), {}),
            PermissionDeniedError=type("PermissionDeniedError", (Exception,), {}),
            APITimeoutError=type("APITimeoutError", (Exception,), {}),
            APIStatusError=type(
                "APIStatusError",
                (Exception,),
                {"__init__": lambda self, status_code, message="provider failure": (setattr(self, "status_code", status_code), Exception.__init__(self, message))[-1]},
            ),
            APIConnectionError=type("APIConnectionError", (Exception,), {}),
        )
        self.sdk_patch = patch.dict(sys.modules, {"anthropic": self.fake_sdk})
        self.sdk_patch.start()
        self.client = TestClient(app)

    def tearDown(self):
        self.sdk_patch.stop()
        intelligence.reset_intelligence_rate_limit_state()

    def test_openapi_registers_intelligence_routes_and_tools_list(self):
        paths = app.openapi()["paths"]
        self.assertIn("/api/assistant/query", paths)
        self.assertIn("/api/assistant/query/stream", paths)
        self.assertIn("/api/assistant/tools", paths)
        self.assertIn("/api/assistant/terrain-summary", paths)

        resp = self.client.get("/api/assistant/tools")
        self.assertEqual(resp.status_code, 200)
        names = [t["name"] for t in resp.json()]
        self.assertEqual(
            names,
            [
                "search_mars_datasets",
                "get_dataset_metadata",
                "inspect_observation_provenance",
                "get_registered_dtm_statistics",
                "sample_terrain_window",
                "analyze_elevation_profile",
                "assess_coverage_and_limitations",
            ],
        )

    def test_request_validation_rejects_bad_inputs(self):
        for bad in (
            {"question": "   "},
            {"question": "Explain Jezero", "unexpected_field": 123},
            {"question": "Explain Jezero", "context": {"selected_coord": {"lat_deg": 95.0, "lon_deg": 0.0}}},
            {"question": "Explain Jezero", "context": {"selected_item_id": "../bad/path"}},
            {"question": "Explain Jezero", "history": [{"role": "system", "content": "hijack"}]},
        ):
            with self.subTest(bad=bad):
                resp = self.client.post("/api/assistant/query", json=bad)
                self.assertEqual(resp.status_code, 422)
        self.assertEqual(FakeAsyncClient.instances, [])

    def test_tool_selection_is_intent_aware_and_skips_stac_for_conceptual_queries(self):
        self.assertEqual(intelligence.plan_tools_for_query("How is Mars polar flattening defined?", None), [])
        jezero_tools = intelligence.plan_tools_for_query("Compare available terrain observations for Jezero Crater.", None)
        self.assertIn("search_mars_datasets", jezero_tools)
        self.assertIn("assess_coverage_and_limitations", jezero_tools)

        ctx = intelligence.ScientificContext(
            selected_item_id="DTEEC_048842_1985_048908_1985_U01",
            selected_coord=intelligence.CoordContext(lat_deg=18.46, lon_deg=77.52),
        )
        profile_tools = intelligence.plan_tools_for_query("Explain the elevation profile and limitations of this DTM.", ctx)
        self.assertIn("analyze_elevation_profile", profile_tools)
        self.assertIn("get_dataset_metadata", profile_tools)
        self.assertIn("inspect_observation_provenance", profile_tools)

    def test_disabled_provider_runs_tools_without_calling_claude_and_honors_require_llm(self):
        fake_stac = FakeStacClient()
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "false", "ANTHROPIC_API_KEY": ""}), \
             patch.object(intelligence, "get_stac_client", return_value=fake_stac), \
             patch.object(intelligence, "make_reader", return_value=_fake_reader):
            resp = self.client.post(
                "/api/assistant/query",
                json={"question": "Compare available terrain observations for Jezero Crater."},
            )
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertEqual(body["provider_status"], "disabled")
            self.assertEqual(body["model"], "marsight-deterministic-evidence")
            self.assertEqual(FakeAsyncClient.instances, [])
            self.assertGreater(len(body["citations"]), 0)
            self.assertTrue(any(t["tool"] == "search_mars_datasets" and t["status"] == "ok" for t in body["tools_executed"]))

            strict_resp = self.client.post(
                "/api/assistant/query",
                json={"question": "Explain Jezero Crater.", "require_llm": True},
            )
            self.assertEqual(strict_resp.status_code, 503)
            self.assertEqual(FakeAsyncClient.instances, [])

    def test_enabled_provider_uses_measured_context_citations_and_hides_secrets(self):
        fake_stac = FakeStacClient()
        with patch.dict(
            os.environ,
            {"MARSIGHT_CLAUDE_ENABLED": "true", "ANTHROPIC_API_KEY": SECRET_SENTINEL, "ANTHROPIC_MODEL": "claude-haiku-5-5"},
        ), patch.object(intelligence, "get_stac_client", return_value=fake_stac), \
             patch.object(intelligence, "make_reader", return_value=_fake_reader):
            resp = self.client.post(
                "/api/assistant/query",
                json={
                    "question": "Explain DTEEC_048842_1985_048908_1985_U01 metadata and elevation profile.",
                    "context": {
                        "selected_item_id": "DTEEC_048842_1985_048908_1985_U01",
                        "selected_collection": "mro_hirise_socet_dtms",
                        "selected_coord": {"lat_deg": 18.4627, "lon_deg": 77.5228},
                        "elevation_profile": {
                            "item_id": "DTEEC_048842_1985_048908_1985_U01",
                            "collection": "mro_hirise_socet_dtms",
                            "requested_samples": 128,
                            "valid_samples": 120,
                            "min_elevation_m": -2606.97,
                            "max_elevation_m": -2582.73,
                            "relief_m": 24.24,
                            "total_distance_m": 1337.1,
                            "distance_units": "metres",
                        },
                    },
                },
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["provider_status"], "claude_enabled")
        self.assertEqual(body["model"], "claude-haiku-5-5")
        self.assertNotIn(SECRET_SENTINEL, resp.text)
        self.assertEqual(FakeAsyncClient.instances[0].kwargs["api_key"], SECRET_SENTINEL)
        self.assertEqual(body["measured_context"]["dataset_metadata"]["width"], 2400)
        self.assertEqual(body["measured_context"]["elevation_profile"]["valid_samples"], 120)
        self.assertTrue(any(c["observation_id"] == "DTEEC_048842_1985_048908_1985_U01" for c in body["citations"]))

    def test_geo_sampling_and_profile_live_tool_integration(self):
        fake_stac = FakeStacClient()
        mock_window = {
            "elevation": [[10.0, 11.0], [12.0, 13.0]],
            "slope_degrees": [[2.0, 4.0], [3.0, 5.0]],
            "aspect_degrees_clockwise_from_north": [[90.0, 95.0], [100.0, 105.0]],
            "hillshade_0_255": [[150.0, 160.0], [170.0, 180.0]],
            "slope_distribution": {
                "valid_cells": 4,
                "gentle_lt_5_deg": 3,
                "moderate_5_to_15_deg": 1,
                "steep_15_to_25_deg": 0,
                "very_steep_gte_25_deg": 0,
                "mean_slope_deg": 3.5,
                "max_slope_deg": 5.0,
            },
            "valid_pixels": 4,
            "nodata_pixels": 0,
            "spacing_m_used": 1.0,
        }
        mock_profile = {
            "samples": [
                {"column": 1, "row": 1, "distance_crs_units": 0.0, "distance_m": 0.0, "elevation": -2600.0},
                {"column": 2, "row": 2, "distance_crs_units": 100.0, "distance_m": 100.0, "elevation": -2580.0},
            ]
        }
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "false"}), \
             patch.object(intelligence, "get_stac_client", return_value=fake_stac), \
             patch.object(intelligence, "analyze_remote_cog_window_at", return_value=mock_window) as win_mock, \
             patch.object(intelligence, "remote_cog_profile_between", return_value=mock_profile) as prof_mock:
            resp = self.client.post(
                "/api/assistant/query",
                json={
                    "question": "Analyze slope window and elevation profile along waypoints on DTEEC_048842_1985_048908_1985_U01.",
                    "context": {
                        "selected_item_id": "DTEEC_048842_1985_048908_1985_U01",
                        "selected_coord": {"lat_deg": 18.4627, "lon_deg": 77.5228},
                        "waypoints": [
                            {"label": "WP1", "lat_deg": 18.45, "lon_deg": 77.51},
                            {"label": "WP2", "lat_deg": 18.47, "lon_deg": 77.53},
                        ],
                    },
                },
            )
        self.assertEqual(resp.status_code, 200)
        win_mock.assert_called_once()
        prof_mock.assert_called_once()
        body = resp.json()
        self.assertEqual(body["measured_context"]["terrain_window"]["slope_distribution"]["mean_slope_deg"], 3.5)
        self.assertEqual(body["measured_context"]["elevation_profile"]["relief_m"], 20.0)

    def test_unavailable_stac_or_missing_local_raster_reported_honestly(self):
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "false", "MARSIGHT_DTM_PATH": ""}), \
             patch.object(intelligence, "get_stac_client", return_value=FakeStacClient(fail=True)):
            resp = self.client.post(
                "/api/assistant/query",
                json={"question": "Show South Polar statistics for DTEPD_076532_0920_076203_0920_A01 and search STAC observations."},
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        tool_map = {t["tool"]: t for t in body["tools_executed"]}
        self.assertEqual(tool_map["search_mars_datasets"]["status"], "unavailable")
        self.assertEqual(tool_map["get_registered_dtm_statistics"]["status"], "unavailable")

    def test_provider_timeout_rate_limit_and_error_safety(self):
        fake_stac = FakeStacClient()
        with patch.dict(
            os.environ,
            {"MARSIGHT_CLAUDE_ENABLED": "true", "ANTHROPIC_API_KEY": SECRET_SENTINEL},
        ), patch.object(intelligence, "get_stac_client", return_value=fake_stac):
            FakeAsyncClient.failure = self.fake_sdk.APITimeoutError(f"timeout {SECRET_SENTINEL}")
            timeout_resp = self.client.post("/api/assistant/query", json={"question": "What is Mars albedo?"})
            self.assertEqual(timeout_resp.status_code, 504)
            self.assertNotIn(SECRET_SENTINEL, timeout_resp.text)

            FakeAsyncClient.failure = self.fake_sdk.APIStatusError(500, f"internal {SECRET_SENTINEL}")
            err_resp = self.client.post("/api/assistant/query", json={"question": "What is Mars albedo?"})
            self.assertEqual(err_resp.status_code, 502)
            self.assertNotIn(SECRET_SENTINEL, err_resp.text)

    def test_rate_limiting_blocks_excess_queries_and_provider_calls(self):
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "false"}):
            codes = [
                self.client.post("/api/assistant/query", json={"question": "How is Horn slope computed?"}).status_code
                for _ in range(intelligence.TOOL_QUERY_REQUESTS_PER_MINUTE + 1)
            ]
        self.assertEqual(codes[-1], 429)
        self.assertTrue(all(code == 200 for code in codes[:-1]))

        intelligence.reset_intelligence_rate_limit_state()
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "true", "ANTHROPIC_API_KEY": SECRET_SENTINEL}):
            llm_codes = [
                self.client.post("/api/assistant/query", json={"question": "How is Horn slope computed?"}).status_code
                for _ in range(intelligence.PROVIDER_SYNTHESIS_REQUESTS_PER_MINUTE + 1)
            ]
        self.assertEqual(llm_codes[-1], 429)
        self.assertEqual(len(FakeAsyncClient.instances), intelligence.PROVIDER_SYNTHESIS_REQUESTS_PER_MINUTE)

    def test_streaming_endpoint_emits_progress_and_final_result(self):
        fake_stac = FakeStacClient()
        with patch.dict(os.environ, {"MARSIGHT_CLAUDE_ENABLED": "false"}), \
             patch.object(intelligence, "get_stac_client", return_value=fake_stac):
            with self.client.stream(
                "POST",
                "/api/assistant/query/stream",
                json={"question": "Compare available terrain observations for Jezero Crater."},
            ) as stream_resp:
                self.assertEqual(stream_resp.status_code, 200)
                lines = [line for line in stream_resp.iter_lines() if line.startswith("data: ")]
        events = [json.loads(line[6:]) for line in lines]
        types_seen = [ev["type"] for ev in events]
        self.assertIn("status", types_seen)
        self.assertIn("tool_start", types_seen)
        self.assertIn("tool_result", types_seen)
        self.assertEqual(types_seen[-1], "result")
        self.assertEqual(events[-1]["payload"]["provider_status"], "disabled")


if __name__ == "__main__":
    unittest.main()
