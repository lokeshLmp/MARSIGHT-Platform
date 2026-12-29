# Getting Started with MARSIGHT

Welcome to **MARSIGHT — An Integrated Mars Exploration Planning System**. This guide walks you through setting up, running, and exploring the platform locally using verified commands that match [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) and [`render.yaml`](../render.yaml).

> MARSIGHT is independent, MIT-licensed open-source software. It is **not** affiliated with or endorsed by NASA or USGS, and it does **not** control rovers, satellites, or certify mission safety.

---

## What MARSIGHT Currently Does

- **Interactive 3D Mars Globe (`CesiumJS 1.130`):** Mars 2000 ellipsoid (`3,396,190 × 3,396,190 × 3,376,200 m`), progressive L1–L4 public imagery (Viking VIS, MOLA shaded relief, MOLA+HRSC, THEMIS Day/Night IR, Murray Lab global CTX, and bounded Jezero/Gale landing-site mosaics), seamless Dark and Light theme isolation.
- **USGS Astrogeology STAC & Remote COG Terrain Pipeline:** Live STAC discovery (`mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms`, and optional observation collections), bounded remote Cloud Optimized GeoTIFF (COG) range requests, Horn 3×3 slope/aspect/hillshade derivatives, and elevation profiles.
- **Mission Route Planner:** Mars 2000 Vincenty geodesic traverse planning, automatic multi-DTM STAC route evaluation with comparability guards, Route A vs Route B side-by-side comparison, flat-geodesic EVA baseline planning, and deterministic Markdown/JSON briefings.
- **Science Target Intelligence:** 12 curated regional targets across Jezero Crater, Gale Crater, and the South Polar Residual Cap with live STAC, USGS SIM 3292 generalized geology, and Mars24 evidence correlation.
- **NASA GISS Mars24 Ephemeris & 1-Sol Curve:** Deterministic solar longitude (`Ls`), Martian season, local solar times (`LMST`, `LTST`, `MST`), solar elevation/azimuth, and 288-substep 1-sol elevation curves.
- **Optional AI Assistant (Disabled by Default):** Server-side integration is off unless `MARSIGHT_CLAUDE_ENABLED=true` **and** a backend `ANTHROPIC_API_KEY` is configured. Basic development and all core features work with **zero paid APIs**.

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| Frontend | React 19, TypeScript ~5.7, Vite 6, Tailwind CSS 4, CesiumJS 1.130 |
| Backend | Python 3.12, FastAPI, Uvicorn, Pydantic, NumPy, Rasterio, HTTPX |
| Public Data & Standards | NASA Mars Trek WMTS/XYZ mosaics, USGS Astrogeology STAC API, Remote COGs, USGS SIM 3292 MapServer, NASA GISS Mars24 equations |
| Tests & CI | Node built-in test runner (`node --test`), Python `unittest`, GitHub Actions |

---

## Prerequisites

Matching the CI baseline in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml):

- **Node.js 22** (includes `npm`)
- **Python 3.12** (with `venv` and `pip`)
- **Git**

> Optional services are **not** required for basic development:
> - No Anthropic API key or paid account is required (`MARSIGHT_CLAUDE_ENABLED=false`).
> - No local multi-GB HiRISE raster (`MARSIGHT_DTM_PATH`) is required; bounded remote COG reads work on demand when the USGS host is reachable.

---

## Repository Structure

```text
MARSIGHT-Platform/
├── backend/
│   ├── app/                # FastAPI entrypoint (main.py), config, security middleware, optional AI routes
│   ├── science_api/        # STAC client, COG/terrain processing, route evaluation, Mars24 ephemeris
│   ├── tests/              # Python unittest suite
│   ├── requirements.txt    # Core backend dependencies (used by CI)
│   └── requirements-ai.txt # Optional AI SDK (includes requirements.txt; disabled by default)
├── docs/                   # Onboarding, architecture, scientific references, showcase screenshots
├── frontend/
│   ├── public/             # Static assets, copied Cesium runtime files, theme-init.js
│   ├── src/
│   │   ├── app/            # App shell, navigation, shared mission state
│   │   ├── features/       # Globe, Map panel, Mission Planner, Terrain Explorer, Intelligence, Catalogue
│   │   └── shared/         # API client, planetary math, regions, evidence contracts, UI helpers
│   ├── package.json        # Frontend scripts & dependencies
│   └── vite.config.ts      # Vite build & Cesium static-asset copy plugin
├── .github/
│   ├── ISSUE_TEMPLATE/     # Bug, feature, and scientific data quality templates
│   ├── PULL_REQUEST_TEMPLATE.md
│   └── workflows/ci.yml    # Authoritative CI checks
├── .env.example            # Backend environment template
├── CONTRIBUTING.md         # Contribution rules & scientific integrity standard
├── CODE_OF_CONDUCT.md      # Community behavior expectations
├── SECURITY.md             # Responsible vulnerability disclosure policy
└── render.yaml             # Render deployment blueprint
```

---

## Local Setup (Windows PowerShell — Primary)

### 1. Clone the repository

```powershell
git clone https://github.com/lokeshLmp/MARSIGHT-Platform.git
cd MARSIGHT-Platform
```

### 2. Start the backend (FastAPI)

