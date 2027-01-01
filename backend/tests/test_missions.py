"""Deterministic unit and API integration tests for G4-B Active Mars Missions Intelligence."""

from __future__ import annotations

import json
import unittest
from unittest.mock import MagicMock, patch

import httpx
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.security import missions_rate_limiter, reset_api_rate_limits
from backend.science_api.missions_catalogue import MISSION_BY_ID, MISSION_CATALOGUE
from backend.science_api.missions_service import (
    MISSIONS_CACHE_TTL_SEC,
    MISSIONS_MAX_RESPONSE_BYTES,
    NasaRawImagesAdapter,
    _build_rss_params,
    _dedupe_observations,
    _safe_https_url,
    get_missions_adapter,
    normalize_nasa_raw_image,
)


def _sample_raw_item(
    imageid: str = "FLF_2082_0851754341_123ECM_N0990123FHAZ00311_01_295J",
    *,
    sol: int = 2082,
    instrument: str = "FRONT_HAZCAM_LEFT_A",
    date_taken_utc: str = "2026-12-29T02:11:14.092",
    date_received: str = "2026-12-29T06:40:05Z",
    link: str = "https://mars.nasa.gov/mars2020/multimedia/raw-images/FLF_2082",
    medium_url: str = "https://mars.nasa.gov/mars2020-raw-images/pub/ods/surface/sol/02082/ids/edr/browse/fcam/sample_320.jpg",
) -> dict:
    return {
        "imageid": imageid,
        "sol": sol,
        "title": f"Mars 2020 raw image {imageid}",
        "caption": "Acquired by Front Hazard Avoidance Camera.",
        "credit": "NASA/JPL-Caltech",
        "date_taken_utc": date_taken_utc,
        "date_taken_mars": f"Sol-0{sol}M15:40:08.647",
        "date_received": date_received,
        "site": 99,
        "drive": 123,
        "sample_type": "Full",
        "camera": {
            "instrument": instrument,
            "filter_name": "UNK",
        },
        "image_files": {
            "small": medium_url,
            "medium": medium_url,
            "large": medium_url,
            "full_res": medium_url,
        },
        "link": link,
    }


def _mock_stream_response(status_code: int = 200, body: bytes = b"{}", chunk_size: int = 65536) -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code

    def _iter_bytes():
        for idx in range(0, len(body), chunk_size):
            yield body[idx : idx + chunk_size]

    resp.iter_bytes.side_effect = _iter_bytes
    cm = MagicMock()
    cm.__enter__.return_value = resp
    cm.__exit__.return_value = False
    return cm


