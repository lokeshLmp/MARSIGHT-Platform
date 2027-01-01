"""Deterministic unit, scientific-integrity, and API tests for G4-C Mars Mission Archives."""

from __future__ import annotations

import json
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse

import httpx
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.security import archives_rate_limiter, reset_api_rate_limits
from backend.science_api.archives_catalogue import (
    ARCHIVE_DATASETS,
    ARCHIVE_DATASET_BY_ID,
    ARCHIVE_INSTRUMENTS,
    ARCHIVE_MISSIONS,
    ARCHIVE_MISSION_BY_ID,
    ARCHIVE_SOURCES,
    ARCHIVE_SOURCE_BY_ID,
)
from backend.science_api.archives_service import (
    ALLOWED_ARCHIVE_HOSTS,
    ARCHIVES_CACHE_TTL_SEC,
    ARCHIVES_MAX_RESPONSE_BYTES,
    NasaImageLibraryAdapter,
    _safe_https_url,
    get_archive_media_adapter,
    normalize_nasa_media_item,
)
from backend.science_api.missions_catalogue import MISSION_BY_ID


def _mock_stream(status_code: int = 200, body: bytes = b"{}") -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.iter_bytes.side_effect = lambda: iter([body])
    cm = MagicMock()
    cm.__enter__.return_value = resp
    cm.__exit__.return_value = False
    return cm


def _sample_media_item(
    nasa_id: str = "PIA00565",
    *,
    date_created: str = "1997-02-28T03:03:08Z",
    href: str = "https://images-assets.nasa.gov/image/PIA00565/PIA00565~thumb.jpg",
) -> dict:
    return {
        "data": [
            {
                "nasa_id": nasa_id,
                "title": f"Mars Archive Sample {nasa_id}",
                "description": "Historical public-release image.",
                "center": "JPL",
                "date_created": date_created,
                "media_type": "image",
            }
        ],
        "links": [{"href": href, "render": "image"}],
    }


class ArchiveCatalogueIntegrityTests(unittest.TestCase):
    def test_sixteen_missions_and_all_referential_links_valid(self) -> None:
        self.assertEqual(len(ARCHIVE_MISSIONS), 16)
        self.assertEqual(len(ARCHIVE_MISSION_BY_ID), 16)
        self.assertEqual(len(ARCHIVE_DATASET_BY_ID), len(ARCHIVE_DATASETS))
        self.assertEqual(len(ARCHIVE_SOURCE_BY_ID), len(ARCHIVE_SOURCES))

        for m in ARCHIVE_MISSIONS:
            for did in m.dataset_ids:
                self.assertIn(did, ARCHIVE_DATASET_BY_ID, f"Missing dataset {did} on {m.mission_id}")
            for inst in m.instruments:
                for did in inst.associated_dataset_ids:
                    self.assertIn(did, ARCHIVE_DATASET_BY_ID, f"Missing dataset {did} on {inst.instrument_id}")

        for ds in ARCHIVE_DATASETS:
            self.assertIn(ds.mission_id, ARCHIVE_MISSION_BY_ID)
            self.assertIn(ds.source_id, ARCHIVE_SOURCE_BY_ID)

    def test_all_catalogue_urls_pass_strict_https_allowlist(self) -> None:
        all_urls: list[str] = []
        for s in ARCHIVE_SOURCES:
            all_urls.append(s.base_url)
        for m in ARCHIVE_MISSIONS:
            all_urls.extend([m.official_url, m.status_source_url])
            all_urls.extend(ms.source_url for ms in m.milestones)
        for d in ARCHIVE_DATASETS:
            all_urls.extend([d.external_url, d.official_source_url])

        for u in all_urls:
            parsed = urlparse(u)
            self.assertEqual(parsed.scheme, "https", f"Non-HTTPS URL: {u}")
            self.assertIn(parsed.port, (None, 443), f"Unexpected port in {u}")
            self.assertIsNone(parsed.username)
            self.assertIsNone(parsed.password)
            self.assertNotIn("\\", u)
            host = (parsed.hostname or "").lower()
            allowed_with_api = ALLOWED_ARCHIVE_HOSTS | {"images-api.nasa.gov"}
            self.assertIn(host, allowed_with_api, f"Unallowlisted host: {u}")

    def test_g4b_and_g4c_shared_missions_have_zero_contradictions(self) -> None:
        shared_ids = {
            "mars2020-perseverance",
            "msl-curiosity",
            "mro",
            "mars-express",
            "mars-odyssey",
            "maven",
        }
        for mid in shared_ids:
            g4b = MISSION_BY_ID[mid]
            g4c = ARCHIVE_MISSION_BY_ID[mid]
            self.assertEqual(g4c.active_mission_ref, mid)
            self.assertEqual(g4c.mission_status, g4b.operational_status)
            self.assertEqual(g4c.launch_date, g4b.launch_date)
            self.assertEqual(g4c.arrival_date, g4b.arrival_date)
            self.assertEqual(g4c.end_date, g4b.end_date)
            self.assertEqual(g4c.official_url, g4b.official_url)
            self.assertEqual(g4c.status_source_url, g4b.status_source_url)

    def test_failed_and_historical_missions_preserve_epistemic_honesty(self) -> None:
        mpl = ARCHIVE_MISSION_BY_ID["mars-polar-lander"]
        self.assertEqual(mpl.mission_status, "failed_at_landing")
        self.assertTrue(all(not i.archive_available for i in mpl.instruments))
        self.assertEqual(ARCHIVE_DATASET_BY_ID["mpl-historical-record"].access_status, "historical_info_only")

        beagle = ARCHIVE_MISSION_BY_ID["beagle-2"]
        self.assertEqual(beagle.mission_status, "failed_after_landing")
        self.assertTrue(all(not i.archive_available for i in beagle.instruments))
        self.assertEqual(ARCHIVE_DATASET_BY_ID["beagle2-hirise-confirmation"].access_status, "historical_info_only")
        self.assertTrue(any(ms.date_iso == "2015-01" for ms in beagle.milestones))

        ing = ARCHIVE_MISSION_BY_ID["ingenuity"]
        self.assertEqual(ing.mission_status, "completed")
        self.assertEqual(ing.end_date, "2024-01-18")

        self.assertEqual(ARCHIVE_MISSION_BY_ID["mars-odyssey"].end_date, "2026-12-07")
        self.assertEqual(ARCHIVE_MISSION_BY_ID["maven"].end_date, "2026-06-03")


class ArchiveMediaAdapterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.adapter = NasaImageLibraryAdapter()

    def tearDown(self) -> None:
        self.adapter.close()

    def test_safe_https_url_rejects_ssrf_and_malformed_inputs(self) -> None:
        self.assertIsNotNone(_safe_https_url("https://pds-geosciences.wustl.edu/missions/mgs/"))
        self.assertIsNone(_safe_https_url("http://pds.nasa.gov/"))
        self.assertIsNone(_safe_https_url("https://evil.example/data"))
        self.assertIsNone(_safe_https_url("https://pds.nasa.gov:8443/"))
        self.assertIsNone(_safe_https_url("https://user:pass@pds.nasa.gov/"))
        self.assertIsNone(_safe_https_url("https://pds.nasa.gov\\evil"))
        self.assertIsNone(_safe_https_url("https://pds.nasa.gov/\r\nX:1"))

    def test_normalize_media_item_preserves_tz_and_strips_untrusted_thumbnail(self) -> None:
        no_tz = normalize_nasa_media_item(_sample_media_item("PIA_1", date_created="1997-02-28T03:03:08", href="https://evil.example/a.jpg"))
        assert no_tz is not None
        self.assertEqual(no_tz.library_catalog_date_raw, "1997-02-28T03:03:08")
        self.assertIsNone(no_tz.library_catalog_date_utc)
        self.assertIsNone(no_tz.thumbnail_url)
        self.assertEqual(no_tz.evidence_classification, "secondary_historical_media")

        bad_id = normalize_nasa_media_item(_sample_media_item("../evil"))
        self.assertIsNone(bad_id)

    def test_adapter_cache_stale_fallback_and_failure_modes(self) -> None:
        payload = json.dumps({
            "collection": {
                "metadata": {"total_hits": 25},
                "items": [_sample_media_item("PIA1"), _sample_media_item("PIA1"), _sample_media_item("PIA2")],
            }
        }).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, payload)

        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.archives_service.time.monotonic", return_value=100.0):
            first = self.adapter.search_media(query="Viking", mission_id="viking-1", page=0, page_size=12)
        self.assertEqual(first.access_status, "verified_api")
        self.assertEqual(first.retrieval_mode, "live_fetch")
        self.assertEqual(len(first.items), 2)  # deduplicated
        self.assertTrue(first.has_more)

        # Fresh cache hit
        mock_client.stream.reset_mock()
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.archives_service.time.monotonic", return_value=160.0):
            cached = self.adapter.search_media(query="Viking", mission_id="viking-1", page=0, page_size=12)
        self.assertEqual(cached.retrieval_mode, "fresh_cache")
        mock_client.stream.assert_not_called()

        # Expired cache + upstream 503 -> stale fallback (1 retry = 2 calls)
        mock_client.stream.side_effect = [_mock_stream(503, b"err"), _mock_stream(503, b"err")]
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.archives_service.time.sleep", return_value=None), \
             patch("backend.science_api.archives_service.time.monotonic", return_value=100.0 + ARCHIVES_CACHE_TTL_SEC + 60.0):
            stale = self.adapter.search_media(query="Viking", mission_id="viking-1", page=0, page_size=12)
        self.assertEqual(stale.access_status, "temporarily_unavailable")
        self.assertEqual(stale.retrieval_mode, "stale_fallback")
        self.assertTrue(stale.is_stale_fallback)
        self.assertEqual(mock_client.stream.call_count, 2)

        # HTTP 302 redirect refused (SSRF)
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(302, b"")
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            redir = self.adapter.search_media(query="RedirectTest", mission_id=None, page=0, page_size=6)
        self.assertEqual(redir.access_status, "temporarily_unavailable")
        self.assertIn("302", redir.error_message or "")

        # Oversized payload (> 2 MiB)
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, b"a" * (ARCHIVES_MAX_RESPONSE_BYTES + 100))
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            big = self.adapter.search_media(query="OversizedTest", mission_id=None, page=0, page_size=6)
        self.assertEqual(big.access_status, "temporarily_unavailable")
        self.assertIn("2 MiB", big.error_message or "")

        # Timeout retries once
        mock_client = MagicMock()
        mock_client.stream.side_effect = httpx.ReadTimeout("timeout")
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.archives_service.time.sleep", return_value=None):
            to = self.adapter.search_media(query="TimeoutTest", mission_id=None, page=0, page_size=6)
        self.assertEqual(to.access_status, "temporarily_unavailable")
        self.assertEqual(mock_client.stream.call_count, 2)

        # Malformed JSON & boolean total_hits
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, b"{bad")
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            bad_json = self.adapter.search_media(query="BadJson", mission_id=None, page=0, page_size=6)
        self.assertEqual(bad_json.access_status, "temporarily_unavailable")

        mock_client = MagicMock()
        bool_payload = json.dumps({"collection": {"metadata": {"total_hits": True}, "items": [_sample_media_item("PIA_B")]}}).encode("utf-8")
        mock_client.stream.return_value = _mock_stream(200, bool_payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            bh = self.adapter.search_media(query="BoolHits", mission_id=None, page=0, page_size=6)
        self.assertIsNone(bh.total_hits)


class ArchivesApiRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_api_rate_limits()
        self.adapter = NasaImageLibraryAdapter()
        app.dependency_overrides[get_archive_media_adapter] = lambda: self.adapter
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(get_archive_media_adapter, None)
        self.adapter.close()
        reset_api_rate_limits()

    def test_overview_counts_match_actual_catalogue(self) -> None:
        r = self.client.get("/api/v1/archives/overview")
        self.assertEqual(r.status_code, 200)
        counts = r.json()["counts"]
        self.assertEqual(counts["total_missions"], len(ARCHIVE_MISSIONS))
        self.assertEqual(counts["total_datasets"], len(ARCHIVE_DATASETS))
        self.assertEqual(counts["total_instruments"], len(ARCHIVE_INSTRUMENTS))
        self.assertEqual(counts["total_source_organizations"], len(ARCHIVE_SOURCES))

    def test_missions_instruments_datasets_filters_and_404s(self) -> None:
        self.assertEqual(self.client.get("/api/v1/archives/sources").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/archives/missions/nonexistent").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/archives/datasets/nonexistent").status_code, 404)

        m_fail = self.client.get("/api/v1/archives/missions?mission_status=failed_at_landing").json()
        self.assertEqual([m["mission_id"] for m in m_fail["missions"]], ["mars-polar-lander"])

        m_inst = self.client.get("/api/v1/archives/missions?instrument=MOLA").json()
        self.assertEqual([m["mission_id"] for m in m_inst["missions"]], ["mars-global-surveyor"])

        d_mola = self.client.get("/api/v1/archives/datasets?product_category=dtm_topography").json()
        self.assertGreaterEqual(d_mola["total_matching"], 3)

        d_detail = self.client.get("/api/v1/archives/datasets/mgs-geo-mola")
        self.assertEqual(d_detail.status_code, 200)
        self.assertEqual(d_detail.json()["source"]["source_id"], "pds_geosciences")

        i_unavail = self.client.get("/api/v1/archives/instruments?archive_available=false").json()
        self.assertGreaterEqual(i_unavail["total_matching"], 3)

    def test_media_route_validation_and_rate_limiter_reset(self) -> None:
        self.assertEqual(self.client.get("/api/v1/archives/media?q=bad;inject$").status_code, 422)
        self.assertEqual(self.client.get("/api/v1/archives/media?q=Viking&mission_id=unknown").status_code, 404)

        payload = json.dumps({"collection": {"metadata": {"total_hits": 1}, "items": [_sample_media_item("PIA999")]}}).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_client):
            r = self.client.get("/api/v1/archives/media?q=Viking&mission_id=viking-1&page_size=6")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["items"][0]["evidence_classification"], "secondary_historical_media")

        self.assertGreater(len(archives_rate_limiter._buckets), 0)
        reset_api_rate_limits()
        self.assertEqual(len(archives_rate_limiter._buckets), 0)


if __name__ == "__main__":
    unittest.main()
