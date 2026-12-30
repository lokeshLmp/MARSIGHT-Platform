"""Offline unittest tests for G4-A.5 JPL Horizons geocentric Earth-Mars endpoint."""

from __future__ import annotations

from datetime import datetime, timezone
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

from backend.app.main import app
from backend.app.security import horizons_rate_limiter, reset_api_rate_limits
from backend.science_api.data_metadata import BoundedByteTtlCache
from backend.science_api.horizons_client import (
    AU_KM,
    C_KM_S,
    HORIZONS_MAX_RESPONSE_BYTES,
    HorizonsClient,
    HorizonsUnavailable,
    get_horizons_client,
    normalize_horizons_epoch,
    parse_horizons_response,
)


def _sample_horizons_payload(
    row_date: str = "2026-Dec-29 12:00",
    delta_au: str = "0.93382533606899",
    deldot: str = "-13.9816864",
    lt_min: str = "7.76638850",
) -> dict:
    result = (
        "Ephemeris / API_USER Test / Horizons\n"
        "Target body name: Mars (499) {source: mar099}\n"
        "Center body name: Earth (399) {source: DE441}\n"
        "Center-site name: GEOCENTRIC\n"
        "EOP coverage : DATA-BASED 1962-JAN-20 TO 2026-DEC-28. PREDICTS-> 2027-MAR-25\n"
        " Date__(UT)__HR:MN, , ,            delta,     deldot,  1-way_down_LT,\n"
        "*********************************************************************\n"
        "$$SOE\n"
        f" {row_date}, , , {delta_au},{deldot},     {lt_min},\n"
        "$$EOE\n"
    )
    return {"signature": {"source": "NASA/JPL Horizons API", "version": "1.2"}, "result": result}


