"""Configuration for the local MARSIGHT API service.

Secrets come from the process environment. Uvicorn can load the repository's
ignored .env file with its --env-file option during local development.
"""

from dataclasses import dataclass
import os


DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173"


@dataclass(frozen=True)
class Settings:
    app_name: str
    app_version: str
    allowed_origins: list[str]
    claude_enabled: bool
    claude_flag_enabled: bool
    api_key_configured: bool
    claude_project_cap_usd: int
    anthropic_model: str
    stac_url: str


def _as_bool(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "on"}


def get_settings() -> Settings:
    origins = os.getenv("MARSIGHT_ALLOWED_ORIGINS") or os.getenv("MARSIGHT_CORS_ORIGINS") or DEFAULT_ORIGINS
    api_key_configured = bool(os.getenv("ANTHROPIC_API_KEY", "").strip())
    claude_flag_enabled = _as_bool(os.getenv("MARSIGHT_CLAUDE_ENABLED", "false"))
    try:
        cap_usd = max(0, int(os.getenv("MARSIGHT_CLAUDE_PROJECT_CAP_USD", "5")))
    except ValueError:
        cap_usd = 5
    return Settings(
        app_name="MARSIGHT Platform API",
        app_version="0.1.0",
        allowed_origins=[origin.strip() for origin in origins.split(",") if origin.strip()],
        # Both a key and an explicit opt-in are required before any provider call.
        claude_enabled=claude_flag_enabled and api_key_configured,
        claude_flag_enabled=claude_flag_enabled,
        api_key_configured=api_key_configured,
        # Informational only; the authoritative cap is configured in Anthropic Console.
        claude_project_cap_usd=cap_usd,
        anthropic_model=os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5").strip() or "claude-haiku-5-5",
        stac_url=(os.getenv("MARSIGHT_STAC_URL", "https://stac.astrogeology.usgs.gov/api").strip() or "https://stac.astrogeology.usgs.gov/api").rstrip("/"),
    )
