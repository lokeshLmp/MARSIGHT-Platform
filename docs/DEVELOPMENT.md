# Development & Verification Guide

This document describes the day-to-day engineering workflow for MARSIGHT, matching the exact checks executed by [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).

For initial installation, see [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md). For system design, see [`docs/architecture.md`](./architecture.md).

---

## Development Workflow

1. **Create a focused branch** from the latest `main` (e.g., `fix/short-description`, `feat/short-description`, `docs/short-description`).
2. **Keep changes tightly scoped.** Avoid unrelated refactors, unrequested dependency updates, or modifications to `render.yaml` unless explicitly planned.
3. **Preserve scientific honesty.** Follow the rules in [`CONTRIBUTING.md`](../CONTRIBUTING.md#scientific-integrity-requirements) — never fabricate data, weaken fail-closed classifiers (`classifyStacProductKind()`), or hide uncertainty.
4. **Add targeted regression tests** for bug fixes, state logic, or scientific calculations.
5. **Run the full verification suite below** before opening a pull request.

---

## Frontend Commands

From the **repository root** (matching CI):

```powershell
# Run all 13 frontend unit/regression test files (node --test)
npm --prefix frontend test

# TypeScript type check (no emit)
npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json

# Production build (runs tsc -b && vite build)
npm --prefix frontend run build
```

Equivalently, from inside `frontend/`:

```powershell
npm test
npx tsc --noEmit
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

The frontend uses Node's built-in test runner (`node --test`) against TypeScript/ESM feature modules covering:
- Terrain math, Horn 3×3 derivatives, and Mars 2000 ellipsoid geodesy
- Exploration levels (L1–L4), antimeridian handling, and visual/lighting/render-loop config
- Scroll choreography & reduced-motion invariants
- Route coverage geometry, multi-DTM comparison state, and Mission Planner scoping
- Science Target Intelligence & fail-closed STAC product classification
- Mars24 1-sol curve formatting, briefing determinism, and environmental provenance

---

## Backend Commands

Activate `backend\.venv` and run from the **repository root** (matching CI):

```powershell
$env:MARSIGHT_CLAUDE_ENABLED = "false"
python -m unittest discover -s backend/tests -t . -v
```

*(On macOS/Linux: `MARSIGHT_CLAUDE_ENABLED=false python -m unittest discover -s backend/tests -t . -v`.)*

> Keep `MARSIGHT_CLAUDE_ENABLED=false` during normal development and testing. Tests must never make paid external AI requests.

---

## Repository Hygiene & Secret Checks

CI runs these checks on every push to `main` and every pull request:

```powershell
# Whitespace and conflict markers
git diff --check

# Confirm no .env file is tracked
git ls-files | Select-String -Pattern '(^|/)\.env$'

# Confirm no Anthropic key patterns exist in tracked files
git grep -n -E 'sk-ant-[A-Za-z0-9_-]{12,}' -- ':!.github/workflows/ci.yml'
```

*(See [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) for the exact CI bash script handling pull requests, normal pushes, and root commits.)*

---

## CI Expectations

Three required jobs run on every PR and push to `main`:

1. **`Backend tests (Python)`** — Python 3.12, installs `backend/requirements.txt`, runs `python -m unittest discover -s backend/tests -t . -v` with `MARSIGHT_CLAUDE_ENABLED=false`.
2. **`Frontend tests, typecheck & build`** — Node.js 22, runs `npm --prefix frontend ci`, `npm --prefix frontend test`, `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json`, and `npm --prefix frontend run build`.
3. **`Diff hygiene & secret checks`** — Runs `git diff --check`, ensures no tracked `.env` files, and scans for accidental API key patterns.

---

## Visual & Accessibility Checks for UI Changes

When changing components, CSS, charts, or CesiumJS rendering:

1. Check **both Dark Mode and Light Mode** (plus toggling Dark ↔ Light while the globe is active).
2. Check representative viewports: desktop (`1440×900`, `1920×1080`), tablet (`1024×768`, `768×1024`), and mobile (`520px`, `390×844`, `360×800`).
3. Confirm **`0 px` page-level horizontal overflow**, visible keyboard focus rings, readable contrast, and no clipped headings or tables.
4. For Mars globe changes, inspect all four limbs (left, right, top, bottom) in both themes to verify zero black rim, dark hairline, white backdrop, or artificial halo.
5. Check browser console for JS, WebGL, Cesium, or unexpected HTTP `>=400` errors.
6. Record honestly which checks were executed and which environments (e.g., Safari, Firefox, physical devices, runtime `prefers-reduced-motion` emulation) were **not** tested.

---

## Diagnosing Common Failures

| Failure | Likely Cause | Resolution |
| :--- | :--- | :--- |
| `node --test` fails on CSS/source regex assertion | Intentional refactor changed a class name, invariant, or safety guard | Verify the safety invariant still holds before updating the assertion; never delete safety tests just to pass. |
| Backend tests fail with missing `httpx2` or `rasterio` | Wrong Python interpreter or incomplete venv | Activate `backend\.venv` (Python 3.12) and run `pip install -r backend/requirements.txt` from repo root. |
| `vite build` warns about large chunk (`MarsGlobe-*.js` ~4.29 MB raw / ~1.15 MB gzip) | Expected pre-existing CesiumJS 1.130 dependency | `MarsGlobe` is already lazy-loaded as its own chunk; do not attempt unapproved bundling refactors in unrelated PRs. |
| `git diff --check` reports trailing whitespace | Extra spaces or conflict markers | Remove trailing whitespace on modified lines and re-run `git diff --check`. |
| Windows PowerShell syntax error on `&&` | PowerShell 5.1 does not support `&&` chaining | Run commands separately or join with `;` and check `$LASTEXITCODE`. |
| Live STAC requests return `PARTIAL` / `TRUNCATED` | Upstream collection has more items than the query limit | Expected scientific transparency behavior — do **not** hide truncation flags. |

---

## Pre-PR Checklist

- [ ] Changes are strictly scoped to the task and preserve existing P0–P3 / V1 / V2 functionality.
- [ ] `npm --prefix frontend test` passes.
- [ ] `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json` passes.
- [ ] `npm --prefix frontend run build` passes.
- [ ] `python -m unittest discover -s backend/tests -t . -v` passes (for backend/API changes).
- [ ] `git diff --check` exits `0` with no tracked `.env` files or secrets.
- [ ] Dark & Light Mode + responsive screenshots checked for UI changes.
- [ ] Scientific provenance, limitations, and honesty caveats remain accurate and visible.
- [ ] Pull request template is completed accurately, including any unverified environments.
