"""Shared security controls: rate limiting, secret redaction, and safe startup checks.

Note: No Redis/distributed cache is currently provisioned in Render free tier.
Rate limiting uses a bounded, thread-safe in-memory sliding window per process.
"""

from __future__ import annotations

from collections import deque
import logging
import math
import os
import re
import threading
import time
from typing import Callable

from fastapi import HTTPException, Request

logger = logging.getLogger("marsight.security")

MAX_RATE_LIMIT_CLIENTS = 512
MAX_REQUEST_BODY_BYTES = 262_144  # 256 KiB cap for JSON API bodies
_OVERFLOW_CLIENT_KEY = "\0overflow"
_WINDOW_SECONDS = 60.0

_SECRET_PATTERNS = (
    re.compile(r"sk-ant-[A-Za-z0-9_\-]+", re.IGNORECASE),
    re.compile(r"(Bearer\s+)[A-Za-z0-9._\-+/=]+", re.IGNORECASE),
    re.compile(r"((?:x-api-key|authorization|api[_-]?key|token|secret)\s*[:=]\s*)['\"]?[^\s,'\";}]+", re.IGNORECASE),
)


def redact_secrets(text: str) -> str:
    """Scrub token-like substrings before writing logs or returning diagnostics."""
    cleaned = text
    cleaned = _SECRET_PATTERNS[0].sub("[REDACTED_ANTHROPIC_KEY]", cleaned)
    cleaned = _SECRET_PATTERNS[1].sub(r"\1[REDACTED_TOKEN]", cleaned)
    cleaned = _SECRET_PATTERNS[2].sub(r"\1[REDACTED]", cleaned)
    return cleaned


def _env_int(name: str, default: int, minimum: int = 1, maximum: int = 10_000) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        logger.warning("Invalid integer for %s; falling back to %s", name, default)
        return default
    return max(minimum, min(maximum, value))


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def validate_runtime_env() -> list[str]:
    """Validate non-secret operational settings safely at startup.

    Never logs secret values or raises for absent optional AI credentials.
    """
    warnings: list[str] = []
    stac_url = (os.getenv("MARSIGHT_STAC_URL") or "https://stac.astrogeology.usgs.gov/api").strip()
    if not stac_url.startswith(("https://", "http://")):
        msg = "MARSIGHT_STAC_URL must start with https:// or http://"
        warnings.append(msg)
        logger.warning(msg)
    if _env_bool("MARSIGHT_CLAUDE_ENABLED", False) and not os.getenv("ANTHROPIC_API_KEY", "").strip():
        msg = "MARSIGHT_CLAUDE_ENABLED is true but ANTHROPIC_API_KEY is unset; AI endpoints remain unavailable."
        warnings.append(msg)
        logger.warning(msg)
    return warnings


def trust_proxy_headers_enabled() -> bool:
    """Return True only when proxy headers are explicitly trusted.

    Keep disabled until the deployment reverse-proxy X-Forwarded-For chain is verified.
    """
    return _env_bool("MARSIGHT_TRUST_PROXY_HEADERS", False)


def resolve_client_ip(request: Request) -> str:
    """Resolve client IP without blindly trusting spoofable X-Forwarded-For.

    Only honors X-Forwarded-For when MARSIGHT_TRUST_PROXY_HEADERS=true is set
    after verifying the deployment's reverse-proxy chain. While disabled behind
    a managed proxy (such as Render), all callers may share one proxy-IP bucket.
    """
    if trust_proxy_headers_enabled():
        xff = request.headers.get("x-forwarded-for", "")
        hops = [part.strip() for part in xff.split(",") if part.strip()]
        if hops:
            # Rightmost hop added by the trusted edge proxy resists client spoofing.
            return hops[-1]
    return request.client.host if request.client and request.client.host else "unknown"


def resolve_client_ip_from_scope(scope: dict, headers: dict[bytes, bytes] | None = None) -> str:
    """ASGI-scope counterpart to resolve_client_ip for pure ASGI middleware."""
    if trust_proxy_headers_enabled():
        raw_xff = ""
        if headers is not None:
            raw_xff = headers.get(b"x-forwarded-for", b"").decode("latin-1")
        else:
            for key, value in scope.get("headers", ()):
                if key.lower() == b"x-forwarded-for":
                    raw_xff = value.decode("latin-1")
                    break
        hops = [part.strip() for part in raw_xff.split(",") if part.strip()]
        if hops:
            return hops[-1]
    client = scope.get("client")
    if client and len(client) >= 1 and client[0]:
        return str(client[0])
    return "unknown"


