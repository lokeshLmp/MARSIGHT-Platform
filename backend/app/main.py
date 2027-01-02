"""Platform FastAPI application combining STAC, terrain, and optional AI APIs."""

from contextlib import asynccontextmanager

import importlib.util
import json
import logging
import math
import sys
import time
from typing import Any

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

logger = logging.getLogger("marsight.api")

from .config import get_settings
from .security import (
    MAX_REQUEST_BODY_BYTES,
    cog_rate_limiter,
    ephemeris_rate_limiter,
    geology_identify_rate_limiter,
    horizons_rate_limiter,
    local_raster_rate_limiter,
    missions_rate_limiter,
    archives_rate_limiter,
    environment_intel_rate_limiter,
    redact_secrets,
    resolve_client_ip_from_scope,
    routes_rate_limiter,
    stac_rate_limiter,
    trust_proxy_headers_enabled,
    validate_runtime_env,
)

try:  # repository-root invocation: uvicorn backend.app.main:app
    from backend.science_api.config import SUPPORTED_COLLECTIONS
    from backend.science_api.dataset_registry import HIRISE_PRODUCT_ID, raster_status
    from backend.science_api.horizons_client import close_horizons_client, router as horizons_router
    from backend.science_api.mars_ephemeris import router as ephemeris_router
    from backend.science_api.missions_service import close_missions_client, router as missions_router
    from backend.science_api.archives_service import close_archives_client, router as archives_router
    from backend.science_api.environment_service import close_environment_client, router as environment_intel_router
    from backend.science_api.routers import close_stac_client, router as research_router
    from backend.science_api.terrain_routes import (
        close_geology_client,
        geology_router,
        router as terrain_router,
        tiles_router,
    )
    from backend.science_api.route_evaluation import router as routes_router
    from backend.app.assistant import router as assistant_router
    from backend.app.intelligence import router as intelligence_router
except ModuleNotFoundError as exc:  # legacy invocation from backend/: uvicorn app.main:app
    if exc.name not in {"backend", "backend.science_api"}:
        raise
    from science_api.config import SUPPORTED_COLLECTIONS
    from science_api.dataset_registry import HIRISE_PRODUCT_ID, raster_status
    from science_api.horizons_client import close_horizons_client, router as horizons_router
    from science_api.mars_ephemeris import router as ephemeris_router
    from science_api.missions_service import close_missions_client, router as missions_router
    from science_api.archives_service import close_archives_client, router as archives_router
    from science_api.environment_service import close_environment_client, router as environment_intel_router
    from science_api.routers import close_stac_client, router as research_router
    from science_api.terrain_routes import (
        close_geology_client,
        geology_router,
        router as terrain_router,
        tiles_router,
    )
    from science_api.route_evaluation import router as routes_router
    from app.assistant import router as assistant_router
    from app.intelligence import router as intelligence_router


settings = get_settings()


@asynccontextmanager
async def lifespan(_):
    validate_runtime_env()
    yield
    close_stac_client()
    close_geology_client()
    close_horizons_client()
    close_missions_client()
    close_archives_client()
    close_environment_client()

_API_CSP = "default-src 'none'; frame-ancestors 'none'; img-src 'self' data:"
_DOCS_PATHS = frozenset({"/docs", "/redoc", "/docs/oauth2-redirect"})
_DOCS_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; "
    "font-src 'self' data: https://fonts.gstatic.com; "
    "img-src 'self' data: https://fastapi.tiangolo.com; "
    "worker-src 'self' blob:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'"
)
_BODY_METHODS = frozenset({"POST", "PUT", "PATCH"})
_LOCAL_RASTER_SUFFIXES = ("/window", "/profile", "/statistics", "/provenance")


def _is_https_scope(scope: dict, headers: dict[bytes, bytes]) -> bool:
    if scope.get("scheme") == "https":
        return True
    if trust_proxy_headers_enabled():
        proto = headers.get(b"x-forwarded-proto", b"").decode("latin-1").split(",")[0].strip().lower()
        return proto == "https"
    return False


def _rate_limiter_for_path(method: str, path: str):
    if method == "OPTIONS" or path == "/health":
        return None
    if path.startswith("/api/v1/routes/"):
        return routes_rate_limiter
    if path == "/api/v1/geology/identify":
        return geology_identify_rate_limiter
    if path == "/api/v1/environment/earth-mars":
        return horizons_rate_limiter
    if path == "/api/v1/environment/intelligence" or path.startswith("/api/v1/environment/intelligence/"):
        return environment_intel_rate_limiter
    if path == "/api/v1/missions" or path.startswith("/api/v1/missions/"):
        return missions_rate_limiter
    if path == "/api/v1/archives" or path.startswith("/api/v1/archives/"):
        return archives_rate_limiter
    if path == "/api/v1/environment/ephemeris" or path.startswith("/api/v1/environment/ephemeris/"):
        return ephemeris_rate_limiter
    if path.startswith("/api/v1/dtm/"):
        if "/cog-" in path:
            return cog_rate_limiter
        if path.endswith(_LOCAL_RASTER_SUFFIXES):
            return local_raster_rate_limiter
    if path == "/datasets" or (path.startswith("/dtm/") and path.endswith("/metadata")):
        return stac_rate_limiter
    return None


