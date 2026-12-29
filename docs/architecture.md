# MARSIGHT System Architecture

This document reflects the **current implemented architecture** of MARSIGHT on `main` (verified directly against repository source files). Planned or unimplemented capabilities are intentionally excluded or marked explicitly.

For setup instructions, see [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md). For tests and CI workflow, see [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md).

---

## High-Level Architecture

```mermaid
flowchart TB
    U["User Browser"]

    subgraph FE["Frontend (React 19 + TypeScript + Vite 6)"]
        APP["src/app/App.tsx (Shell & Lifted Mission State)"]
        GLOBE["MarsGlobe.tsx (Lazy CesiumJS 1.130)"]
        MAP["MarsIntelligencePanel.tsx"]
        PLAN["MissionPlanner.tsx + SolElevationChart.tsx"]
        STI["ScienceTargetInspector.tsx"]
        INTEL["MarsIntelligenceWorkspace.tsx"]
        TER["TerrainExplorer.tsx"]
        CAT["ResourceCatalogue.tsx"]
    end

    subgraph BE["Backend (FastAPI + Python 3.12)"]
        MAIN["backend/app/main.py (CORS + Security Middleware)"]
        STAC["STAC Discovery & Metadata (routers.py / stac_client.py)"]
        COG["COG & Raster Processing (terrain_routes.py / terrain_processing.py)"]
        ROUTE["Route Evaluation (route_evaluation.py)"]
        EPH["Mars24 Ephemeris & Sol Curve (mars_ephemeris.py)"]
        INT["Deterministic Evidence & Optional AI (intelligence.py / assistant.py)"]
    end

    subgraph EXT["External Public Planetary Data"]
        TREK["NASA Mars Trek WMTS/XYZ Tiles"]
        USGS_STAC["USGS Astrogeology STAC API & Remote COGs"]
        SIM["USGS SIM 3292 Geologic MapServer"]
    end

    U --> APP
    APP --> GLOBE & MAP & PLAN & STI & INTEL & TER & CAT
    GLOBE --> TREK
    APP <--> MAIN
    MAIN --> STAC & COG & ROUTE & EPH & INT
    STAC --> USGS_STAC
    COG --> USGS_STAC
    COG --> SIM
    ROUTE --> USGS_STAC
```

---

## Frontend Architecture (`frontend/src/`)

- **`app/App.tsx`** — Composition root, dual-theme atomic switching (`html.theme-switching`), persistent lazy-loaded `<MarsGlobe />` mount, region switching (`jezero`, `gale`, `south-polar`), and **single-source-of-truth lifted state** shared across views (`routeWaypoints`, `plannerDtmKey`, `routeEvaluation` + scope metadata, `plannerComparison` + scope metadata, `geologyResult`, `ephemResult`, `solCurve`, and `targetCorrelation`).
- **Planetary Visualization (`features/MarsGlobe.tsx`, `marsVisualConfig.ts`, `marsExplorationLevels.ts`, `marsBasemaps.ts`, `routeCoverageGeometry.ts`)**:
  - Uses the **Mars 2000 ellipsoid** (`3,396,190 × 3,396,190 × 3,376,200 m`).
  - Progressive L1–L4 layer stack with hysteresis: Viking VIS (`232 m/px`), MOLA shaded relief, MOLA+HRSC blend (`200 m/px`), THEMIS Day/Night IR (`100 m/px`, `±65°`), Murray Lab global CTX (`~5 m/px`), and bounded Jezero/Gale landing-site HiRISE/CTX mosaics.
  - Planet isolation: Cesium `SkyAtmosphere.show = false` (prevents CesiumJS 1.130 opaque outer-alpha black rim), `skyBox = false`, `MARS_GLOBE_BASE_COLOR = '#8f624f'`, `premultipliedAlpha: false`, Dark Mode clear `Color.TRANSPARENT`, Light Mode straight-alpha clear `Color.fromBytes(233, 226, 213, 0)` matching `--bg: #e9e2d5`, and zero artificial CSS halos/rings.
  - Render-loop gating via `shouldRunCesiumRenderLoop()` (`mounted && active && documentVisible && inViewport`).
- **Terrain & Data Catalogue (`features/TerrainExplorer.tsx`, `ResourceCatalogue.tsx`, `terrainMath.ts`)**:
  - Client-side statistics and Horn 3×3 slope/aspect/hillshade helpers matching backend conventions.
  - Fail-closed STAC product classification via `classifyStacProductKind()` (`dtm` requires `has_dtm_asset === true && product_kind === 'dtm'`; `optical_observation` requires `product_kind === 'optical_observation' && has_dtm_asset !== true`; everything else stays `unknown`).
- **Mission Planner & Solar Context (`features/MissionPlanner.tsx`, `missionState.ts`, `SolElevationChart.tsx`, `solCurveFormatting.ts`)**:
  - Vincenty Mars 2000 ellipsoid geodesy (`shared/planetaryMath.ts`).
  - Strict scoping guards (`isEvaluationScopedToContext`, `isComparisonScopedToContext`, `resolvePlannerDtmKey`) so DTM selector, evaluation, and Route A vs B comparison stay coherent across tab navigation and clear immediately on region/DTM/waypoint changes or failed requests.
  - Container-query responsive evaluation and comparison tables (`legs-box`, `compare-box`).
  - Responsive 1-sol Mars24 elevation curve with explicit mobile scroll affordance (`<=560px`).
