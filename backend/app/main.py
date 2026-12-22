"""Platform FastAPI application combining STAC, terrain, and optional AI APIs."""

from contextlib import asynccontextmanager

import importlib.util
import logging
import sys
import time

from fastapi import APIRouter, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

logger = logging.getLogger("marsight.api")

from .config import get_settings

try:  # repository-root invocation: uvicorn backend.app.main:app
    from backend.science_api.config import SUPPORTED_COLLECTIONS
    from backend.science_api.dataset_registry import HIRISE_PRODUCT_ID, raster_status
    from backend.science_api.routers import close_stac_client, router as research_router
    from backend.science_api.terrain_routes import close_geology_client, router as terrain_router, tiles_router
    from backend.science_api.route_evaluation import router as routes_router
    from backend.app.assistant import router as assistant_router
    from backend.app.intelligence import router as intelligence_router
except ModuleNotFoundError as exc:  # legacy invocation from backend/: uvicorn app.main:app
    if exc.name not in {"backend", "backend.science_api"}:
        raise
    from science_api.config import SUPPORTED_COLLECTIONS
    from science_api.dataset_registry import HIRISE_PRODUCT_ID, raster_status
    from science_api.routers import close_stac_client, router as research_router
    from science_api.terrain_routes import close_geology_client, router as terrain_router, tiles_router
    from science_api.route_evaluation import router as routes_router
    from app.assistant import router as assistant_router
    from app.intelligence import router as intelligence_router


settings = get_settings()


@asynccontextmanager
async def lifespan(_):
    yield
    close_stac_client()
    close_geology_client()

app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
    expose_headers=["X-Marsight-Bounds", "X-Marsight-Dimensions", "X-Marsight-Resolution-M"],
)


@app.middleware("http")
async def log_api_requests(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    logger.info("%s %s -> %s (%.1f ms)", request.method, request.url.path, response.status_code, elapsed_ms)
    return response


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
app.include_router(assistant_router)
app.include_router(intelligence_router)