Run these commands from the **repository root** (matching `render.yaml` and CI):

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
python -m uvicorn backend.app.main:app --reload --port 8000
```

Verify the API responds at `http://localhost:8000/health`:

```powershell
Invoke-RestMethod http://localhost:8000/health
```

Expected key fields on a clean default setup:
- `"status": "ok"`
- `"datasets": { "stac_configured": true, ... }`
- `"raster": { "configured": false, "status": "unconfigured", ... }` (normal when `MARSIGHT_DTM_PATH` is unset)
- `"ai": { "enabled": false, "provider_requests_enabled": false, "flag_enabled": false, ... }`

Interactive API documentation is available at `http://localhost:8000/docs` and `http://localhost:8000/redoc`.

### 3. Start the frontend (React + Vite + CesiumJS)

Open a **second** PowerShell terminal at the repository root:

```powershell
cd frontend
npm ci
npm run dev
```

Vite serves the app at `http://localhost:5173`. The browser frontend automatically detects the backend at `http://localhost:8000` during local development.

---

## macOS / Linux Notes

The exact same entrypoints apply with POSIX virtual environment activation:

```bash
# Terminal 1 (from repository root)
python3.12 -m venv backend/.venv
source backend/.venv/bin/activate
pip install -r backend/requirements.txt
python -m uvicorn backend.app.main:app --reload --port 8000

# Terminal 2 (from repository root)
cd frontend
npm ci
npm run dev
```

*(Note: primary maintainer verification runs on Windows PowerShell and Ubuntu CI runners.)*

---

## Environment Configuration (Safe Placeholders)

Never commit `.env`, `.env.local`, or real credentials.

### Backend (`.env`, copied from [`.env.example`](../.env.example))

| Variable | Purpose | Default / Safe Value |
| :--- | :--- | :--- |
| `MARSIGHT_ALLOWED_ORIGINS` | Comma-separated allowed CORS origins | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173` |
| `MARSIGHT_STAC_URL` | USGS planetary STAC API base URL | `https://stac.astrogeology.usgs.gov/api` |
| `MARSIGHT_DTM_PATH` | Optional path to a local approved HiRISE GeoTIFF on the API host | *(leave empty when unavailable)* |
| `MARSIGHT_CLAUDE_ENABLED` | Optional server-side AI flag | `false` |
| `ANTHROPIC_API_KEY` | Optional server-side key (never expose to frontend) | *(leave empty)* |
| `ANTHROPIC_MODEL` | Optional model ID used only if AI is enabled | `claude-haiku-5-5` |
| `MARSIGHT_CLAUDE_PROJECT_CAP_USD` | Informational cap value | `5` |

### Frontend (`frontend/.env.local`, copied from [`frontend/.env.example`](../frontend/.env.example))

| Variable | Purpose | Default / Safe Value |
| :--- | :--- | :--- |
| `VITE_MARSIGHT_API_URL` | Public backend API base URL baked into Vite builds | `http://localhost:8000` |

---

## How Frontend and Backend Communicate

- Origin resolution lives in [`frontend/src/shared/apiClient.ts`](../frontend/src/shared/apiClient.ts):
  1. Uses `VITE_MARSIGHT_API_URL` when set.
  2. Falls back to `https://marsight-platform-api.onrender.com` on the hosted Render frontend origin.
  3. Falls back to `http://localhost:8000` during local development (`localhost` / `127.0.0.1`).
- Backend CORS defaults ([`backend/app/config.py`](../backend/app/config.py)) allow `localhost:5173`, `127.0.0.1:5173`, `localhost:4173`, and `127.0.0.1:4173` with `allow_credentials=False`.
- The **Overview globe** and **Mars Map basemaps** render directly from public Mars Trek tiles even when the backend API is offline; STAC discovery, COG terrain processing, route evaluation, SIM 3292 geology lookup, and Mars24 ephemeris require the FastAPI backend.

---

## Common Setup Failures & Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'backend'` | `uvicorn` launched from `backend/` instead of repo root | Run `python -m uvicorn backend.app.main:app --reload --port 8000` from the **repository root**. |
| `API offline · Basemap only` in UI | Backend isn't running or runs on another port | Start FastAPI on port `8000`, or set `VITE_MARSIGHT_API_URL` in `frontend/.env.local` and restart Vite. |
| CORS error when using `vite preview` or custom port | Frontend origin isn't in `MARSIGHT_ALLOWED_ORIGINS` | Use port `5173` or `4173`, or add your local origin to `MARSIGHT_ALLOWED_ORIGINS`. |
| `raster.status: "unconfigured"` in `/health` | `MARSIGHT_DTM_PATH` is not set | Expected in default local dev. Remote USGS COG endpoints still work on demand. |
| First hosted API request feels slow | Render free-tier cold start after idle sleep | Wait ~30–60 s and click `Reconnect`. |
| `npm run build` fails on missing Cesium assets | Dependencies incomplete or `vite` plugin skipped | Run `npm ci` inside `frontend/`; `vite.config.ts` copies Cesium static files into `frontend/public/cesium/`. |

---

## Next Steps

- Daily workflow, tests, and CI checks: [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md)
- System design and API map: [`docs/architecture.md`](./architecture.md)
- Contribution & scientific integrity rules: [`../CONTRIBUTING.md`](../CONTRIBUTING.md)