- **Science Target Intelligence (`features/ScienceTargetInspector.tsx`, `scienceTargetIntelligence.ts`, `shared/marsRegions.ts`)**:
  - 12 curated regional science targets across Jezero Crater, Gale Crater, and South Polar Residual Cap with live STAC containment checking, SIM 3292 identify correlation, and Mars24 solar geometry.
  - 2-column CSS masonry layout (`column-count: 2`, `column-span: all` wide cards, collapses to 1 column at `<=900px`).
- **Intelligence Workspace (`features/MarsIntelligenceWorkspace.tsx`, `missionBriefing.ts`, `intelligenceStore.ts`)**:
  - Unified Mission Context integrating route, geology, ephemeris, terrain window/profile, and focused science target without inventing data.
  - Deterministic Markdown and JSON briefing generation (`marsight-mission-briefing/1.0`) with Evidence Completeness Matrix.
- **Shared Contracts & UI (`shared/`)**:
  - `apiClient.ts` & `apiConnectivity.ts`: origin resolution, timeouts, abort handling, and connectivity snapshots.
  - `scientificEvidence.ts` & `environmentalProvenance.ts`: canonical evidence categories orthogonal to environmental provenance classes.
  - `ui/SpaceStarfieldBackdrop.tsx`, `ui/SpaceCursorField.tsx`, `ui/useScrollChoreography.ts`: deterministic starfield (Dark Mode only, zero rAF/WebGL), cursor glow (hidden under reduced motion), and monotonic scroll reveals.

---

## Backend Architecture (`backend/`)

- **`backend/app/main.py`** — FastAPI entrypoint registering `SecurityAndLoggingMiddleware` (before `CORSMiddleware` so CORS headers are preserved on early errors), request-body caps, CSP (strict default API CSP; tailored docs CSP only on `/docs`, `/redoc`, `/docs/oauth2-redirect`), rate limiters, secret redaction, and `/health`.
- **`backend/app/config.py`** — Environment-driven settings (`Settings`). `claude_enabled` requires **both** `MARSIGHT_CLAUDE_ENABLED=true` **and** a non-empty `ANTHROPIC_API_KEY`.
- **`backend/app/security.py`** — Runtime env validation, per-endpoint rate limiters, trusted-proxy handling (disabled by default via `MARSIGHT_TRUST_PROXY_HEADERS`), and secret redaction helpers.
- **`backend/science_api/`** — Scientific API modules (`stac_client.py`, `terrain_processing.py`, `route_evaluation.py`, `mars_ephemeris.py`, `provenance.py`, `evidence.py`, `dataset_registry.py`, `raster_meta.py`, `services.py`, `models.py`).
- **`backend/app/assistant.py` & `intelligence.py`** — Deterministic evidence tool execution + optional Claude provider wrapper (disabled by default).

### Active API Routes

| Prefix / Path | Router File | Purpose |
| :--- | :--- | :--- |
| `GET /health` | `backend/app/main.py` | Service, STAC, local raster, and AI flag readiness (no external calls) |
| `GET /datasets`, `GET /dtm/{item_id}/metadata` | `backend/science_api/routers.py` | USGS Astrogeology STAC discovery & product metadata |
| `GET /api/v1/dtm` (`""`, `/{item_id}/statistics`, `/window`, `/profile`, `/provenance`, `/cog-window`, `/cog-window-at`, `/cog-profile`, `/cog-profile-between`, `/cog-preview.png`) | `backend/science_api/terrain_routes.py` | Registered local raster (optional via `MARSIGHT_DTM_PATH`) and bounded remote USGS COG terrain analysis & hillshade/relief previews |
| `POST /api/v1/routes/evaluate`, `POST /api/v1/routes/compare` | `backend/science_api/route_evaluation.py` | Per-leg multi-DTM STAC route evaluation (capped at 2 remote COGs) and 2–4 route comparison with cross-DTM non-comparability checks |
| `GET /api/v1/tiles/...` | `backend/science_api/terrain_routes.py` | Backend tile relay endpoints |
| `GET /api/v1/geology/...` | `backend/science_api/terrain_routes.py` | USGS SIM 3292 point identify / overlay relay |
| `GET /api/v1/environment/ephemeris`, `GET /api/v1/environment/ephemeris/sol-curve` | `backend/science_api/mars_ephemeris.py` | Deterministic NASA GISS Mars24 solar geometry and 288-substep 1-sol elevation curves |
| `POST /api/assistant/terrain-summary`, `GET /api/assistant/tools`, `POST /api/assistant/query`, `POST /api/assistant/query/stream` | `backend/app/assistant.py`, `backend/app/intelligence.py` | Structured evidence-backed tools and optional disabled-by-default AI synthesis |

---

## Scientific Integrity & Data Provenance Rules

Every data-backed feature explicitly preserves:
- Source ID, collection ID, product/source URL, CRS/datum, and retrieval timestamp where available.
- Separation of **STAC footprint intersection** from **sampled valid pixels**, **NoData**, and **out-of-coverage** segments.
- Explicit **truncation warnings** when STAC upstream `matched > returned`.
- **Cross-DTM non-comparability** when a route crosses independently controlled elevation products.
- Strict separation between measured orbital products, deterministic model calculations (Mars24, flat-geodesic baselines), static references (e.g., South Polar `DTEPD_076532_0920_076203_0920_A01` summary), and unavailable/unverified evidence.

## Related Documentation

- Local setup: [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md)
- Tests, CI, and PR workflow: [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md)
- Detailed topic references: [`docs/map-stack.md`](./map-stack.md), [`docs/terrain-reference.md`](./terrain-reference.md), [`docs/marsight-intelligence.md`](./marsight-intelligence.md), [`docs/deployment.md`](./deployment.md)
- Contribution guide: [`../CONTRIBUTING.md`](../CONTRIBUTING.md)
