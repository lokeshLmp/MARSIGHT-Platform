"""Security hardening tests: rate limiting, CORS on early errors, body caps, docs CSP, redaction."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.main import SecurityAndLoggingMiddleware, app
from backend.app.security import (
    MAX_REQUEST_BODY_BYTES,
    SlidingWindowRateLimiter,
    redact_secrets,
    reset_api_rate_limits,
    resolve_client_ip,
    validate_runtime_env,
)
from backend.science_api import terrain_routes


def _fake_anthropic_token(suffix: str) -> str:
    """Build synthetic Anthropic-shaped tokens dynamically so CI secret scans stay strict."""
    return "sk-" + "ant-" + suffix


class _DummyClient:
    def __init__(self, host: str):
        self.host = host


class _DummyRequest:
    def __init__(self, host: str = "198.51.100.10", headers: dict[str, str] | None = None):
        self.client = _DummyClient(host)
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}


def _assert_security_headers(test_case: unittest.TestCase, headers: dict[str, str], expected_csp_fragment: str) -> None:
    lowered = {k.lower(): v for k, v in headers.items()}
    test_case.assertEqual(lowered.get("x-content-type-options"), "nosniff")
    test_case.assertEqual(lowered.get("referrer-policy"), "strict-origin-when-cross-origin")
    test_case.assertEqual(lowered.get("x-frame-options"), "DENY")
    test_case.assertIn("geolocation=()", lowered.get("permissions-policy", ""))
    test_case.assertIn(expected_csp_fragment, lowered.get("content-security-policy", ""))


class SecurityHardeningTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_api_rate_limits()
        with terrain_routes._geology_cache_lock:
            terrain_routes._geology_cache.clear()
            terrain_routes._geology_miss_timestamps.clear()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        reset_api_rate_limits()
        with terrain_routes._geology_cache_lock:
            terrain_routes._geology_cache.clear()
            terrain_routes._geology_miss_timestamps.clear()

    def test_security_headers_and_hsts_trust_policy(self) -> None:
        with patch.dict(os.environ, {"MARSIGHT_TRUST_PROXY_HEADERS": "false"}):
            http_resp = self.client.get("/health")
            self.assertEqual(http_resp.status_code, 200)
            _assert_security_headers(self, dict(http_resp.headers), "default-src 'none'")
            self.assertNotIn("strict-transport-security", {k.lower() for k in http_resp.headers})

            # Untrusted client cannot force HSTS via X-Forwarded-Proto when proxy trust is off.
            spoofed_proto = self.client.get("/health", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(spoofed_proto.status_code, 200)
            self.assertNotIn("strict-transport-security", {k.lower() for k in spoofed_proto.headers})

            # Direct TLS scheme always emits HSTS regardless of proxy trust flag.
            tls_client = TestClient(app, base_url="https://testserver")
            tls_resp = tls_client.get("/health")
            self.assertEqual(tls_resp.status_code, 200)
            self.assertIn("max-age=31536000", tls_resp.headers.get("strict-transport-security", ""))

        with patch.dict(os.environ, {"MARSIGHT_TRUST_PROXY_HEADERS": "true"}):
            proxied_https = self.client.get("/health", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(proxied_https.status_code, 200)
            self.assertIn("max-age=31536000", proxied_https.headers.get("strict-transport-security", ""))

    def test_docs_and_redoc_use_scoped_csp_while_api_stays_strict(self) -> None:
        for path in ("/docs", "/redoc"):
            resp = self.client.get(path)
            self.assertEqual(resp.status_code, 200)
            csp = resp.headers.get("content-security-policy", "")
            self.assertIn("https://cdn.jsdelivr.net", csp)
            self.assertIn("frame-ancestors 'none'", csp)
            self.assertNotIn("default-src 'none'", csp)
            self.assertIn("connect-src 'self'", csp)
            if path == "/redoc":
                self.assertIn("https://fonts.googleapis.com", csp)
                self.assertIn("https://fonts.gstatic.com", csp)
                self.assertIn("blob:", csp)

        oauth_resp = self.client.get("/docs/oauth2-redirect")
        self.assertEqual(oauth_resp.status_code, 200)
        self.assertIn("https://cdn.jsdelivr.net", oauth_resp.headers.get("content-security-policy", ""))

        api_resp = self.client.get("/health")
        self.assertIn("default-src 'none'", api_resp.headers.get("content-security-policy", ""))

    def test_health_exposes_no_secrets(self) -> None:
        fake_key = _fake_anthropic_token("test-secret-do-not-expose")
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": fake_key, "MARSIGHT_CLAUDE_ENABLED": "false"}):
            resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn(fake_key, resp.text)
        body = resp.json()
        self.assertFalse(body["ai"]["enabled"])
        self.assertFalse(body["ai"]["flag_enabled"])

    def test_secret_redaction(self) -> None:
        fake_key = _fake_anthropic_token("api03-abcdef123456")
        sample = f"err {fake_key} Bearer eyJhbGciOiJIUzI1NiJ9 api_key=supersecret"
        cleaned = redact_secrets(sample)
        self.assertNotIn("abcdef123456", cleaned)
        self.assertNotIn("eyJhbGciOiJIUzI1NiJ9", cleaned)
        self.assertNotIn("supersecret", cleaned)
        self.assertIn("[REDACTED_ANTHROPIC_KEY]", cleaned)

    def test_validate_runtime_env_warns_without_leaking_key(self) -> None:
        with patch.dict(os.environ, {"MARSIGHT_STAC_URL": "ftp://bad-url", "MARSIGHT_CLAUDE_ENABLED": "true", "ANTHROPIC_API_KEY": ""}):
            warnings = validate_runtime_env()
        self.assertGreaterEqual(len(warnings), 2)

    def test_proxy_header_not_trusted_by_default(self) -> None:
        req = _DummyRequest(host="203.0.113.5", headers={"X-Forwarded-For": "1.2.3.4, 198.51.100.99"})
        with patch.dict(os.environ, {"MARSIGHT_TRUST_PROXY_HEADERS": "false"}):
            self.assertEqual(resolve_client_ip(req), "203.0.113.5")
        with patch.dict(os.environ, {"MARSIGHT_TRUST_PROXY_HEADERS": "true"}):
            # Rightmost hop resists client-prepended spoofed IPs.
            self.assertEqual(resolve_client_ip(req), "198.51.100.99")

    def test_assistant_and_intelligence_share_resolve_client_ip(self) -> None:
        from pathlib import Path

        root = Path(__file__).resolve().parents[1] / "app"
        for name in ("assistant.py", "intelligence.py"):
            src = (root / name).read_text(encoding="utf-8")
            self.assertIn("resolve_client_ip(request)", src)
            self.assertNotIn("request.client.host", src)

    def test_routes_endpoint_rate_limit_preserves_cors_and_headers_on_429(self) -> None:
        allowed_origin = "http://localhost:5173"
        disallowed_origin = "https://evil.example.com"
        with patch.dict(os.environ, {"MARSIGHT_RATE_LIMIT_ROUTES_PER_MIN": "2"}):
            reset_api_rate_limits()
            bad_payload = {"waypoints": []}
            r1 = self.client.post("/api/v1/routes/evaluate", json=bad_payload, headers={"Origin": allowed_origin})
            r2 = self.client.post("/api/v1/routes/evaluate", json=bad_payload, headers={"Origin": allowed_origin})
            r3 = self.client.post("/api/v1/routes/evaluate", json=bad_payload, headers={"Origin": allowed_origin})
            r4 = self.client.post("/api/v1/routes/evaluate", json=bad_payload, headers={"Origin": disallowed_origin})

        self.assertEqual(r1.status_code, 422)
        self.assertEqual(r2.status_code, 422)
        self.assertEqual(r3.status_code, 429)
        self.assertEqual(r3.headers.get("access-control-allow-origin"), allowed_origin)
        exposed = r3.headers.get("access-control-expose-headers", "").lower()
        self.assertIn("retry-after", exposed)
        self.assertGreaterEqual(int(r3.headers["retry-after"]), 1)
        _assert_security_headers(self, dict(r3.headers), "default-src 'none'")

        self.assertEqual(r4.status_code, 429)
        self.assertIsNone(r4.headers.get("access-control-allow-origin"))
        _assert_security_headers(self, dict(r4.headers), "default-src 'none'")

    def test_health_and_options_exempt_from_rate_limit(self) -> None:
        with patch.dict(os.environ, {"MARSIGHT_RATE_LIMIT_ROUTES_PER_MIN": "1"}):
            reset_api_rate_limits()
            for _ in range(5):
                self.assertEqual(self.client.get("/health").status_code, 200)
                self.assertIn(
                    self.client.options(
                        "/api/v1/routes/evaluate",
                        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST"},
                    ).status_code,
                    (200, 204),
                )

    def test_body_size_limits_and_cors_on_413_and_400(self) -> None:
        allowed_origin = "http://localhost:5173"
        disallowed_origin = "https://evil.example.com"

        # Below limit passes middleware (fails Pydantic validation, not 413).
        ok_resp = self.client.post(
            "/api/v1/routes/evaluate",
            content=json.dumps({"waypoints": []}),
            headers={"Content-Type": "application/json", "Origin": allowed_origin},
        )
        self.assertEqual(ok_resp.status_code, 422)

        # Exactly at 256 KiB passes middleware (invalid JSON -> 422, not 413).
        exact_payload = " " * MAX_REQUEST_BODY_BYTES
        exact_resp = self.client.post(
            "/api/v1/routes/evaluate",
            content=exact_payload,
            headers={"Content-Type": "application/json", "Origin": allowed_origin},
        )
        self.assertNotEqual(exact_resp.status_code, 413)

        # Declared oversized Content-Length -> 413 with CORS & security headers.
        oversized = "x" * (MAX_REQUEST_BODY_BYTES + 1024)
        resp_413 = self.client.post(
            "/api/v1/routes/evaluate",
            content=oversized,
            headers={"Content-Type": "application/json", "Origin": allowed_origin},
        )
        self.assertEqual(resp_413.status_code, 413)
        self.assertEqual(resp_413.headers.get("access-control-allow-origin"), allowed_origin)
        _assert_security_headers(self, dict(resp_413.headers), "default-src 'none'")

        # Disallowed origin on 413 gets no Access-Control-Allow-Origin.
        resp_413_bad = self.client.post(
            "/api/v1/routes/evaluate",
            content=oversized,
            headers={"Content-Type": "application/json", "Origin": disallowed_origin},
        )
        self.assertEqual(resp_413_bad.status_code, 413)
        self.assertIsNone(resp_413_bad.headers.get("access-control-allow-origin"))

        # Chunked/streamed oversized body (no Content-Length) -> 413 with CORS & security headers.
        def _chunked_oversized():
            for _ in range(30):
                yield b"x" * 10_000

        chunked_resp = self.client.post(
            "/api/v1/routes/evaluate",
            content=_chunked_oversized(),
            headers={"Content-Type": "application/json", "Origin": allowed_origin},
        )
        self.assertEqual(chunked_resp.status_code, 413)
        self.assertEqual(chunked_resp.headers.get("access-control-allow-origin"), allowed_origin)
        _assert_security_headers(self, dict(chunked_resp.headers), "default-src 'none'")

        # Negative and malformed Content-Length -> 400 with CORS & security headers.
        for bad_cl in ("-5", "abc", "+10"):
            bad_cl_resp = self.client.post(
                "/api/v1/routes/evaluate",
                content=b"{}",
                headers={"Content-Type": "application/json", "Content-Length": bad_cl, "Origin": allowed_origin},
            )
            self.assertEqual(bad_cl_resp.status_code, 400, f"Expected 400 for Content-Length={bad_cl!r}")
            self.assertEqual(bad_cl_resp.headers.get("access-control-allow-origin"), allowed_origin)
            _assert_security_headers(self, dict(bad_cl_resp.headers), "default-src 'none'")

    def test_missing_content_length_stops_reading_once_limit_exceeded(self) -> None:
        downstream_called = False
        receive_calls = 0
        sent: list[dict] = []

        async def _downstream(scope, receive, send):
            nonlocal downstream_called
            downstream_called = True

        async def _receive():
            nonlocal receive_calls
            receive_calls += 1
            return {"type": "http.request", "body": b"a" * 100_000, "more_body": True}

        async def _send(message):
            sent.append(message)

        mw = SecurityAndLoggingMiddleware(_downstream)
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/routes/evaluate",
            "headers": [(b"content-type", b"application/json")],
            "client": ("198.51.100.7", 12345),
        }
        asyncio.run(mw(scope, _receive, _send))

        self.assertFalse(downstream_called)
        # 3 chunks of 100_000 bytes = 300_000 > 262_144 -> must stop at call 3.
        self.assertEqual(receive_calls, 3)
        self.assertEqual(sent[0]["status"], 413)

    def test_cog_get_requests_unaffected_by_body_cap_middleware(self) -> None:
        # Invalid item ID fails cleanly with 422 (never 400/413 from body middleware).
        resp = self.client.get("/api/v1/dtm/bad!id/cog-preview.png")
        self.assertEqual(resp.status_code, 422)
        _assert_security_headers(self, dict(resp.headers), "default-src 'none'")

    def test_unhandled_exception_redacts_secrets_in_logs_and_returns_safe_500(self) -> None:
        fake_key = _fake_anthropic_token("runtime-boom-1234567890")
        sent: list[dict] = []

        async def _boom(scope, receive, send):
            raise RuntimeError(f"upstream failed with {fake_key}")

        async def _receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def _send(message):
            sent.append(message)

        mw = SecurityAndLoggingMiddleware(_boom)
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": "/health",
            "headers": [],
            "client": ("198.51.100.9", 12345),
        }
        with self.assertLogs("marsight.api", level=logging.ERROR) as cm:
            asyncio.run(mw(scope, _receive, _send))

        joined_logs = "\n".join(cm.output)
        self.assertNotIn(fake_key, joined_logs)
        self.assertIn("[REDACTED_ANTHROPIC_KEY]", joined_logs)
        self.assertEqual(sent[0]["status"], 500)
        body = json.loads(sent[1]["body"].decode("utf-8"))
        self.assertEqual(body, {"detail": "Internal server error."})
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in sent[0]["headers"]}
        _assert_security_headers(self, headers, "default-src 'none'")

    def test_geology_tile_cache_hits_not_throttled_by_miss_limit(self) -> None:
        class _FakeResp:
            status_code = 200
            headers = {"content-type": "image/png"}
            content = b"\x89PNG\r\n\x1a\nfake"

        class _FakeClient:
            def get(self, url):
                return _FakeResp()

        with (
            patch.dict(os.environ, {"MARSIGHT_RATE_LIMIT_TILE_MISS_PER_MIN": "1"}),
            patch.object(terrain_routes, "_get_geology_client", return_value=_FakeClient()),
        ):
            r1 = self.client.get("/api/v1/tiles/mars-geology/1/0/0.png")
            self.assertEqual(r1.status_code, 200)
            self.assertEqual(r1.headers.get("x-marsight-tile-cache"), "miss")
            # Repeated cached hits remain unthrottled even though miss limit is 1.
            for _ in range(3):
                rh = self.client.get("/api/v1/tiles/mars-geology/1/0/0.png")
                self.assertEqual(rh.status_code, 200)
                self.assertEqual(rh.headers.get("x-marsight-tile-cache"), "hit")
            # A second uncached tile hits the upstream miss limiter (429).
            r_miss2 = self.client.get("/api/v1/tiles/mars-geology/1/0/1.png")
            self.assertEqual(r_miss2.status_code, 429)
            self.assertGreaterEqual(int(r_miss2.headers["retry-after"]), 1)

    def test_cors_rejects_untrusted_origin_and_allows_dev_origin(self) -> None:
        ok = self.client.get("/health", headers={"Origin": "http://localhost:5173"})
        self.assertEqual(ok.headers.get("access-control-allow-origin"), "http://localhost:5173")
        bad = self.client.get("/health", headers={"Origin": "https://evil.example.com"})
        self.assertIsNone(bad.headers.get("access-control-allow-origin"))

    def test_sliding_window_limiter_bounds_memory(self) -> None:
        limiter = SlidingWindowRateLimiter("test", 5)
        for i in range(600):
            try:
                limiter.check(f"client-{i}", now=0.0)
            except Exception:
                pass
        self.assertLessEqual(len(limiter._buckets), 512)

    def test_geology_identify_validation_cache_ratelimit_and_failures(self) -> None:
        import httpx

        terrain_routes.reset_geology_identify_cache()

        class _OkResp:
            status_code = 200

            def json(self):
                return {
                    "results": [
                        {
                            "layerId": 0,
                            "layerName": "SIM3292_Global_Geology",
                            "value": "HNt",
                            "attributes": {
                                "Unit": "HNt",
                                "UnitDesc": "Hesperian and Noachian transition unit",
                                "SphArea_km": "67495.296875",
                            },
                        }
                    ]
                }

        class _EmptyResp:
            status_code = 200

            def json(self):
                return {"results": []}

        class _FakeClient:
            def __init__(self, resp=None, exc=None):
                self.resp = resp
                self.exc = exc
                self.calls = 0

            def get(self, url, params=None):
                self.calls += 1
                if self.exc is not None:
                    raise self.exc
                return self.resp

        fake_ok = _FakeClient(resp=_OkResp())
        with patch.object(terrain_routes, "_get_geology_client", return_value=fake_ok):
            r1 = self.client.get("/api/v1/geology/identify?lon_deg=77.4509&lat_deg=18.4446")
            r2 = self.client.get("/api/v1/geology/identify?lon_deg=77.4509&lat_deg=18.4446")
        self.assertEqual(r1.status_code, 200)
        body = r1.json()
        self.assertTrue(body["found"])
        self.assertEqual(body["unit_code"], "HNt")
        self.assertEqual(body["evidence_basis"], "interpreted_geological_mapping")
        self.assertFalse(body["cache_hit"])
        self.assertTrue(r2.json()["cache_hit"])
        self.assertEqual(fake_ok.calls, 1)
        self.assertIn("NOT a local terrain hazard", " ".join(body["limitations"]))

        terrain_routes.reset_geology_identify_cache()
        with patch.object(terrain_routes, "_get_geology_client", return_value=_FakeClient(resp=_EmptyResp())):
            re_empty = self.client.get("/api/v1/geology/identify?lon_deg=10.0&lat_deg=10.0")
        self.assertEqual(re_empty.status_code, 200)
        self.assertFalse(re_empty.json()["found"])
        self.assertEqual(re_empty.json()["evidence_basis"], "unavailable")

        terrain_routes.reset_geology_identify_cache()
        with patch.object(terrain_routes, "_get_geology_client", return_value=_FakeClient(exc=httpx.ReadTimeout("timeout"))):
            r_timeout = self.client.get("/api/v1/geology/identify?lon_deg=12.0&lat_deg=12.0")
        self.assertEqual(r_timeout.status_code, 504)

        with patch.object(terrain_routes, "_get_geology_client", return_value=_FakeClient(exc=httpx.ConnectError("down"))):
            r_err = self.client.get("/api/v1/geology/identify?lon_deg=13.0&lat_deg=13.0")
        self.assertEqual(r_err.status_code, 502)

        # Out-of-bounds latitude rejected with 422
        self.assertEqual(self.client.get("/api/v1/geology/identify?lon_deg=0&lat_deg=95").status_code, 422)

        # Rate limit returns 429 with CORS and Retry-After
        with patch.dict(os.environ, {"MARSIGHT_RATE_LIMIT_GEOLOGY_IDENTIFY_PER_MIN": "1"}):
            reset_api_rate_limits()
            with patch.object(terrain_routes, "_get_geology_client", return_value=_FakeClient(resp=_OkResp())):
                self.assertEqual(
                    self.client.get("/api/v1/geology/identify?lon_deg=20&lat_deg=20", headers={"Origin": "http://localhost:5173"}).status_code,
                    200,
                )
                r_rl = self.client.get("/api/v1/geology/identify?lon_deg=20&lat_deg=20", headers={"Origin": "http://localhost:5173"})
        self.assertEqual(r_rl.status_code, 429)
        self.assertEqual(r_rl.headers.get("access-control-allow-origin"), "http://localhost:5173")
        self.assertIn("retry-after", r_rl.headers.get("access-control-expose-headers", "").lower())

    def test_ephemeris_api_route_and_validation(self) -> None:
        resp = self.client.get("/api/v1/environment/ephemeris?timestamp=2000-01-06T00:00:00Z&lon_deg=0&lat_deg=0")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertAlmostEqual(body["ls_deg"], 277.18758, places=3)
        self.assertEqual(body["mst_hms"], "23:59:39")
        self.assertEqual(body["evidence_basis"], "derived_deterministic_calculation")
        self.assertEqual(body["earth_mars_distance_status"], "unavailable_not_computed")
        _assert_security_headers(self, dict(resp.headers), "default-src 'none'")

        # Missing timezone rejected
        bad = self.client.get("/api/v1/environment/ephemeris?timestamp=2000-01-06T00:00:00")
        self.assertEqual(bad.status_code, 422)

    def test_sol_curve_endpoint_shares_ephemeris_rate_limiter_and_validates(self) -> None:
        origin = "http://localhost:5173"
        # Missing required lat_deg rejected
        missing_lat = self.client.get("/api/v1/environment/ephemeris/sol-curve?lon_deg=77.4")
        self.assertEqual(missing_lat.status_code, 422)
        # Out-of-range samples rejected
        bad_samples = self.client.get("/api/v1/environment/ephemeris/sol-curve?lon_deg=77.4&lat_deg=18.4&samples=98")
        self.assertEqual(bad_samples.status_code, 422)

        with patch.dict(os.environ, {"MARSIGHT_RATE_LIMIT_EPHEMERIS_PER_MIN": "2"}):
            reset_api_rate_limits()
            r1 = self.client.get(
                "/api/v1/environment/ephemeris?timestamp=2000-01-06T00:00:00Z&lon_deg=0&lat_deg=0",
                headers={"Origin": origin},
            )
            r2 = self.client.get(
                "/api/v1/environment/ephemeris/sol-curve?timestamp=2000-01-06T00:00:00Z&lon_deg=77.45&lat_deg=18.44&samples=13",
                headers={"Origin": origin},
            )
            r3 = self.client.get(
                "/api/v1/environment/ephemeris/sol-curve?timestamp=2000-01-06T00:00:00Z&lon_deg=77.45&lat_deg=18.44&samples=13",
                headers={"Origin": origin},
            )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r3.status_code, 429)
        self.assertEqual(r3.headers.get("access-control-allow-origin"), origin)
        self.assertIn("retry-after", r3.headers.get("access-control-expose-headers", "").lower())
        _assert_security_headers(self, dict(r2.headers), "default-src 'none'")
        _assert_security_headers(self, dict(r3.headers), "default-src 'none'")


if __name__ == "__main__":
    unittest.main()