class TestHorizonsEarthMars(unittest.TestCase):
    def test_policy_window_exact_boundaries_and_offset_normalization(self) -> None:
        start_dt, mode_s = normalize_horizons_epoch("1600-01-02T00:00:00Z")
        self.assertEqual(start_dt, datetime(1600, 1, 2, 0, 0, tzinfo=timezone.utc))
        self.assertEqual(mode_s, "explicit_utc")

        end_dt, mode_e = normalize_horizons_epoch("2599-12-31T22:00:00Z")
        self.assertEqual(end_dt, datetime(2599, 12, 31, 22, 0, tzinfo=timezone.utc))
        self.assertEqual(mode_e, "explicit_utc")

        # Policy-guard rejections 1 minute outside conservative window
        # (Verifies MARSIGHT policy validator, NOT upstream JPL Horizons kernel failure.)
        with self.assertRaises(ValueError):
            normalize_horizons_epoch("1600-01-01T23:59:00Z")
        with self.assertRaises(ValueError):
            normalize_horizons_epoch("2599-12-31T22:01:00Z")

        off_dt, _ = normalize_horizons_epoch("2026-12-30T01:30:45+05:30")
        self.assertEqual(off_dt, datetime(2026, 12, 29, 20, 0, tzinfo=timezone.utc))

        off_ok, _ = normalize_horizons_epoch("1600-01-02T05:30:00+05:30")
        self.assertEqual(off_ok, datetime(1600, 1, 2, 0, 0, tzinfo=timezone.utc))
        with self.assertRaises(ValueError):
            normalize_horizons_epoch("1600-01-02T05:29:00+05:30")

        for bad in ("2026-12-29T12:00:00", "not-a-date", "2026-13-45T99:00:00Z"):
            with self.assertRaises(ValueError):
                normalize_horizons_epoch(bad)

        def_dt, def_mode = normalize_horizons_epoch(
            None,
            now_utc=datetime(2026, 12, 29, 12, 34, 56, 789000, tzinfo=timezone.utc),
        )
        self.assertEqual(def_dt, datetime(2026, 12, 29, 12, 34, 0, tzinfo=timezone.utc))
        self.assertEqual(def_mode, "default_server_utc")

    def test_parse_horizons_rejects_http200_error_bad_markers_and_cross_check(self) -> None:
        epoch = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
        ok = parse_horizons_response(_sample_horizons_payload(), epoch)
        self.assertLess(abs(ok["distance_km"] - float("0.93382533606899") * AU_KM), 1e-3)
        self.assertLess(abs(ok["one_way_light_time_min"] - (ok["distance_km"] / C_KM_S / 60.0)), 0.05)

        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response({"error": "Cannot interpret date.", "result": "Cannot interpret date."}, epoch)
        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response({"result": "no markers here"}, epoch)
        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response(_sample_horizons_payload(row_date="2026-Dec-29 13:00"), epoch)
        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response(_sample_horizons_payload(delta_au="n.a."), epoch)
        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response(_sample_horizons_payload(lt_min="12.000000"), epoch)
        with self.assertRaises(HorizonsUnavailable):
            parse_horizons_response(_sample_horizons_payload(delta_au="9.9", lt_min="82.3"), epoch)

    def test_horizons_client_cache_stale_fallback_redirects_and_byte_cap(self) -> None:
        calls = {"count": 0}
        mode = {"behavior": "ok"}

        def handler(request: httpx.Request) -> httpx.Response:
            calls["count"] += 1
            self.assertEqual(request.url.host, "ssd.jpl.nasa.gov")
            self.assertEqual(request.url.scheme, "https")
            b = mode["behavior"]
            if b == "ok":
                return httpx.Response(200, json=_sample_horizons_payload())
            if b == "timeout":
                raise httpx.ReadTimeout("simulated timeout")
            if b == "redirect":
                return httpx.Response(302, headers={"Location": "https://evil.example/"})
            if b == "oversize":
                return httpx.Response(200, content=b"{" + b"a" * (HORIZONS_MAX_RESPONSE_BYTES + 10) + b"}")
            return httpx.Response(503, json={"error": "down"})

        hc = HorizonsClient(
            client=httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False),
            cache=BoundedByteTtlCache(max_entries=16, max_bytes=65_536),
        )
        epoch = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
        t0 = datetime(2026, 12, 29, 12, 5, tzinfo=timezone.utc)

        r1 = hc.fetch_earth_mars(epoch, "explicit_utc", now_utc=t0, now_monotonic=100.0)
        self.assertEqual(r1.source_metadata.retrieval_state, "live_fetch")
        self.assertEqual(r1.source_metadata.freshness_class, "not_applicable")
        self.assertEqual(r1.source_metadata.license.verification_status, "not_stated")
        self.assertEqual(calls["count"], 1)

        r2 = hc.fetch_earth_mars(epoch, "explicit_utc", now_utc=t0, now_monotonic=500.0)
        self.assertEqual(r2.source_metadata.retrieval_state, "fresh_cache")
        self.assertEqual(r2.source_metadata.temporal.retrieved_at, t0)
        self.assertEqual(r2.source_metadata.cache.ttl_seconds, 3600.0)
        self.assertEqual(calls["count"], 1)

        # L-2: default_server_utc hitting the entry cached by explicit_utc must report stored TTL (3600.0), not 300.0
        r2_default = hc.fetch_earth_mars(epoch, "default_server_utc", now_utc=t0, now_monotonic=520.0)
        self.assertEqual(r2_default.source_metadata.retrieval_state, "fresh_cache")
        self.assertEqual(r2_default.source_metadata.cache.ttl_seconds, 3600.0)
        self.assertEqual(calls["count"], 1)

        mode["behavior"] = "timeout"
        r3 = hc.fetch_earth_mars(epoch, "explicit_utc", now_utc=t0, now_monotonic=4000.0)
        self.assertEqual(r3.source_metadata.retrieval_state, "stale_fallback")
        self.assertTrue(r3.source_metadata.cache.is_stale_fallback)
        self.assertEqual(r3.source_metadata.cache.ttl_seconds, 3600.0)
        self.assertEqual(r3.source_metadata.temporal.retrieved_at, t0)

        with self.assertRaises(HorizonsUnavailable) as ctx:
            hc.fetch_earth_mars(epoch, "explicit_utc", now_utc=t0, now_monotonic=90_000.0)
        self.assertTrue(ctx.exception.is_timeout)

        other_epoch = datetime(2026, 12, 29, 13, 0, tzinfo=timezone.utc)
        mode["behavior"] = "redirect"
        with self.assertRaises(HorizonsUnavailable):
            hc.fetch_earth_mars(other_epoch, "explicit_utc", now_utc=t0, now_monotonic=200.0)

        mode["behavior"] = "oversize"
        with self.assertRaises(HorizonsUnavailable):
            hc.fetch_earth_mars(other_epoch, "explicit_utc", now_utc=t0, now_monotonic=201.0)

    def test_horizons_fastapi_endpoint_policy_errors_and_rate_limit(self) -> None:
        reset_api_rate_limits()
        mode = {"behavior": "ok"}

        def handler(request: httpx.Request) -> httpx.Response:
            if mode["behavior"] == "timeout":
                raise httpx.ReadTimeout("slow")
            if mode["behavior"] == "http200_error":
                return httpx.Response(200, json={"error": "Cannot interpret date.", "result": "bad"})
            return httpx.Response(200, json=_sample_horizons_payload())

        fake_hc = HorizonsClient(
            client=httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False),
            cache=BoundedByteTtlCache(max_entries=16, max_bytes=65_536),
        )
        app.dependency_overrides[get_horizons_client] = lambda: fake_hc
        try:
            client = TestClient(app)
            self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=1600-01-01T23:59:00Z").status_code, 422)
            self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=2599-12-31T22:01:00Z").status_code, 422)

            r_ok = client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T12:00:45Z")
            self.assertEqual(r_ok.status_code, 200)
            body = r_ok.json()
            self.assertEqual(body["epoch_utc"], "2026-12-29T12:00:00Z")
            self.assertEqual(body["geometry_frame"], "geocentric")
            self.assertEqual(body["observer_center"], "500@399")
            self.assertEqual(body["source_metadata"]["license"]["verification_status"], "not_stated")

            mode["behavior"] = "http200_error"
            self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T13:00:00Z").status_code, 503)

            mode["behavior"] = "timeout"
            self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T14:00:00Z").status_code, 504)

            reset_api_rate_limits()
            with patch.object(horizons_rate_limiter, "limit_per_minute", return_value=2):
                mode["behavior"] = "ok"
                self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T12:00:00Z").status_code, 200)
                self.assertEqual(client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T12:00:00Z").status_code, 200)
                r_429 = client.get("/api/v1/environment/earth-mars?timestamp_utc=2026-12-29T12:00:00Z")
                self.assertEqual(r_429.status_code, 429)
                self.assertIn("Retry-After", r_429.headers)
        finally:
            app.dependency_overrides.pop(get_horizons_client, None)


if __name__ == "__main__":
    unittest.main()
