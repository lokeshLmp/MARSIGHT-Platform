"""Deterministic unit, scientific-integrity, and API tests for G4-D Mars Environment Intelligence."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse

import httpx
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.security import environment_intel_rate_limiter, reset_api_rate_limits
from backend.science_api.environment_catalogue import (
    ENVIRONMENT_OBSERVATIONS,
    ENVIRONMENT_OBSERVATION_BY_ID,
    ENVIRONMENT_SOURCES,
    ENVIRONMENT_SOURCE_BY_ID,
    ENVIRONMENT_SYNTHESIS,
)
from backend.science_api.environment_service import (
    ENV_CACHE_TTL_SEC,
    NasaMarsWeatherAdapter,
    STALE_FEED_DAYS_THRESHOLD,
    _ALLOWED_ENV_HOSTS,
    _compute_staleness,
    _normalize_weather_sol,
    _parse_opt_float,
    _safe_env_https_url,
    get_weather_adapter,
)

FIXED_NOW_UTC = datetime(2027, 1, 2, 6, 0, 0, tzinfo=timezone.utc)


def _mock_datetime_now(fixed_dt: datetime) -> MagicMock:
    mock_dt = MagicMock(wraps=datetime)
    mock_dt.now.return_value = fixed_dt
    return mock_dt


def _mock_stream(status_code: int = 200, body: bytes = b"{}") -> MagicMock:
    resp = MagicMock()
    resp.status_code = status_code
    resp.iter_bytes.side_effect = lambda: iter([body])
    cm = MagicMock()
    cm.__enter__.return_value = resp
    cm.__exit__.return_value = False
    return cm


class EnvironmentCatalogueIntegrityTests(unittest.TestCase):
    def test_catalogue_referential_integrity_and_strict_https_allowlist(self) -> None:
        self.assertGreaterEqual(len(ENVIRONMENT_SOURCES), 8)
        self.assertEqual(len(ENVIRONMENT_SOURCE_BY_ID), len(ENVIRONMENT_SOURCES))
        self.assertEqual(len(ENVIRONMENT_OBSERVATION_BY_ID), len(ENVIRONMENT_OBSERVATIONS))

        for obs in ENVIRONMENT_OBSERVATIONS:
            self.assertIn(obs.source_id, ENVIRONMENT_SOURCE_BY_ID)
        for syn in ENVIRONMENT_SYNTHESIS:
            for oid in syn.supporting_observation_ids:
                self.assertIn(oid, ENVIRONMENT_OBSERVATION_BY_ID)
            for sid in syn.supporting_source_ids:
                self.assertIn(sid, ENVIRONMENT_SOURCE_BY_ID)

        urls = [s.url for s in ENVIRONMENT_SOURCES] + [o.source_url for o in ENVIRONMENT_OBSERVATIONS]
        for u in urls:
            parsed = urlparse(u)
            self.assertEqual(parsed.scheme, "https", f"Non-HTTPS URL: {u}")
            self.assertIn(parsed.port, (None, 443))
            self.assertIsNone(parsed.username)
            self.assertIsNone(parsed.password)
            self.assertNotIn("\\", u)
            self.assertIn((parsed.hostname or "").lower(), _ALLOWED_ENV_HOSTS, f"Unallowlisted host: {u}")

    def test_rad_and_factsheet_baselines_preserve_scientific_honesty(self) -> None:
        rad_eq = ENVIRONMENT_OBSERVATION_BY_ID["rad-msl-gcr-dose-eq"]
        self.assertEqual(rad_eq.numeric_value, 0.64)
        self.assertEqual(rad_eq.uncertainty, "± 0.12 mSv/day")
        self.assertEqual(rad_eq.unit, "mSv/day")
        self.assertEqual(rad_eq.freshness, "historical")
        self.assertEqual(rad_eq.measurement_classification, "calibrated_processed_product")
        self.assertIn("Hassler et al. (2014)", rad_eq.source_organization)
        self.assertIn("2012", rad_eq.temporal_coverage)
        self.assertIn("2013", rad_eq.temporal_coverage)
        self.assertIn("not_current_dosimetry", rad_eq.quality_flags)

        rad_abs = ENVIRONMENT_OBSERVATION_BY_ID["rad-msl-gcr-absorbed"]
        self.assertEqual(rad_abs.numeric_value, 0.21)
        self.assertEqual(rad_abs.uncertainty, "± 0.04 mGy/day")
        self.assertEqual(rad_abs.unit, "mGy/day")
        self.assertEqual(rad_abs.freshness, "historical")
        self.assertIn("Hassler et al. (2014)", rad_abs.source_organization)

        p_ref = ENVIRONMENT_OBSERVATION_BY_ID["ref-mars-pressure-mean"]
        self.assertEqual(p_ref.numeric_value, 6.36)
        self.assertEqual(p_ref.unit, "mb")
        self.assertEqual(p_ref.freshness, "reference_constant")
        self.assertEqual(p_ref.measurement_classification, "historical_summary")

    def test_catalogue_weather_sources_reflect_verified_staleness_and_endpoint_semantics(self) -> None:
        rems_src = ENVIRONMENT_SOURCE_BY_ID["nasa_jpl_msl_rems_weather"]
        meda_src = ENVIRONMENT_SOURCE_BY_ID["nasa_jpl_m2020_meda_weather"]
        for src in (rems_src, meda_src):
            self.assertEqual(src.access_method, "public_json_api")
            self.assertEqual(src.access_status, "verified_api")
            self.assertEqual(src.operational_or_archival, "stale_public_feed")
            self.assertTrue(any("HTTP 200" in lim for lim in src.limitations))
            self.assertTrue(any("Point-in-time snapshot" in lim and "dynamically" in lim for lim in src.limitations))
            self.assertIn("re-evaluated dynamically at runtime", src.update_frequency or "")


class EnvironmentParsingAndAdapterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.adapter = NasaMarsWeatherAdapter()

    def tearDown(self) -> None:
        self.adapter.close()

    def test_url_and_numeric_sanitization(self) -> None:
        self.assertIsNotNone(_safe_env_https_url("https://mars.nasa.gov/rss/api/?feed=weather&category=msl&feedtype=json"))
        self.assertIsNone(_safe_env_https_url("http://mars.nasa.gov/rss/api/"))
        self.assertIsNone(_safe_env_https_url("https://evil.example/api"))
        self.assertIsNone(_safe_env_https_url("https://mars.nasa.gov:8443/api"))
        self.assertIsNone(_safe_env_https_url("https://user:pw@mars.nasa.gov/api"))
        self.assertIsNone(_safe_env_https_url("https://mars.nasa.gov\\evil"))
        self.assertIsNone(_safe_env_https_url("https://mars.nasa.gov/\r\nx"))

        self.assertIsNone(_parse_opt_float("--"))
        self.assertIsNone(_parse_opt_float(True))
        self.assertIsNone(_parse_opt_float("NaN"))
        self.assertIsNone(_parse_opt_float("inf"))
        self.assertEqual(_parse_opt_float("777.5"), 777.5)

        rec = _normalize_weather_sol(
            {
                "sol": "1127",
                "terrestrial_date": "2024-04-21",
                "ls": "240.2",
                "pressure": "-5",  # impossible negative pressure
                "min_temp": "-300",  # below absolute zero
                "max_temp": "--",
            },
            is_rems=False,
        )
        assert rec is not None
        self.assertIsNone(rec.pressure_pa)
        self.assertIsNone(rec.min_air_temp_c)
        self.assertIsNone(rec.max_air_temp_c)
        self.assertIn("pressure_pa", rec.missing_fields)

    def test_rems_success_cache_stale_fallback_and_meda_staleness(self) -> None:
        rems_payload = json.dumps({
            "descriptions": {"disclaimer_en": "Provided by CAB for outreach purposes only."},
            "soles": [
                {"sol": "4995", "terrestrial_date": "2026-12-28", "ls": "341", "min_temp": "-71", "max_temp": "-5", "pressure": "777", "atmo_opacity": "Sunny"},
                {"sol": "4995", "terrestrial_date": "2026-12-28", "ls": "341", "min_temp": "-71", "max_temp": "-5", "pressure": "777", "atmo_opacity": "Sunny"},
                {"sol": "4994", "terrestrial_date": "2026-12-27", "ls": "340", "min_temp": "--", "max_temp": "-7", "pressure": "--", "atmo_opacity": "Sunny"},
            ],
        }).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, rems_payload)

        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=100.0):
            first = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        self.assertEqual(first.access_status, "verified_api")
        self.assertEqual(first.retrieval_mode, "direct_fetch")
        self.assertTrue(first.retrieval_succeeded)
        self.assertEqual(first.cache_status, "bypassed_direct_fetch")
        self.assertEqual(first.freshness, "delayed_public_feed")
        self.assertEqual(first.measurement_classification, "historical_summary")
        self.assertEqual(len(first.sols), 2)  # deduplicated
        self.assertIn("outreach", (first.upstream_disclaimer or "").lower())
        assert first.summary is not None
        self.assertEqual(first.summary.pressure_valid_count, 1)
        self.assertFalse(first.summary.is_upstream_stale)
        self.assertEqual(first.summary.observation_age_days, 5)
        self.assertEqual(first.summary.stale_threshold_days, STALE_FEED_DAYS_THRESHOLD)

        # Fresh cache hit
        mock_client.stream.reset_mock()
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=200.0):
            cached = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        self.assertEqual(cached.retrieval_mode, "fresh_cache")
        self.assertEqual(cached.cache_status, "fresh_local_cache")
        self.assertTrue(cached.retrieval_succeeded)
        mock_client.stream.assert_not_called()

        # Expired cache + 503 -> stale fallback with access_status=temporarily_unavailable
        mock_client.stream.side_effect = [_mock_stream(503, b"err"), _mock_stream(503, b"err")]
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.sleep", return_value=None), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=100.0 + ENV_CACHE_TTL_SEC + 60.0):
            stale = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        self.assertEqual(stale.access_status, "temporarily_unavailable")
        self.assertEqual(stale.retrieval_mode, "stale_fallback")
        self.assertEqual(stale.cache_status, "stale_cache_fallback")
        self.assertFalse(stale.retrieval_succeeded)
        self.assertTrue(stale.is_stale_fallback)
        self.assertEqual(mock_client.stream.call_count, 2)

        # Frozen MEDA feed (2024-04-27) automatically flagged stale_upstream_feed
        meda_payload = json.dumps({
            "sols": [
                {"sol": "1133", "terrestrial_date": "2024-04-27", "ls": "244.1", "min_temp": -79.3, "max_temp": -24.7, "pressure": 778.9},
            ]
        }).encode("utf-8")
        mock_meda = MagicMock()
        mock_meda.stream.return_value = _mock_stream(200, meda_payload)
        with patch.object(self.adapter, "_get_client", return_value=mock_meda), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)):
            meda = self.adapter.get_rover_weather("mars2020-perseverance", limit=7)
        self.assertEqual(meda.freshness, "stale_upstream_feed")
        self.assertEqual(meda.access_status, "verified_api")
        assert meda.summary is not None
        self.assertTrue(meda.summary.is_upstream_stale)
        self.assertEqual(meda.summary.observation_age_days, 980)
        self.assertIn("2024-04-27", meda.summary.staleness_note or "")

    def test_rems_older_than_30_days_is_stale_and_cache_does_not_override_staleness(self) -> None:
        old_rems_payload = json.dumps({
            "descriptions": {"disclaimer_en": "Provided by CAB for outreach purposes only."},
            "soles": [
                {"sol": "4995", "terrestrial_date": "2026-08-25", "ls": "341", "min_temp": "-71", "max_temp": "-5", "pressure": "777"},
            ],
        }).encode("utf-8")
        mock_client = MagicMock()
        mock_client.stream.return_value = _mock_stream(200, old_rems_payload)

        # Direct retrieval today (2027-01-02) MUST NOT make 2026-08-25 observations fresh.
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=500.0):
            direct = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        self.assertEqual(direct.access_status, "verified_api")
        self.assertTrue(direct.retrieval_succeeded)
        self.assertEqual(direct.retrieved_at_utc, "2027-01-02T06:00:00Z")
        self.assertEqual(direct.freshness, "stale_upstream_feed")
        assert direct.summary is not None
        self.assertTrue(direct.summary.is_upstream_stale)
        self.assertEqual(direct.summary.observation_age_days, 130)
        self.assertIn("2026-08-25", direct.summary.staleness_note or "")
        self.assertIn("130 days old", direct.summary.staleness_note or "")

        # Local cache hit within TTL MUST still report upstream observations as stale.
        mock_client.stream.reset_mock()
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=600.0):
            cached = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        mock_client.stream.assert_not_called()
        self.assertEqual(cached.cache_status, "fresh_local_cache")
        self.assertEqual(cached.cache_age_seconds, 100.0)
        self.assertEqual(cached.freshness, "stale_upstream_feed")
        assert cached.summary is not None
        self.assertTrue(cached.summary.is_upstream_stale)
        self.assertEqual(cached.summary.observation_age_days, 130)

        # Failed upstream returning stale local cache MUST preserve both failure AND upstream staleness.
        mock_client.stream.side_effect = [_mock_stream(503, b"err"), _mock_stream(503, b"err")]
        with patch.object(self.adapter, "_get_client", return_value=mock_client), \
             patch("backend.science_api.environment_service.datetime", _mock_datetime_now(FIXED_NOW_UTC)), \
             patch("backend.science_api.environment_service.time.sleep", return_value=None), \
             patch("backend.science_api.environment_service.time.monotonic", return_value=500.0 + ENV_CACHE_TTL_SEC + 30.0):
            fb = self.adapter.get_rover_weather("msl-curiosity", limit=10)
        self.assertFalse(fb.retrieval_succeeded)
        self.assertTrue(fb.is_stale_fallback)
        self.assertEqual(fb.cache_status, "stale_cache_fallback")
        self.assertEqual(fb.access_status, "temporarily_unavailable")
        self.assertEqual(fb.freshness, "stale_upstream_feed")
        assert fb.summary is not None
        self.assertTrue(fb.summary.is_upstream_stale)

    def test_staleness_threshold_boundaries_and_invalid_or_future_timestamps(self) -> None:
        # Exactly 30 days old -> within delayed_public_feed threshold (not stale)
        stale_30, age_30, note_30 = _compute_staleness("2026-12-03", FIXED_NOW_UTC)
        self.assertFalse(stale_30)
        self.assertEqual(age_30, 30)
        self.assertIsNone(note_30)

        # 31 days old -> stale_upstream_feed
        stale_31, age_31, note_31 = _compute_staleness("2026-12-02", FIXED_NOW_UTC)
        self.assertTrue(stale_31)
        self.assertEqual(age_31, 31)
        self.assertIn("31 days old", note_31 or "")

        # Missing, malformed, trailing-garbage, invalid calendar, and future dates fail safely
        for bad in (None, "", "   ", "--", "not-a-date", "2026-12-28xyz", "2026-02-30", "2026-12-28T00:00:00Z"):
            is_stale, age, note = _compute_staleness(bad, FIXED_NOW_UTC)
            self.assertTrue(is_stale, f"Expected stale for {bad!r}")
            self.assertIsNone(age)
            self.assertIsNotNone(note)

        is_stale_future, age_future, note_future = _compute_staleness("2027-01-10", FIXED_NOW_UTC)
        self.assertTrue(is_stale_future)
        self.assertEqual(age_future, -8)
        self.assertIn("future", (note_future or "").lower())

    def test_redirect_timeout_malformed_and_oversized_rejected(self) -> None:
        mock_c = MagicMock()
        mock_c.stream.return_value = _mock_stream(302, b"")
        with patch.object(self.adapter, "_get_client", return_value=mock_c):
            r = self.adapter.get_rover_weather("mars2020-perseverance")
        self.assertEqual(r.access_status, "temporarily_unavailable")
        self.assertIn("302", r.error_message or "")

        mock_c = MagicMock()
        mock_c.stream.side_effect = httpx.ReadTimeout("timeout")
        with patch.object(self.adapter, "_get_client", return_value=mock_c), \
             patch("backend.science_api.environment_service.time.sleep", return_value=None):
            r = self.adapter.get_rover_weather("mars2020-perseverance")
        self.assertEqual(r.access_status, "temporarily_unavailable")
        self.assertEqual(mock_c.stream.call_count, 2)

        mock_c = MagicMock()
        mock_c.stream.return_value = _mock_stream(200, b"{not json")
        with patch.object(self.adapter, "_get_client", return_value=mock_c):
            r = self.adapter.get_rover_weather("mars2020-perseverance")
        self.assertEqual(r.access_status, "temporarily_unavailable")

        mock_c = MagicMock()
        mock_c.stream.return_value = _mock_stream(200, b"x" * 300_000)
        with patch.object(self.adapter, "_get_client", return_value=mock_c):
            r = self.adapter.get_rover_weather("mars2020-perseverance")
        self.assertEqual(r.access_status, "temporarily_unavailable")
        self.assertIn("safety limit", r.error_message or "")


class EnvironmentApiRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_api_rate_limits()
        self.adapter = NasaMarsWeatherAdapter()
        app.dependency_overrides[get_weather_adapter] = lambda: self.adapter
        self.client = TestClient(app)

    def tearDown(self) -> None:
        app.dependency_overrides.pop(get_weather_adapter, None)
        self.adapter.close()
        reset_api_rate_limits()

    def test_all_environment_intelligence_routes_and_rate_limiter(self) -> None:
        ov = self.client.get("/api/v1/environment/intelligence/overview")
        self.assertEqual(ov.status_code, 200)
        counts = ov.json()["counts"]
        self.assertEqual(counts["total_sources"], len(ENVIRONMENT_SOURCES))
        self.assertEqual(counts["total_catalogue_observations"], len(ENVIRONMENT_OBSERVATIONS))
        self.assertEqual(counts["total_synthesis_items"], len(ENVIRONMENT_SYNTHESIS))

        self.assertEqual(self.client.get("/api/v1/environment/intelligence/sources").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/environment/intelligence/observations?domain=radiation_space").json()["total_matching"], 2)
        self.assertEqual(self.client.get("/api/v1/environment/intelligence/observations/rad-msl-gcr-dose-eq").status_code, 200)
        self.assertEqual(self.client.get("/api/v1/environment/intelligence/observations/unknown").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/environment/intelligence/synthesis?domain=weather_dust").json()["total_count"], 1)

        self.assertEqual(self.client.get("/api/v1/environment/intelligence/rover-weather/invalid").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/environment/intelligence/rover-weather/msl-curiosity?sol_min=500&sol_max=100").status_code, 422)

        self.assertGreater(len(environment_intel_rate_limiter._buckets), 0)
        reset_api_rate_limits()
        self.assertEqual(len(environment_intel_rate_limiter._buckets), 0)


if __name__ == "__main__":
    unittest.main()