def _security_header_pairs(scope: dict, req_headers: dict[bytes, bytes], path: str) -> list[tuple[bytes, bytes]]:
    csp = _DOCS_CSP if path in _DOCS_PATHS else _API_CSP
    pairs: list[tuple[bytes, bytes]] = [
        (b"x-content-type-options", b"nosniff"),
        (b"referrer-policy", b"strict-origin-when-cross-origin"),
        (b"x-frame-options", b"DENY"),
        (b"permissions-policy", b"geolocation=(), microphone=(), camera=()"),
        (b"content-security-policy", csp.encode("latin-1")),
    ]
    if _is_https_scope(scope, req_headers):
        pairs.append((b"strict-transport-security", b"max-age=31536000; includeSubDomains"))
    return pairs


def _merge_security_headers(
    existing: list[tuple[bytes, bytes]],
    defaults: list[tuple[bytes, bytes]],
) -> list[tuple[bytes, bytes]]:
    present = {k.lower() for k, _ in existing}
    merged = list(existing)
    for key, value in defaults:
        if key not in present:
            merged.append((key, value))
    return merged


async def _send_json_error(
    scope: dict,
    send,
    req_headers: dict[bytes, bytes],
    path: str,
    status_code: int,
    detail: str,
    extra_headers: dict[str, str] | None = None,
) -> None:
    body = json.dumps({"detail": detail}).encode("utf-8")
    raw_headers: list[tuple[bytes, bytes]] = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(body)).encode("ascii")),
    ]
    for key, value in (extra_headers or {}).items():
        raw_headers.append((key.lower().encode("latin-1"), value.encode("latin-1")))
    raw_headers = _merge_security_headers(raw_headers, _security_header_pairs(scope, req_headers, path))
    await send({"type": "http.response.start", "status": status_code, "headers": raw_headers})
    await send({"type": "http.response.body", "body": body, "more_body": False})


