# Contributing to MARSIGHT

Thank you for your interest in contributing to **MARSIGHT — An Integrated Mars Exploration Planning System**.

MARSIGHT is an independent, MIT-licensed open-source planetary exploration and mission-planning platform built with React, TypeScript, Vite, CesiumJS, FastAPI, NumPy, and Rasterio. It connects to public NASA Mars Trek imagery, USGS Astrogeology STAC discovery, and remote Cloud Optimized GeoTIFF (COG) elevation products.

> MARSIGHT is **not** affiliated with or endorsed by NASA, and its outputs are research and exploration visualizations rather than validated mission-safety decisions.

## Documentation Map

- **First-time setup & troubleshooting:** [`docs/GETTING_STARTED.md`](docs/GETTING_STARTED.md)
- **Daily workflow, tests, CI & PR checklist:** [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)
- **Current system architecture & API map:** [`docs/architecture.md`](docs/architecture.md)
- **Community expectations:** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- **Responsible security reporting:** [`SECURITY.md`](SECURITY.md)

---

## Repository Structure

```text
MARSIGHT-Platform/
├── backend/
│   ├── app/                # FastAPI entrypoint, security middleware, config, optional AI routes
│   ├── science_api/        # STAC client, COG/terrain processing, route evaluation, Mars24 ephemeris
│   ├── tests/              # Python unittest suite (unit + fixture tests)
│   ├── requirements.txt    # Core backend dependencies
│   └── requirements-ai.txt # Optional AI provider dependencies (disabled by default)
├── docs/                   # Architecture, science, deployment, and visual showcase assets
├── frontend/
│   ├── public/             # Static assets, Cesium static files, brand assets, theme-init.js
│   ├── src/
│   │   ├── app/            # Application shell & view routing
│   │   ├── features/       # MarsGlobe, MissionPlanner, TerrainExplorer, ResourceCatalogue, tests
│   │   └── shared/         # Planetary math, regions, evidence contracts, API client, UI utilities
│   ├── package.json        # Scripts and frontend dependencies
│   └── vite.config.ts      # Vite build configuration
├── .github/workflows/ci.yml
├── .env.example            # Backend environment variable template
└── render.yaml             # Deployment blueprint (do not modify without approval)
```

---

## Prerequisites

