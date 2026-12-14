# MARSIGHT frontend module boundaries

The first frontend is a modular application, not a microfrontend fleet. Keep domain features isolated and let the application shell compose them.

- `frontend/src/app`: application composition and navigation.
- `frontend/src/features`: user-facing capability modules such as maps, research, routes, and mission workspaces.
- `frontend/src/shared/contracts`: typed cross-feature contracts, status, provenance, and limitations.
- `frontend/src/shared/ui`: reusable presentation components.
- `docs`: architecture decisions, data-source review, and product limitations.

The FastAPI backend (`backend/app/main.py`) integrates `GET /health`, USGS STAC dataset discovery (`/datasets`), remote GeoTIFF header inspection (`/dtm/{item_id}/metadata`), versioned local raster processing (`/api/v1/dtm/{item_id}/statistics`, `/window`, `/profile`, `/provenance`), and the optional backend-only Claude terrain summary (`POST /api/assistant/terrain-summary`). Keep all browser-to-API communication behind `frontend/src/shared/apiClient.ts` and feature API adapters.

Every data-backed feature should identify its state, source, retrieval time when known, and limitations. Clearly label sample or prototype content. Never imply live NASA connections or validated operational recommendations without evidence and implementation.
