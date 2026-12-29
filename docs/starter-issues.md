# MARSIGHT — Verified Starter Issue Drafts (G3-2 Preparation)

These drafts cover **only confirmed, reproducible issues and coverage gaps** audited against `main` @ `71627bf3963a0f1b096ad52fef507043527cd747`. They have **not** been published to GitHub.

> **Excluded candidate (no draft created):** Cesium `approximateTerrainHeights.json` returned `HTTP 200 OK` (`299,471` bytes) and exists at `frontend/public/cesium/Assets/approximateTerrainHeights.json`; the earlier transient `status=0` was not reproducible as a defect.
>
> **Suggested repository labels** (verify/create in GitHub Issues before assigning — not claimed to exist yet): `good first issue`, `help wanted`, `documentation`, `accessibility`, `frontend`, `testing`, `scientific integrity`.

---

## Draft 1 — Upgrade GitHub Actions to Node.js 24-Compatible Versions

- **Difficulty:** Easy (First-time contributor friendly)
- **Recommended labels:** `good first issue`, `help wanted`
- **Relevant files:** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)

### Problem statement
`MARSIGHT CI` runs `actions/checkout@v4`, `actions/setup-python@v5`, and `actions/setup-node@v4`, which currently emit **3 Node.js 20 deprecation warnings** on GitHub Actions runners (observed on PR #8 CI run `52304434392`).

### Current behaviour
All three jobs complete with warnings referencing deprecated Node.js 20 action runtimes.

### Expected behaviour
CI runs Node.js 24-compatible action versions (`actions/checkout@v6`, `actions/setup-python@v6`, `actions/setup-node@v5` or `v6`) with zero Node.js 20 deprecation warnings, while keeping the app's runtime versions unchanged (`Python 3.12`, `Node.js 22`).

### Reproduction steps
1. Open any recent PR check run on GitHub Actions (e.g., `actions/runs/52304434392`).
2. Observe the 3 runner annotations warning about Node.js 20 deprecation on `checkout@v4`, `setup-python@v5`, and `setup-node@v4`.

### Acceptance criteria
- [ ] Upgrade action major versions cleanly in `.github/workflows/ci.yml`.
- [ ] Preserve `python-version: "3.12"`, `node-version: "22"`, `MARSIGHT_CLAUDE_ENABLED: "false"`, and the strict secret-scanning step unchanged.
- [ ] All 3 CI jobs pass on the PR with zero Node.js 20 deprecation annotations.

### Testing expectations & scope boundaries
- Do not modify application code, dependencies, or secret-scan rules.
- Validate via GitHub Actions on the PR branch.

---

## Draft 2 — Fix Duplicate `banner` ARIA Landmark on MARSIGHT Intelligence

- **Difficulty:** Easy (First-time contributor friendly)
- **Recommended labels:** `good first issue`, `accessibility`, `frontend`
- **Relevant files:** [`frontend/src/features/MarsIntelligenceWorkspace.tsx`](../frontend/src/features/MarsIntelligenceWorkspace.tsx), [`frontend/src/app/App.tsx`](../frontend/src/app/App.tsx)

### Problem statement
Screen readers navigating by landmarks encounter **two `banner` landmarks** on the MARSIGHT Intelligence view.

### Current behaviour
Both `header.topbar` (`App.tsx:870`) and `header.intel-ws-header` (`MarsIntelligenceWorkspace.tsx:503`) expose the ARIA `banner` role (`getByRole('banner').count() === 2` verified in Chromium accessibility snapshot at `1440×900`).

### Expected behaviour
Only one top-level page `banner` landmark (`header.topbar`) is exposed; the workspace heading section uses a non-banner semantic container (e.g., `<div className="intel-ws-header">` or labeled `<section>`).

### Reproduction steps
1. Run `npm --prefix frontend run dev` and open `MARSIGHT Intelligence`.
2. Inspect the browser accessibility tree / run `getByRole('banner')` in Playwright/DevTools.
3. Observe 2 `banner` landmarks (`header.topbar` and `header.intel-ws-header`).

### Acceptance criteria
- [ ] Only **1** `banner` landmark is present on the Intelligence view.
- [ ] Visual layout and styles remain unchanged in both Dark and Light themes.
- [ ] Heading hierarchy (`<h1>`) remains intact and keyboard navigation is unaffected.

### Testing expectations & scope boundaries
- Run `npm --prefix frontend test`, `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json`, and `npm --prefix frontend run build`.
- Include Dark and Light Mode checks at `1440×900` and `390×844`.
- Do not alter Intelligence tool logic or API contracts.

---

## Draft 3 — Prevent `"Scroll to explore"` Cue Occlusion at `360×800`

- **Difficulty:** Easy (First-time contributor friendly)
- **Recommended labels:** `good first issue`, `frontend`, `accessibility`
- **Relevant files:** [`frontend/src/features/overview-cinematic.css`](../frontend/src/features/overview-cinematic.css), [`frontend/src/index.css`](../frontend/src/index.css)

### Problem statement
On narrow mobile screens (`360×800`), the Overview hero `"Scroll to explore"` button sits mostly behind the fixed `62 px` bottom navigation bar at initial load (`y = 0`).

### Current behaviour
Verified at `360×800`, `y = 0`:
- `button.hero-scroll-cue`: `top = 732.84`, `bottom = 772.84` (`height = 40 px`)
- Fixed bottom nav `<aside>`: `top = 738`, `bottom = 800` (`height = 62 px`)
- **`34.84 px` overlap** — only `~5.16 px` of the top line peeks out; the label text is completely hidden.
*(At `390×844`, clearance is `+20.20 px` and fully visible.)*

### Expected behaviour
At `360×800` (initial `y = 0`), either `.hero-scroll-cue` clears the fixed bottom nav with legible text or is cleanly suppressed on short/narrow mobile viewports where scrolling is already obvious.

### Reproduction steps
1. Open Overview at `360×800` viewport, scrolled to `y = 0`.
2. Observe the bottom of the hero above the fixed `62 px` navigation bar.

### Acceptance criteria
- [ ] Zero overlap between `.hero-scroll-cue` and the fixed bottom nav at `360×800` and `390×844`.
- [ ] `0 px` horizontal page overflow across `360×800`, `390×844`, `520×900`, `1440×900`.
- [ ] Both Dark and Light themes verified.

### Testing expectations & scope boundaries
- CSS-only change preferred; run frontend tests, `tsc --noEmit`, and `npm --prefix frontend run build`.
- Do not disturb desktop hero height or the Mars globe isolation styling.

---

## Draft 4 — Cross-Browser & Physical Mobile QA Matrix

- **Difficulty:** Easy (No code required; great first contribution)
- **Recommended labels:** `good first issue`, `help wanted`, `testing`, `documentation`
- **Relevant files:** [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md)

### Problem statement
MARSIGHT's visual isolation fix (straight-alpha `Color.fromBytes(233, 226, 213, 0)` with `premultipliedAlpha: false`), mobile bottom nav, and responsive tables have only been verified in Chromium webview.

### Current behaviour
No verified results exist for Safari/WebKit, Firefox, Edge, or physical iOS/Android devices.

### Expected behaviour
A documented manual verification pass covering at least one untested browser/OS combination against `https://marsight-platform-web.onrender.com/` (or local build).

### Reproduction steps
1. Open the app in Firefox, Safari (macOS/iOS), Edge, or Chrome Android.
2. Check Dark & Light Mode Overview Mars limb (look for white box, dark hairline, or halo), theme switching, Mars Map zoom/drag, Mission Planner tables, and mobile bottom nav.
3. Report OS, browser version, viewport, pass/fail per view, and screenshots (no secrets/personal data).

### Acceptance criteria
- [ ] Verified checklist posted for ≥1 untested browser/device combination.
- [ ] Any confirmed rendering/compositing defect filed separately using the bug report template.

### Testing expectations & scope boundaries
- Documentation/testing report only; do not apply speculative CSS/WebGL workarounds without reproducing a concrete defect.

---

## Draft 5 — Align `README.md` Quickstart & Visual Showcase *(Hold Until README Freeze Lifts)*

- **Difficulty:** Easy (First-time contributor friendly)
- **Recommended labels:** `documentation`, `good first issue`
- **Relevant files:** `README.md` *(currently frozen — do not open or merge until project owner lifts the freeze)*

### Problem statement
`README.md` diverges from `CONTRIBUTING.md`, `docs/GETTING_STARTED.md`, `render.yaml`, and `.github/workflows/ci.yml`:
1. Backend quickstart instructs running `pip install -r requirements.txt` and `uvicorn main:app --reload` from `backend/` instead of `pip install -r backend/requirements.txt` and `python -m uvicorn backend.app.main:app --reload --port 8000` from the repository root.
2. Lists `Python 3.11+` instead of CI's `Python 3.12`.
3. Embeds **0 of 6** screenshots already stored in `docs/assets/`.
4. Does not link `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `docs/GETTING_STARTED.md`, or GitHub Discussions.

### Expected behaviour
Once the README freeze is lifted, update `README.md` so first-time visitors see accurate CI-matched commands, genuine screenshots, honest AI/raster defaults, and contributor links.

### Acceptance criteria
- [ ] All commands match `.github/workflows/ci.yml` and `docs/GETTING_STARTED.md`.
- [ ] All 6 `docs/assets/*.png` screenshots render cleanly with accurate alt text.
- [ ] Clear non-NASA affiliation disclaimer and AI-disabled-by-default note preserved.

---

## Draft 6 — List All Distinct DTMs in `getBriefingDtmLine()` on Multi-DTM Routes

- **Difficulty:** Medium (Requires TypeScript & unit test familiarity)
- **Recommended labels:** `help wanted`, `scientific integrity`, `frontend`
- **Relevant files:** [`frontend/src/features/missionState.ts`](../frontend/src/features/missionState.ts), [`frontend/src/features/MissionPlanner.tsx`](../frontend/src/features/MissionPlanner.tsx), [`frontend/src/features/missionState.test.mjs`](../frontend/src/features/missionState.test.mjs)

### Problem statement
On multi-DTM auto-discovery evaluations (e.g., Jezero Route B using 1 HiRISE + 1 CTX product), Briefing Section 3 accurately reports `Multiple DTMs (2)` while Briefing Section 10 (`getBriefingDtmLine()`, passed via `selectedDtmLine` at `MissionPlanner.tsx:802`) prints only the single `evaluation.dtm_used.item_id`.

### Current behaviour
`getBriefingDtmLine()` (`missionState.ts:41-56`) reads only `evaluation.dtm_used` and does not call `getDistinctEvaluationDtms(evaluation)`. Note: `MarsIntelligenceWorkspace.tsx` does **not** pass `selectedDtmLine`; the affected caller is `MissionPlanner.tsx:802`.

### Expected behaviour
When `getDistinctEvaluationDtms(evaluation).length > 1`, `getBriefingDtmLine()` lists all distinct evaluated DTM IDs (and their collections/resolutions/legs), while single-DTM and unselected outputs remain unchanged.

### Reproduction steps
1. Open Mission Planner, select `Auto-discover intersecting DTM via USGS STAC`, load Jezero Route B, and evaluate.
2. Copy or download the mission briefing directly from **Mission Planner** (which calls `getBriefingDtmLine(routeEvaluation, selectedDtm)` at `frontend/src/features/MissionPlanner.tsx:802`).
3. Compare Section 3 (`Multiple DTMs (2)`) against Section 10 (`Evaluated DTM Source: DTEEC_002387_...`).

### Acceptance criteria
- [ ] Multi-DTM routes list every distinct DTM in Section 10 without dropping secondary products.
- [ ] Single-DTM and "Selected DTM (not yet evaluated)" outputs stay byte-for-byte compatible.
- [ ] Unit tests added in `frontend/src/features/missionState.test.mjs`.

### Testing expectations & scope boundaries
- Run `npm --prefix frontend test`, `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json`, and `npm --prefix frontend run build`.
- Do not change backend route evaluation logic or API contracts.

---

## Draft 7 — Keep `SolElevationChart` Y-Axis Readable While Panning on Mobile

- **Difficulty:** Medium (CSS / SVG layout experience recommended)
- **Recommended labels:** `help wanted`, `frontend`, `accessibility`
- **Relevant files:** [`frontend/src/features/SolElevationChart.tsx`](../frontend/src/features/SolElevationChart.tsx), [`frontend/src/features/sol-elevation-chart.css`](../frontend/src/features/sol-elevation-chart.css)

### Problem statement
At `360×800` and `390×844`, panning the horizontally scrollable 1-Sol SVG (`min-width: 460px`) rightward to inspect `18h`–`24h` scrolls the elevation Y-axis tick labels (`95°`, `0°`, `-70°`) off the left edge.

### Current behaviour
The chart includes a clear scroll hint (`Swipe chart horizontally to inspect all 24 Mars hours`) and preserves exact sample geometry, but the Y-axis labels live inside the same scrolling `<svg>`.

### Expected behaviour
Elevation Y-axis tick labels remain visible/pinned on the left edge while panning horizontally across `0h`–`24h` on mobile viewports, without distorting time, elevation, or azimuth geometry.

### Acceptance criteria
- [ ] Y-axis ticks stay legible across the entire horizontal scroll range at `360×800` and `390×844`.
- [ ] Desktop layout (`>560px`) remains unchanged with zero horizontal scrolling.
- [ ] Keyboard focus & ARIA labels on sample points remain intact.
- [ ] Dark and Light themes verified.

### Testing expectations & scope boundaries
- Do not modify `buildSolCurveSvgGeometry()` sample coordinates or scientific disclosures.
- Run frontend tests, `tsc --noEmit`, and `npm --prefix frontend run build`.

---

## Draft 8 — Prevent Post-Drag Polar Clipping on Overview Globe Resize to `520×900`

- **Difficulty:** Medium–Hard (CesiumJS camera familiarity recommended)
- **Recommended labels:** `help wanted`, `frontend`
- **Relevant files:** [`frontend/src/features/MarsGlobe.tsx`](../frontend/src/features/MarsGlobe.tsx)

### Problem statement
If a user **manually drags** the Overview Mars globe and then resizes the viewport down to `520×900` (stage height `276 px`), the camera clips Mars's north and south poles flat inside the canvas. Un-dragged `520×900`, `390×844`, and `360×800` remain unclipped.

### Current behaviour
`syncCameraFrustum()` (`MarsGlobe.tsx:459-470`) updates `frustum.fov` on `ResizeObserver` events, but does not enforce a minimum camera distance sufficient to keep the full ellipsoid unclipped inside shorter aspect ratios after manual interaction.

### Expected behaviour
After dragging and resizing down to `520×900` (or `1024×768`), the Overview globe stays unclipped with clean margins on all four limbs, while normal interactive drag/zoom behavior remains smooth.

### Reproduction steps
1. Open Overview at `1440×900` and drag-rotate Mars.
2. Resize viewport directly to `520×900`.
3. Observe flat clipping at the top and bottom poles inside the `440×276` canvas.

### Acceptance criteria
- [ ] Top and bottom poles stay unclipped on dragged `1440→520` and `1440→1024` resizes in both Dark and Light themes.
- [ ] Does not fight user zoom in Map mode (`mode === 'map'`).
- [ ] Passes all existing `marsVisualConfig.test.mjs` invariants (`SkyAtmosphere.show = false`, `#e9e2d5` straight-alpha clear, `shouldRunCesiumRenderLoop`).

### Testing expectations & scope boundaries
- Do not re-enable `SkyAtmosphere` or add CSS halos/backgrounds.
- Include Dark/Light screenshots verifying both dragged and un-dragged `520×900`.