class SlidingWindowRateLimiter:
    """Bounded, thread-safe per-client sliding-window limiter."""

    def __init__(self, scope: str, default_per_minute: int, env_var: str | None = None) -> None:
        self.scope = scope
        self.default_per_minute = default_per_minute
        self.env_var = env_var
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def limit_per_minute(self) -> int:
        if self.env_var:
            return _env_int(self.env_var, self.default_per_minute, minimum=1, maximum=600)
        return self.default_per_minute

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check(self, client_key: str, now: float | None = None) -> None:
        current = time.monotonic() if now is None else now
        limit = self.limit_per_minute()
        with self._lock:
            for key in list(self._buckets):
                entries = self._buckets[key]
                while entries and current - entries[0] >= _WINDOW_SECONDS:
                    entries.popleft()
                if not entries:
                    del self._buckets[key]

            bucket = client_key
            if bucket not in self._buckets and len(self._buckets) >= MAX_RATE_LIMIT_CLIENTS - 1:
                bucket = _OVERFLOW_CLIENT_KEY
            entries = self._buckets.setdefault(bucket, deque())
            while entries and current - entries[0] >= _WINDOW_SECONDS:
                entries.popleft()

            if len(entries) >= limit:
                retry_after = max(1, int(math.ceil(_WINDOW_SECONDS - (current - entries[0]))))
                raise HTTPException(
                    status_code=429,
                    detail=f"Rate limit reached for {self.scope}. Retry in {retry_after} seconds.",
                    headers={"Retry-After": str(retry_after)},
                )
            entries.append(current)


cog_rate_limiter = SlidingWindowRateLimiter("terrain COG processing", 30, "MARSIGHT_RATE_LIMIT_COG_PER_MIN")
local_raster_rate_limiter = SlidingWindowRateLimiter("local raster processing", 60, "MARSIGHT_RATE_LIMIT_LOCAL_RASTER_PER_MIN")
routes_rate_limiter = SlidingWindowRateLimiter("route evaluation", 20, "MARSIGHT_RATE_LIMIT_ROUTES_PER_MIN")
stac_rate_limiter = SlidingWindowRateLimiter("STAC discovery", 40, "MARSIGHT_RATE_LIMIT_STAC_PER_MIN")
geology_identify_rate_limiter = SlidingWindowRateLimiter("SIM 3292 geology identify", 40, "MARSIGHT_RATE_LIMIT_GEOLOGY_IDENTIFY_PER_MIN")
ephemeris_rate_limiter = SlidingWindowRateLimiter("Mars24 ephemeris", 120, "MARSIGHT_RATE_LIMIT_EPHEMERIS_PER_MIN")
horizons_rate_limiter = SlidingWindowRateLimiter("JPL Horizons Earth-Mars geometry", 30, "MARSIGHT_RATE_LIMIT_HORIZONS_PER_MIN")
missions_rate_limiter = SlidingWindowRateLimiter("active Mars missions", 40, "MARSIGHT_RATE_LIMIT_MISSIONS_PER_MIN")
archives_rate_limiter = SlidingWindowRateLimiter("Mars mission archives", 40, "MARSIGHT_RATE_LIMIT_ARCHIVES_PER_MIN")
environment_intel_rate_limiter = SlidingWindowRateLimiter("Mars environment intelligence", 40, "MARSIGHT_RATE_LIMIT_ENV_INTEL_PER_MIN")


def reset_api_rate_limits() -> None:
    cog_rate_limiter.reset()
    local_raster_rate_limiter.reset()
    routes_rate_limiter.reset()
    stac_rate_limiter.reset()
    geology_identify_rate_limiter.reset()
    ephemeris_rate_limiter.reset()
    horizons_rate_limiter.reset()
    missions_rate_limiter.reset()
    archives_rate_limiter.reset()
    environment_intel_rate_limiter.reset()


def make_rate_limit_dependency(limiter: SlidingWindowRateLimiter) -> Callable[[Request], None]:
    def _dep(request: Request) -> None:
        limiter.check(resolve_client_ip(request))

    return _dep


require_cog_rate_limit = make_rate_limit_dependency(cog_rate_limiter)
require_routes_rate_limit = make_rate_limit_dependency(routes_rate_limiter)
require_stac_rate_limit = make_rate_limit_dependency(stac_rate_limiter)