class SecurityAndLoggingMiddleware:
    """Pure ASGI middleware applying rate limits, streamed body caps, headers, and safe error logging.

    Registered before CORSMiddleware so CORSMiddleware wraps outside this layer and
    preserves Access-Control-* headers (including exposed Retry-After) on 400/413/429/500.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = time.perf_counter()
        method = str(scope.get("method", "GET")).upper()
        path = str(scope.get("path", "/"))
        raw_header_list = list(scope.get("headers") or ())
        req_headers: dict[bytes, bytes] = {}
        content_lengths: list[str] = []
        for raw_key, raw_value in raw_header_list:
            key_lower = raw_key.lower()
            if key_lower == b"content-length":
                content_lengths.append(raw_value.decode("latin-1").strip())
            if key_lower not in req_headers:
                req_headers[key_lower] = raw_value

        limiter = _rate_limiter_for_path(method, path)
        if limiter is not None:
            try:
                limiter.check(resolve_client_ip_from_scope(scope, req_headers))
            except Exception as exc:
                status_code = int(getattr(exc, "status_code", 429))
                detail = str(getattr(exc, "detail", "Rate limit exceeded."))
                extra = {str(k): str(v) for k, v in (getattr(exc, "headers", None) or {}).items()}
                await _send_json_error(scope, send, req_headers, path, status_code, detail, extra_headers=extra)
                return

        downstream_receive = receive
        if method in _BODY_METHODS:
            if content_lengths:
                if len(set(content_lengths)) > 1:
                    await _send_json_error(scope, send, req_headers, path, 400, "Invalid Content-Length header.")
                    return
                raw_cl = content_lengths[0]
                if not raw_cl or not raw_cl.isascii() or not raw_cl.isdigit():
                    await _send_json_error(scope, send, req_headers, path, 400, "Invalid Content-Length header.")
                    return
                if int(raw_cl) > MAX_REQUEST_BODY_BYTES:
                    await _send_json_error(
                        scope,
                        send,
                        req_headers,
                        path,
                        413,
                        f"Request payload exceeds maximum allowed size ({MAX_REQUEST_BODY_BYTES} bytes).",
                    )
                    return

            buffered: list[dict] = []
            total_bytes = 0
            while True:
                message = await receive()
                msg_type = message.get("type")
                if msg_type == "http.disconnect":
                    buffered.append(message)
                    break
                if msg_type != "http.request":
                    buffered.append(message)
                    break
                chunk = message.get("body", b"") or b""
                total_bytes += len(chunk)
                if total_bytes > MAX_REQUEST_BODY_BYTES:
                    await _send_json_error(
                        scope,
                        send,
                        req_headers,
                        path,
                        413,
                        f"Request payload exceeds maximum allowed size ({MAX_REQUEST_BODY_BYTES} bytes).",
                    )
                    return
                buffered.append(message)
                if not message.get("more_body", False):
                    break

            async def replay_receive():
                if buffered:
                    return buffered.pop(0)
                return await receive()

            downstream_receive = replay_receive

        sec_headers = _security_header_pairs(scope, req_headers, path)
        response_started = False
        status_code_seen = 500

        async def send_wrapper(message: dict) -> None:
            nonlocal response_started, status_code_seen
            if message.get("type") == "http.response.start":
                response_started = True
                status_code_seen = int(message.get("status", 500))
                message = {
                    **message,
                    "headers": _merge_security_headers(list(message.get("headers") or ()), sec_headers),
                }
            await send(message)

        try:
            await self.app(scope, downstream_receive, send_wrapper)
        except Exception as exc:
            logger.error(
                "Unhandled error on %s %s: %s",
                method,
                path,
                redact_secrets(f"{type(exc).__name__}: {exc}"),
            )
            if not response_started:
                await _send_json_error(scope, send, req_headers, path, 500, "Internal server error.")
                return
            raise

        elapsed_ms = (time.perf_counter() - started) * 1000.0
        logger.info("%s %s -> %s (%.1f ms)", method, path, status_code_seen, elapsed_ms)


app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan)


def _sanitize_json_value(value: Any) -> Any:
    """Recursively replace non-finite floats with JSON-safe strings so 422 never crashes as 500."""
    if isinstance(value, float):
        if math.isnan(value):
            return "NaN"
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        return value
    if isinstance(value, dict):
        return {k: _sanitize_json_value(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_sanitize_json_value(item) for item in value]
    if isinstance(value, (str, int, bool)) or value is None:
        return value
    return str(value)


@app.exception_handler(RequestValidationError)
async def safe_request_validation_exception_handler(
    _request: Request,
    exc: RequestValidationError,
) -> JSONResponse:
    """Return controlled HTTP 422 even when request JSON contained NaN/Infinity/-Infinity."""
    sanitized = _sanitize_json_value(exc.errors())
    return JSONResponse(status_code=422, content={"detail": sanitized})


# Register SecurityAndLoggingMiddleware BEFORE CORSMiddleware so CORS runs outermost
# and preserves Access-Control-* headers (including exposed Retry-After) on early errors.
app.add_middleware(SecurityAndLoggingMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
    expose_headers=["X-Marsight-Bounds", "X-Marsight-Dimensions", "X-Marsight-Resolution-M", "Retry-After"],
)


class AiStatus(BaseModel):
    enabled: bool
    provider_requests_enabled: bool
    flag_enabled: bool
    api_key_configured: bool
    sdk_available: bool
    project_cap_usd: int
    model: str


class DatasetServiceStatus(BaseModel):
    stac_configured: bool
    stac_url: str
    collections: list[str]


class RasterServiceStatus(BaseModel):
    registered_items: list[str]
    configured: bool
    status: str
    detail: str


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    datasets: DatasetServiceStatus
    raster: RasterServiceStatus
    ai: AiStatus


def _anthropic_sdk_available() -> bool:
    if sys.modules.get("anthropic") is not None:
        return True
    try:
        return importlib.util.find_spec("anthropic") is not None
    except ValueError:
        return False


@app.get("/health", response_model=HealthResponse, tags=["service"])
def health() -> HealthResponse:
    """Return local service and subsystem readiness without contacting external providers."""
    current = get_settings()
    r_status, r_detail = raster_status(HIRISE_PRODUCT_ID)
    sdk_available = _anthropic_sdk_available()
    return HealthResponse(
        status="ok",
        service="marsight-api",
        version=current.app_version,
        datasets=DatasetServiceStatus(
            stac_configured=bool(current.stac_url),
            stac_url=current.stac_url,
            collections=list(SUPPORTED_COLLECTIONS),
        ),
        raster=RasterServiceStatus(
            registered_items=[HIRISE_PRODUCT_ID],
            configured=r_status != "unconfigured",
            status=r_status,
            detail=r_detail,
        ),
        ai=AiStatus(
            enabled=current.claude_enabled,
            provider_requests_enabled=current.claude_enabled,
            flag_enabled=current.claude_flag_enabled,
            api_key_configured=current.api_key_configured,
            sdk_available=sdk_available,
            project_cap_usd=current.claude_project_cap_usd,
            model=current.anthropic_model,
        ),
    )


# Keep the platform health contract above, and add the existing STAC/header API
# plus versioned raster processing behind the same configurable service origin.
compatible_routes = APIRouter()
compatible_routes.routes.extend(route for route in research_router.routes if getattr(route, "path", None) != "/health")
app.include_router(compatible_routes)
app.include_router(terrain_router)
app.include_router(routes_router)
app.include_router(tiles_router)
app.include_router(geology_router)
app.include_router(ephemeris_router)
app.include_router(horizons_router)
app.include_router(missions_router)
app.include_router(archives_router)
app.include_router(environment_intel_router)
app.include_router(assistant_router)
app.include_router(intelligence_router)