Matching the CI baseline in [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

- **Node.js 22** (with `npm`)
- **Python 3.12** (with `venv` and `pip`)
- **Git**

---

## Local Development Setup

### 1. Clone the repository

```bash
git clone https://github.com/lokeshLmp/MARSIGHT-Platform.git
cd MARSIGHT-Platform
```

### 2. Backend setup (FastAPI)

Create and activate a virtual environment, then install dependencies and launch the API from the **repository root**:

```bash
python -m venv backend/.venv
```

Activate the virtual environment:

- **macOS / Linux:** `source backend/.venv/bin/activate`
- **Windows (PowerShell):** `backend\.venv\Scripts\Activate.ps1`

Install dependencies and launch the server from the **repository root** (matching `render.yaml` and CI):

```bash
pip install -r backend/requirements.txt
python -m uvicorn backend.app.main:app --reload --port 8000
```

*(Install `backend/requirements-ai.txt` only if you are working on the optional, disabled-by-default AI provider integration.)*

Verify the API responds at `http://localhost:8000/health`.

### 3. Frontend setup (React + Vite + CesiumJS)

In a separate terminal:

```bash
cd frontend
npm ci
npm run dev
```

Vite serves the frontend at `http://localhost:5173`.

---

## Environment Configuration

Never commit `.env` or `.env.local` files containing secrets.

### Backend (`.env`, based on `.env.example`)

| Variable | Purpose | Default / Example |
| :--- | :--- | :--- |
| `MARSIGHT_ALLOWED_ORIGINS` | Comma-separated allowed CORS origins | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173` |
| `MARSIGHT_STAC_URL` | USGS planetary STAC API base URL | `https://stac.astrogeology.usgs.gov/api` |
| `MARSIGHT_DTM_PATH` | Optional absolute path to a local approved HiRISE raster on the API host | *(empty when unavailable)* |
| `MARSIGHT_CLAUDE_ENABLED` | Optional AI assistant feature flag | `false` |
| `ANTHROPIC_API_KEY` | Optional server-side AI credential (never expose to frontend) | *(empty)* |
| `ANTHROPIC_MODEL` | Optional AI model identifier when enabled | `claude-haiku-5-5` |
| `MARSIGHT_CLAUDE_PROJECT_CAP_USD` | Optional AI project spending cap | `5` |

### Frontend (`frontend/.env.local`, based on `frontend/.env.example`)

| Variable | Purpose | Default / Example |
| :--- | :--- | :--- |
| `VITE_MARSIGHT_API_URL` | Public backend API origin used by the browser | `http://localhost:8000` |

Keep `MARSIGHT_CLAUDE_ENABLED=false` during normal development and testing unless you are explicitly working on optional AI integration with your own authorized key.

---

## Verification Commands

Run the same checks enforced by CI before opening a pull request:

### Frontend (from repository root or `frontend/`)

```bash
npm --prefix frontend test
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json
npm --prefix frontend run build
```

*(Equivalently, from inside `frontend/`: `npm test`, `npx tsc --noEmit`, `npm run build`.)*

### Backend (from repository root)

```bash
python -m unittest discover -s backend/tests -t . -v
```

### Repository hygiene

```bash
git diff --check
```

Confirm no `.env` files, credentials, or unintended generated files are tracked.

---

## Scientific Integrity Requirements

Every change touching planetary data, terrain analysis, route evaluation, ephemeris calculations, STAC discovery, UI labels, or mission briefings **must** uphold these rules:

1. **Missing data is not evidence of absence.** Distinguish unavailable sources, truncated searches, and empty results inside a queried bounding box.
2. **STAC footprint intersection is not valid raster coverage.** Report footprint intersection separately from sampled valid pixels and NoData segments.
3. **Optical imagery is not a DTM.** Never imply elevation data exists on optical-only observations.
4. **Unknown product types must remain unknown (fail-closed).** Do not weaken `classifyStacProductKind()` or `toGlobeFootprintClassification()` — confirmed DTM requires `has_dtm_asset === true && product_kind === 'dtm'`; confirmed optical requires `product_kind === 'optical_observation' && has_dtm_asset !== true`; all missing, empty, conflicting, or unsupported metadata stays `unknown`.
5. **Never fabricate scientific observations.** Do not invent mineralogy, terrain metrics, acquisition dates, confidence scores, or fallback elevations.
6. **Never present historical measurements as live.** Label supplied reference records, historical measurements, and live queries explicitly.
7. **Distinguish model-derived information from measurements.** Clearly label calculated quantities (such as Mars24 ephemeris curves and flat-geodesic baselines) separately from orbital measurements.
8. **Preserve provenance and timestamps.** Retain source IDs, collection IDs, product URLs, CRS/unit metadata, and retrieval timestamps.
9. **Disclose uncertainty and coverage limitations.** Keep caveats visible in UI states, briefings, and screenshots.

### Prohibited Scientific Practices

Contributors must never introduce:
- Fabricated scientific observations or fallback elevation values.
- Fake live telemetry or unsupported rover positions / mission status.
- Treating missing data as proof of absence or terrain safety.
- Fabricated confidence, habitability, or risk scores.
- Unsupported mineral or geological detections.
- Presenting historical observations as live data.
- Hiding dataset limitations, STAC truncation, or incomplete coverage.
- Mixing incompatible DTM measurements without demonstrated comparability.

### Data Classification Taxonomy

Keep these six categories clearly separated in code, UI labels, and briefings:

| Class | Meaning | Example in MARSIGHT |
| :--- | :--- | :--- |
| **Live data** | Queried directly at request time from a live upstream API | Live USGS STAC discovery response, remote COG range read |
| **Near-real-time / delayed** | Upstream updates published on a delay (none currently ingested as live telemetry) | *(Not currently connected)* |
| **Historical observations** | Archived orbital imagery or DTMs captured during past missions | Viking VIS, HiRISE/CTX DTMs, THEMIS IR mosaics |
| **Model-derived results** | Deterministic outputs computed mathematically from parameters/models | NASA GISS Mars24 ephemeris & 1-sol curves, flat-geodesic EVA baseline |
| **Static reference information** | Supplied baseline constants, documentation, or un-queried reference records | South Polar `DTEPD_076532_0920_076203_0920_A01` supplied summary, SIM 3292 1:20M scale |
| **Unavailable / unverified** | Not ingested, unconfigured, truncated, or missing on the host | `MARSIGHT_DTM_PATH` unset, Earth–Mars light time, sub-pixel boulder hazard |

---

## Reporting Issues & Documentation Contributions

Use the repository templates in `.github/ISSUE_TEMPLATE/` (bug report, feature request, or scientific data quality issue).

A helpful **bug report** includes:
- Affected view/endpoint and exact steps to reproduce
- Browser / OS / viewport (and Dark vs Light theme for UI bugs)
- Expected vs actual behavior
- Relevant console, network, or test output (with **no** secrets or credentials)
- For scientific issues: region, coordinates, DTM/STAC item IDs, and why the label or calculation appears inaccurate

**Documentation contributions** should verify every command against `.github/workflows/ci.yml`, `frontend/package.json`, `backend/requirements.txt`, and `render.yaml`, and must never invent endpoints, contact addresses, or completed features.

---

## Contribution Workflow

1. **Discuss significant changes first.** Open an issue or start a thread in GitHub Discussions before large architectural or scientific changes.
2. **Fork and branch.** Create a focused branch from the latest `main` (e.g., `feat/short-description`, `fix/short-description`, or `docs/short-description`).
3. **Keep changes tightly scoped.** Avoid unrelated refactors, dependency additions, or edits to `render.yaml` unless explicitly agreed upon.
4. **Add regression coverage.** Cover bug fixes and scientific logic changes with targeted unit tests.
5. **Verify locally.** Run frontend tests, TypeScript checks, production build, backend tests, and `git diff --check`.
6. **Open a pull request.** Complete the pull request template with clear scope, verification results, and any UI/scientific caveats.

### Co-authorship

If you genuinely pair with another contributor, add a real `Co-authored-by: Name <verified-email>` trailer only with that person's participation and permission.

---

## Pull Request Expectations

- Clear summary of what changed and why.
- Exact test and build outputs (note any skipped or unverified checks honestly).
- Visual confirmation in both **Dark Mode** and **Light Mode** (desktop and mobile) for UI changes.
- No secrets, API keys, personal data, or unrequested dependency changes.
- All required GitHub Actions CI checks passing prior to merge.

By contributing, you agree that your contributions will be licensed under the repository's [MIT License](LICENSE).