class MissionCatalogueAndUrlTests(unittest.TestCase):
    def test_catalogue_contains_all_six_priority_missions_with_verified_statuses(self) -> None:
        ids = {m.mission_id for m in MISSION_CATALOGUE}
        self.assertEqual(
            ids,
            {
                "mars2020-perseverance",
                "msl-curiosity",
                "mro",
                "mars-express",
                "mars-odyssey",
                "maven",
            },
        )
        self.assertEqual(MISSION_BY_ID["mars2020-perseverance"].operational_status, "extended_mission")
        self.assertEqual(MISSION_BY_ID["msl-curiosity"].operational_status, "extended_mission")
        self.assertEqual(MISSION_BY_ID["mro"].operational_status, "extended_mission")
        self.assertEqual(MISSION_BY_ID["mars-express"].operational_status, "extended_mission")
        self.assertEqual(MISSION_BY_ID["mars-odyssey"].operational_status, "ended")
        self.assertEqual(MISSION_BY_ID["mars-odyssey"].end_date, "2026-12-07")
        self.assertEqual(MISSION_BY_ID["maven"].operational_status, "ended")
        self.assertEqual(MISSION_BY_ID["maven"].end_date, "2026-06-03")

    def test_catalogue_urls_are_https_and_supported_feeds_restricted(self) -> None:
        from urllib.parse import urlparse

        allowed_official_hosts = {
            "mars.nasa.gov",
            "science.nasa.gov",
            "photojournal.jpl.nasa.gov",
            "pds.nasa.gov",
            "pds-geosciences.wustl.edu",
            "pds-imaging.jpl.nasa.gov",
            "pds-atmospheres.nmsu.edu",
            "stac.astrogeology.usgs.gov",
            "www.esa.int",
            "archives.esac.esa.int",
        }
        expected_status_urls = {
            "mars2020-perseverance": "https://science.nasa.gov/blogs/perseverance-mars-rover/2026/10/12/nasas-perseverance-sets-off-world-record-for-total-distance-driven/",
            "msl-curiosity": "https://science.nasa.gov/blog/curiosity-blog-sols-5111-5124-rover-joyed-this-holiday-season-on-mars/",
            "mro": "https://science.nasa.gov/mission/mars-reconnaissance-orbiter/",
            "mars-express": "https://www.esa.int/articles/key-outcomes-of-the-353rd-esa-council-meeting",
            "mars-odyssey": "https://science.nasa.gov/blogs/mars/2026/12/08/nasas-2001-mars-odyssey-ceases-operations-perseverance-returns-to-science/",
            "maven": "https://science.nasa.gov/mission/maven/",
        }
        # MRO retains the June 2026 Photojournal observation as supporting evidence (separate from primary status source)
        mro_supporting_urls = {r.url for r in MISSION_BY_ID["mro"].resources if r.resource_kind == "status_source"}
        self.assertIn(
            "https://science.nasa.gov/photojournal/nasas-hirise-captures-perseverance-marking-a-milestone-on-mars/",
            mro_supporting_urls,
        )
        # Mars Express distinguishes publication date (17 December 2026), meeting dates, and December 2031 extension
        mex_note = MISSION_BY_ID["mars-express"].operational_status_note
        self.assertIn("17 December 2026", mex_note)
        self.assertIn("16–17 December 2026", mex_note)
        self.assertIn("December 2031", mex_note)
        supported = {m.mission_id for m in MISSION_CATALOGUE if m.observation_feed_supported}
        self.assertEqual(supported, {"mars2020-perseverance", "msl-curiosity"})
        for m in MISSION_CATALOGUE:
            self.assertTrue(m.status_source_url)
            self.assertEqual(m.status_source_url, expected_status_urls[m.mission_id])
            self.assertEqual(m.status_verification_date, "2026-12-30")
            for u in [m.official_url, m.data_portal_url, m.status_source_url, *(r.url for r in m.resources)]:
                self.assertTrue(u.startswith("https://"), f"Non-HTTPS URL on {m.mission_id}: {u}")
                parsed = urlparse(u)
                self.assertIn((parsed.hostname or "").lower(), allowed_official_hosts, f"Unallowlisted host on {m.mission_id}: {u}")
                self.assertIsNone(parsed.username)
                self.assertIsNone(parsed.password)
                self.assertIn(parsed.port, (None, 443))
                self.assertNotIn("\\", u)

    def test_safe_https_url_rejects_insecure_untrusted_and_userinfo_urls(self) -> None:
        self.assertIsNotNone(_safe_https_url("https://mars.nasa.gov/mars2020/sample.jpg"))
        self.assertIsNotNone(_safe_https_url("https://photojournal.jpl.nasa.gov/jpeg/PIA00001.jpg"))
        self.assertIsNone(_safe_https_url("http://mars.nasa.gov/mars2020/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://evil.example.com/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://mars.nasa.gov.evil.example/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://user:pass@mars.nasa.gov/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://mars.nasa.gov:8443/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://mars.nasa.gov\\evil.example/sample.jpg"))
        self.assertIsNone(_safe_https_url("https://mars.nasa.gov/sample.jpg\r\nX-Injected: 1"))
        self.assertIsNone(_safe_https_url("javascript:alert(1)"))
        self.assertIsNone(_safe_https_url(""))
        self.assertIsNone(_safe_https_url(None))

    def test_build_rss_params_rejects_unallowlisted_category(self) -> None:
        with self.assertRaises(ValueError):
            _build_rss_params("insight", page=0, page_size=12)
        params = _build_rss_params("mars2020", page=1, page_size=6, sol_min=2070, sol_max=2080, instrument="MCZ_LEFT")
        self.assertEqual(params["category"], "mars2020")
        self.assertEqual(params["condition_2"], "2070:sol:gte")
        self.assertEqual(params["condition_3"], "2080:sol:lte")
        self.assertEqual(params["search"], "MCZ_LEFT")

    def test_normalize_preserves_raw_timestamp_without_inventing_utc_suffix(self) -> None:
        raw = _sample_raw_item(date_taken_utc="2026-12-29T02:11:14.092", date_received="2026-12-29T06:40:05Z")
        obs = normalize_nasa_raw_image("mars2020-perseverance", raw)
        assert obs is not None
        self.assertEqual(obs.acquisition_timestamp_raw, "2026-12-29T02:11:14.092")
        self.assertIsNone(obs.acquisition_timestamp_utc)
        self.assertEqual(obs.publication_timestamp_utc, "2026-12-29T06:40:05Z")
        self.assertIsNone(obs.coordinates)
        self.assertIsNone(obs.coordinate_convention)
        self.assertIsNone(obs.instrument_filter)  # UNK normalized to None
        self.assertEqual(obs.freshness, "delayed")
        self.assertEqual(obs.observation_category, "engineering_camera")

    def test_normalize_populates_utc_only_with_explicit_timezone_and_strips_unsafe_media_urls(self) -> None:
        raw = _sample_raw_item(
            date_taken_utc="2026-12-29T02:11:14Z",
            link="http://evil.example.com/x",
            medium_url="https://user:pw@mars.nasa.gov/bad.jpg",
        )
        obs = normalize_nasa_raw_image("mars2020-perseverance", raw)
        assert obs is not None
        self.assertEqual(obs.acquisition_timestamp_utc, "2026-12-29T02:11:14Z")
        self.assertIsNone(obs.source_url)
        self.assertIsNone(obs.image_files.medium)

    def test_dedupe_observations_removes_duplicate_mission_and_id(self) -> None:
        a = normalize_nasa_raw_image("mars2020-perseverance", _sample_raw_item("IMG_1"))
        b = normalize_nasa_raw_image("mars2020-perseverance", _sample_raw_item("IMG_1"))
        c = normalize_nasa_raw_image("msl-curiosity", _sample_raw_item("IMG_1"))
        assert a and b and c
        deduped = _dedupe_observations([a, b, c])
        self.assertEqual(len(deduped), 2)


class NasaRawImagesAdapterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.adapter = NasaRawImagesAdapter()
        self.mission = MISSION_BY_ID["mars2020-perseverance"]

    def tearDown(self) -> None:
        self.adapter.close()

    def test_success_fresh_cache_and_stale_fallback_preserve_honesty(self) -> None:
        payload = json.dumps({
            "images": [_sample_raw_item("IMG_A"), _sample_raw_item("IMG_A"), _sample_raw_item("IMG_B")],
            "total_results": 50,
            "total_images": 1000,
        }).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, payload)

        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.missions_service.time.monotonic", return_value=1000.0):
            first = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=12)
        self.assertEqual(first.availability, "available")
        self.assertEqual(first.retrieval_mode, "live_fetch")
        self.assertFalse(first.is_stale_fallback)
        self.assertEqual(len(first.observations), 2)  # deduplicated
        self.assertTrue(first.has_more)

        # Fresh cache hit within TTL does not call upstream
        mock_client.stream.reset_mock()
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.missions_service.time.monotonic", return_value=1000.0 + 30.0):
            cached = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=12)
        self.assertEqual(cached.retrieval_mode, "fresh_cache")
        self.assertEqual(cached.cache_age_seconds, 30.0)
        mock_client.stream.assert_not_called()

        # Expired cache + upstream HTTP 500 -> stale fallback (with 1 retry = 2 calls)
        mock_client.stream.side_effect = [
            _mock_stream_response(503, b"err"),
            _mock_stream_response(503, b"err"),
        ]
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.missions_service.time.sleep", return_value=None), \
             patch("backend.science_api.missions_service.time.monotonic", return_value=1000.0 + MISSIONS_CACHE_TTL_SEC + 120.0):
            stale = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=12)
        self.assertEqual(stale.retrieval_mode, "stale_fallback")
        self.assertTrue(stale.is_stale_fallback)
        self.assertEqual(stale.availability, "partially_available")
        self.assertEqual(mock_client.stream.call_count, 2)
        self.assertIn("NOT live", stale.availability_note)

    def test_valid_empty_response_is_no_data_returned_not_unavailable(self) -> None:
        payload = json.dumps({"images": [], "total_results": 0, "total_images": 1000}).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=12, sol_min=9999)
        self.assertEqual(res.availability, "no_data_returned")
        self.assertEqual(res.observations, [])
        self.assertIsNone(res.error_message)

    def test_timeout_malformed_json_missing_images_and_oversized_payload(self) -> None:
        # Timeout retries exactly once then reports temporarily_unavailable without claiming mission inactive
        mock_client = MagicMock()
        mock_client.stream.side_effect = httpx.ReadTimeout("timed out")
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.missions_service.time.sleep", return_value=None):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=12)
        self.assertEqual(res.availability, "temporarily_unavailable")
        self.assertEqual(mock_client.stream.call_count, 2)
        self.assertIn("does NOT indicate", res.availability_note)

        # Malformed JSON
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, b"{not valid json")
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=6)
        self.assertEqual(res.availability, "temporarily_unavailable")
        self.assertIn("malformed JSON", res.error_message or "")

        # Missing 'images' list
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, json.dumps({"ok": True}).encode("utf-8"))
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=1, page_size=6)
        self.assertEqual(res.availability, "temporarily_unavailable")
        self.assertIn("images", res.error_message or "")

        # Oversized payload (> 2 MiB)
        mock_client = MagicMock()
        oversized = b"x" * (MISSIONS_MAX_RESPONSE_BYTES + 1024)
        mock_client.stream.return_value = _mock_stream_response(200, oversized)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=2, page_size=6)
        self.assertEqual(res.availability, "temporarily_unavailable")
        self.assertIn("2 MiB", res.error_message or "")

        # HTTP 302 redirect is refused (follow_redirects=False SSRF guard)
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(302, b"")
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=3, page_size=6)
        self.assertEqual(res.availability, "temporarily_unavailable")
        self.assertIn("302", res.error_message or "")

    def test_bool_and_negative_totals_sanitized_to_none(self) -> None:
        payload = json.dumps({
            "images": [_sample_raw_item("IMG_BOOL")],
            "total_results": True,
            "total_images": -5,
        }).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.adapter.fetch_observations(self.mission, rss_category="mars2020", page=0, page_size=6)
        self.assertEqual(res.availability, "available")
        self.assertIsNone(res.total_matching_results)
        self.assertIsNone(res.total_mission_images)
        self.assertFalse(res.has_more)


class MissionsApiRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_api_rate_limits()
        self.adapter = NasaRawImagesAdapter()
        app.dependency_overrides[get_missions_adapter] = lambda: self.adapter
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(get_missions_adapter, None)
        self.adapter.close()
        reset_api_rate_limits()

    def test_list_missions_filters_and_sources_status_route_precedence(self) -> None:
        r_all = self.client.get("/api/v1/missions")
        self.assertEqual(r_all.status_code, 200)
        self.assertEqual(r_all.json()["total_count"], 6)

        r_ended = self.client.get("/api/v1/missions?operational_status=ended")
        self.assertEqual(r_ended.status_code, 200)
        ended_ids = {m["mission_id"] for m in r_ended.json()["missions"]}
        self.assertEqual(ended_ids, {"mars-odyssey", "maven"})

        r_status = self.client.get("/api/v1/missions/sources/status")
        self.assertEqual(r_status.status_code, 200)
        src_ids = {s["source_id"] for s in r_status.json()["sources"]}
        self.assertIn("nasa_jpl_mars2020_raw_images", src_ids)
        self.assertIn("usgs_stac_themis_archive", src_ids)

    def test_detail_and_unsupported_observations_endpoint(self) -> None:
        r_404 = self.client.get("/api/v1/missions/does-not-exist")
        self.assertEqual(r_404.status_code, 404)

        r_detail = self.client.get("/api/v1/missions/mars-odyssey")
        self.assertEqual(r_detail.status_code, 200)
        self.assertEqual(r_detail.json()["mission"]["operational_status"], "ended")

        r_obs_unsupported = self.client.get("/api/v1/missions/maven/observations")
        self.assertEqual(r_obs_unsupported.status_code, 200)
        body = r_obs_unsupported.json()
        self.assertEqual(body["availability"], "unsupported")
        self.assertEqual(body["retrieval_mode"], "catalogue_only")
        self.assertEqual(body["observations"], [])

    def test_observations_query_validation_rejects_invalid_combinations(self) -> None:
        self.assertEqual(self.client.get("/api/v1/missions/mars2020-perseverance/observations?sol=10&sol_min=5").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/missions/mars2020-perseverance/observations?sol_min=50&sol_max=10").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/missions/mars2020-perseverance/observations?page_size=100").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/missions/mars2020-perseverance/observations?instrument=foo;rm").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/missions/mars2020-perseverance/observations?category=bad$cat").status_code, 422)

    def test_observations_route_proxies_bounded_adapter_and_resets_rate_limit(self) -> None:
        # Before first query, supported rover availability is 'unknown' (not hardcoded 'available')
        pre = self.client.get("/api/v1/missions/mars2020-perseverance").json()
        self.assertEqual(pre["mission"]["data_availability"], "unknown")
        self.assertEqual(pre["mission"]["operational_status"], "extended_mission")

        payload = json.dumps({"images": [_sample_raw_item("OBS_1")], "total_results": 1, "total_images": 100}).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream_response(200, payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            res = self.client.get("/api/v1/missions/mars2020-perseverance/observations?sol=2082&page_size=6")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["availability"], "available")
        self.assertEqual(body["observations"][0]["observation_id"], "OBS_1")
        self.assertIsNone(body["observations"][0]["coordinates"])

        # After successful query, list and detail reflect live adapter availability honestly
        post_detail = self.client.get("/api/v1/missions/mars2020-perseverance").json()
        self.assertEqual(post_detail["mission"]["data_availability"], "available")
        self.assertEqual(post_detail["source_health"]["availability"], "available")

        # After upstream failure on an uncached query, availability updates without marking mission inactive
        mock_fail = MagicMock()
        mock_fail.stream.return_value = _mock_stream_response(503, b"down")
        with patch.object(self.adapter, "_get_client", return_value=mock_fail), \
             patch("backend.science_api.missions_service.time.sleep", return_value=None):
            fail_res = self.client.get("/api/v1/missions/mars2020-perseverance/observations?sol=2081&page_size=6")
        self.assertEqual(fail_res.status_code, 200)
        self.assertEqual(fail_res.json()["availability"], "temporarily_unavailable")
        after_fail = self.client.get("/api/v1/missions").json()["missions"]
        p_rec = next(m for m in after_fail if m["mission_id"] == "mars2020-perseverance")
        self.assertEqual(p_rec["data_availability"], "temporarily_unavailable")
        self.assertEqual(p_rec["operational_status"], "extended_mission")

        # Rate limiter tracks /api/v1/missions and resets cleanly
        self.assertGreater(len(missions_rate_limiter._buckets), 0)
        reset_api_rate_limits()
        self.assertEqual(len(missions_rate_limiter._buckets), 0)


if __name__ == "__main__":
    unittest.main()
