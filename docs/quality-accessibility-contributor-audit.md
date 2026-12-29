# MARSIGHT — G3-5 Technical Quality, Accessibility & Contributor Readiness Audit

**Status:** Local implementation & verification complete — **not committed, pushed, or published**
**Baseline:** `main` @ `71627bf3963a0f1b096ad52fef507043527cd747`
**Repository:** [lokeshLmp/MARSIGHT-Platform](https://github.com/lokeshLmp/MARSIGHT-Platform)

> This document consolidates **Phase G3-5** (the final planned G3 phase). It references [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md), [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md), [`docs/architecture.md`](./architecture.md), [`docs/starter-issues.md`](./starter-issues.md), [`docs/community-launch-plan.md`](./community-launch-plan.md), and [`docs/community-showcase-plan.md`](./community-showcase-plan.md) without duplicating them. `README.md` remains frozen and untouched.

---

## 1. Executive Summary

Phase G3-5 investigated and remediated the highest-value real defects surfaced across earlier G3 audits:

- **Mobile & post-drag polar clipping (Issue A — Fixed):** Root-caused to stale `PerspectiveFrustum.fov` / missing `aspectRatio` synchronization across hidden→visible returns and narrow-canvas resizes, compounded by tight `54°` shorter-axis FOV (`93.8%` fill) and a `92°` clamp. Implemented pure helper `computeSyncedPerspectiveFov()` (`58°` shorter-axis FOV, `108°` clamp), explicit `frustum.aspectRatio` sync, `window` `resize`/`orientationchange` listeners, and a 2-integer dirty check inside `preRender`. Verified **`10/10` viewports PASS** (`1920×1080` down to `360×800`, including post-drag `1440→520` and `390×844` Dark/Light).
- **Transient blank globe returning from Map L2/L3 (Issue B — Hardened & Verified):** Root-caused to an async `IntersectionObserver` lag after `.mars-globe.is-hidden` returned to active view. Updated `syncRenderLoop()` to check `getBoundingClientRect()` synchronously when `active` flips `true`, and run `resize() + syncCameraFrustum() + requestRender()` on resume. Verified clean return from `Jezero Crater L3` (`90 km` / `165 km` orbit) at `1440×900` and `390×844`, plus 2 full multi-tab cycles and theme toggles.
- **Accessibility fixes (Issue C — Remediated where concrete):** Eliminated duplicate `banner` ARIA landmark on `MARSIGHT Intelligence` (`count === 1` verified live) and eliminated scroll-cue occlusion behind the fixed `62 px` bottom nav bar (`display: none` at `360×800` / `375×812`; **`+36.2 px` clearance** at `390×844` via tightened mobile spacing).
- **Reduced-motion runtime verification:** Executed live in headless Google Chrome via Chrome DevTools Protocol (`Emulation.setEmulatedMedia`) across `no-preference` → `reduce` → restored `no-preference`; all CSS/JS motion controls and cursor glow responded and recovered properly.
- **CI modernization (Issue D — Updated):** Upgraded `.github/workflows/ci.yml` from Node 20-deprecated majors to **Node 24-compatible stable majors** (`actions/checkout@v6`, `actions/setup-python@v6`, `actions/setup-node@v6`) while preserving `python-version: "3.12"`, `node-version: "22"`, `MARSIGHT_CLAUDE_ENABLED: "false"`, caching, `permissions: contents: read`, diff hygiene, and secret scanning.
- **Draft 6 correction (authorized):** Updated [`docs/starter-issues.md`](./starter-issues.md) Draft 6 to reference the actual caller **`frontend/src/features/MissionPlanner.tsx:802`** and Mission Planner briefing copy/download instead of `MARSIGHT Intelligence` preview.
- **Tests:** Frontend **`101/101` passed** (`+1` new behavioral viewport/frustum test suite); Backend Python 3.12 **`116` passed, `1` skipped** (`MARSIGHT_DTM_PATH`); TypeScript **`0` errors**; Vite build **`PASS`**; `git diff --check` **`0`**.

---

## 2. Initial Git Baseline

- **Repository root:** `C:/Users/LOKESH/MARSIGHT-WORKSPACE/MARSIGHT-Platform`
- **Branch / HEAD / `origin/main`:** `main` @ `71627bf3963a0f1b096ad52fef507043527cd747`
- **Pre-existing local G3 files (9):** `CONTRIBUTING.md` (`+50/-2`), `docs/architecture.md` (`+117/-8`), `CODE_OF_CONDUCT.md`, `SECURITY.md`, `docs/DEVELOPMENT.md`, `docs/GETTING_STARTED.md`, `docs/starter-issues.md`, `docs/community-launch-plan.md`, `docs/community-showcase-plan.md`.
- **Baseline tests before edits:** Frontend `100/100` pass (`0` skip); Backend Python 3.12.10 `116` pass, `1` skip (`MARSIGHT_DTM_PATH`); `tsc --noEmit` exit `0`.
- **Installed browsers:** Chrome (`True`), Edge (`True`), Firefox (`False`).

---

## 3. Mobile & Post-Drag Globe Clipping Investigation (Issue A)

**Evidence measured directly on production `390×844` capture (`final_step_28.png`):**
- Canvas height: `y=420..660` (`241 px`, matching `62vw` of `390 px`).
- Observed Mars horizontal diameter: **`301 px`** (`x=37..337`), flat-clipped at top (`184 px` chord) and bottom (`179 px` chord).
- Theoretical Mars angular diameter at `DEFAULT_CAMERA_HEIGHT_M = 1.32 × R_eq` (`d = 2.32 × R_eq`): **`51.07°`** (`2 × asin(1/2.32)`).
- Mathematical proof comparing `fov` values on a `351 × 241 px` canvas (`aspect = 1.456`):
  - **Synced `fov = 73.1°` (`fovy = 54°`):** predicted Mars height = **`226.2 px`** (unclipped).
  - **Stale desktop `fov = 57.7°` (`fovy = 41.4°`):** predicted Mars height = **`304.4 px`** — within **`1.1%`** of the observed **`301 px`**.

**Root causes identified:**
1. `syncCameraFrustum()` did not explicitly set `frustum.aspectRatio = width / height`, did not guard against `ResizeObserver` firing while `.mars-globe.is-hidden` (`640×640`, `aspect = 1.0`), and had no `window` `resize`/`orientationchange` listener or `preRender` size dirty check.
2. `TARGET_SHORTER_AXIS_FOV_RAD = 54°` filled **`93.8%`** of the shorter axis even when synced (only `~7 px` vertical margin on `242 px` mobile canvases).
3. `92°` max `fov` clamp narrowed `fovy` on ultra-wide containers (`aspect > 1.85`).

---

## 4. Globe Lifecycle & Return-from-Map Investigation (Issue B)

**Mechanism identified in [`frontend/src/features/MarsGlobe.tsx`](../frontend/src/features/MarsGlobe.tsx):**
- When switching away from Overview/Map, `.mars-globe.is-hidden` moves the container to `left: -10000px` and `IntersectionObserver` sets `inViewport = false`, pausing `useDefaultRenderLoop`.
- When returning to Overview (`active` flips `false → true`), `useEffect([active])` called `syncRenderLoop()` **synchronously before `IntersectionObserver` fired asynchronously**, leaving `useDefaultRenderLoop === false` and failing to run `syncCameraFrustum()` after `activeViewer.resize()`.
- Classification: **Timing-dependent lifecycle & visibility-sync issue** (no duplicate Viewer instances, no WebGL context leaks observed).

---

## 5. Implemented Technical Fixes

| File | Change Summary |
| :--- | :--- |
| [`frontend/src/features/marsVisualConfig.ts`](../frontend/src/features/marsVisualConfig.ts) | Added pure, Node-testable `computeSyncedPerspectiveFov()` (`OVERVIEW_SHORTER_AXIS_FOV_RAD = 58°` → `86.2%` max fill at `d = 2.32 × R_eq`, `MAX_PERSPECTIVE_FOV_RAD = 108°`). |
| [`frontend/src/features/MarsGlobe.tsx`](../frontend/src/features/MarsGlobe.tsx) | Synced `frustum.aspectRatio` + `frustum.fov` + `lastSyncedSizeRef`; ignored `ResizeObserver` while `!activeRef.current`; added cleaned-up `window` `resize`/`orientationchange` listeners; added synchronous `isStageNearViewport()` check & `syncCameraFrustum()` inside `syncRenderLoop()` and Overview-return transition; added 2-integer dirty check inside `preRender`; kept `DEFAULT_CAMERA_HEIGHT_M`, `SkyAtmosphere.show = false`, `#e9e2d5` straight-alpha clear, and single persistent `Viewer` unchanged. |
| [`frontend/src/features/MarsIntelligenceWorkspace.tsx`](../frontend/src/features/MarsIntelligenceWorkspace.tsx) | Changed `<header className="intel-ws-header">` to `<div className="intel-ws-header">` so only `header.topbar` exposes the page `banner` ARIA landmark (CSS, layout, and `<h1>` unchanged). |
| [`frontend/src/features/overview-cinematic.css`](../frontend/src/features/overview-cinematic.css) | Reduced mobile `.hero-scroll-cue` spacing (`margin-top: 0; padding: 2px 2px` at `<=640px`) giving **`+36.2 px` clearance** at `390×844`, and hid `.hero-scroll-cue` at `@media (max-width: 380px)` for `360×800` / `375×812`. |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Modernized `actions/checkout@v4 → @v6` (3 jobs), `actions/setup-python@v5 → @v6`, `actions/setup-node@v4 → @v6`. |
| [`frontend/src/features/marsVisualConfig.test.mjs`](../frontend/src/features/marsVisualConfig.test.mjs) | Added behavioral tests for `computeSyncedPerspectiveFov()` across all 10 viewport ratios (`fillX < 0.90`, `fillY < 0.90`) plus regression guards for `frustum.aspectRatio`, listener cleanup, `isStageNearViewport`, and unique `banner` landmark. |
| [`docs/starter-issues.md`](../docs/starter-issues.md) | Authorized Draft 6 wording correction only (`frontend/src/features/MissionPlanner.tsx:802` + Mission Planner briefing copy/download). |

---

## 6. Responsive Viewport Test Matrix (Post-Fix Live Chromium QA)

Verified against rebuilt production bundle on `http://127.0.0.1:4173/` (host-verified, `0` JS/Cesium/WebGL errors; offline `localhost:8000` API notices ignored as expected):

| Viewport | Theme(s) | Canvas | Body Width | Limb / Polar Status | Horizontal Overflow | Result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `1920×1080` | Dark | `550×530` | `1905 px` | All 4 limbs unclipped; no rim/halo/box | None | **`PASS`** |
| `1440×900` | Dark, Light | `470.7×527.4` | `1425 px` | All 4 limbs unclipped both themes | None | **`PASS`** |
| `1280×800` | Dark | `420×456` | `1265 px` | All 4 limbs unclipped | None | **`PASS`** |
| `768×1024` | Dark | `440×400` | `753 px` | All 4 limbs unclipped | None | **`PASS`** |
| `820×1180` | Dark | `440×400` | `805 px` | All 4 limbs unclipped | None | **`PASS`** |
| `520×900` *(post-drag from `1440×900`)* | Dark | `440×276` | `505 px` | All 4 limbs unclipped | None | **`PASS`** |
| `430×932` | Dark | `391×266.6` | `415 px` | All 4 limbs unclipped | None | **`PASS`** |
| `390×844` | Dark, Light | `351×241.8` (`366×241.8` headless) | `390 px` (`scrollWidth=390`) | All 4 limbs unclipped both themes; `.hero-scroll-cue` `inline-flex` (`y=713.8..745.8`) vs nav `y=782` (**`+36.2 px` clearance**) | None | **`PASS`** |
| `375×812` | Dark | `336×232.5` (`351×232.5` headless) | `375 px` (`scrollWidth=375`) | All 4 limbs unclipped; scroll cue hidden (`display: none`) | None | **`PASS`** |
| `360×800` | Dark, Light | `321×223.2` (`336×223.2` headless) | `360 px` (`scrollWidth=360`) | All 4 limbs unclipped both themes; scroll cue hidden (`display: none`) | None | **`PASS`** |

**Exact bounding-box remediation re-check (headless Google Chrome CDP, `y=0`):**

| Viewport | `scrollWidth / clientWidth` | Overflow | `.hero-scroll-cue` | Fixed Bottom Nav | Clearance | Result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `360×800` | `360 / 360` | `false` | `display: none` (`visible: false`) | `top: 738`, `h: 62` | N/A (hidden) | **`PASS`** |
| `375×812` | `375 / 375` | `false` | `display: none` (`visible: false`) | `top: 750`, `h: 62` | N/A (hidden) | **`PASS`** |
| `390×844` | `390 / 390` | `false` | `inline-flex` (`top: 713.8`, `bottom: 745.8`, `h: 32`) | `top: 782`, `h: 62` | **`+36.2 px`** | **`PASS`** |
| `430×932` | `430 / 430` | `false` | `inline-flex` (`top: 728.94`, `bottom: 760.94`, `h: 32`) | `top: 870`, `h: 62` | **`+109.06 px`** | **`PASS`** |
| `768×1024` | `753 / 753` | `false` | `inline-flex` (`top: 969.89`, `bottom: 1009.89`, `h: 40`) | Sidebar (left rail) | N/A | **`PASS`** |
| `1440×900` | `1425 / 1425` | `false` | `inline-flex` (`top: 849`, `bottom: 889`, `h: 40`) | Sidebar (left rail) | N/A | **`PASS`** |

**Lifecycle tests (`1440×900` & `390×844`):**
- `Overview → Mars map → Jezero Crater (L3: 90 km / 165 km orbit) → Overview`: **`PASS`** (crisp, non-blank full globe on return).
- `Overview → Terrain explorer → Mission planner → Overview` (2 cycles + `Dark ↔ Light` toggle + `MOLA Relief` + drag): **`PASS`**.

---

## 7. Accessibility Audit

| Area | Status | Evidence / Remaining Gap |
| :--- | :--- | :--- |
| **Banner landmark uniqueness** | **`PASS` (Fixed)** | `MARSIGHT Intelligence` `getByRole('banner').count() === 1` at `1440×900` and `390×844` (down from `2`). |
| **Main / Nav / Heading hierarchy** | **`PASS`** | `1` `header.topbar`, `1` `<nav aria-label="Main navigation">`, `1` `<main>`, `1` `<h1>` (`"MARSIGHT Intelligence"`). |
| **Keyboard `Tab` focus visibility** | **`PASS`** | Visible focus outlines confirmed in Dark & Light modes across nav, `Reconnect`, theme toggle, and `+ New conversation`. |
| **Color-independent status cues** | **`PASS` (Source verified)** | Route coverage distinguishes text + geometry (`Valid`, `NoData ◇`, `OOB ⊗`, `DTM transition ◈`); charts include text labels and ARIA descriptions on sample dots. |
| **Mobile scroll-cue occlusion** | **`PASS`** | Hidden at `<=380px` (`360×800`, `375×812`); **`+36.2 px` clearance** at `390×844` and **`+109.06 px`** at `430×932` verified via Chrome CDP bounding boxes. |
| **Real screen-reader testing (NVDA/VoiceOver)** | **`UNVERIFIED`** | No screen reader installed/run; do **not** claim WCAG AA/AAA certification. |

---

## 8. Reduced-Motion Verification

- **Source review & unit tests:** Verified `prefers-reduced-motion: reduce` guards in `mars-globe.css`, `overview-cinematic.css`, `SpaceCursorField.tsx`, `useScrollChoreography.ts`, and `resolveFlightDuration()` (`0 s` flight / `0 ms` reveal stagger).
- **Live runtime verification (headless Google Chrome `Emulation.setEmulatedMedia`, `1440×900`, zero installs):**

| Property | `no-preference` | `reduce` | Restored `no-preference` |
| :--- | :--- | :--- | :--- |
| `matchMedia('(prefers-reduced-motion: reduce)').matches` | `false` | **`true`** | `false` |
| `.hero-scroll-cue-track i` `animationName` | `mars-cue-drop` | **`none`** | `mars-cue-drop` |
| `.hero-scroll-cue-track i` `top` / `opacity` | `-12px` / `0.917` | **`8px` / `0.7`** | Animated |
| `.overview-progress-line` `display` | `block` | **`none`** | `block` |
| `.cesium-host` `transitionDuration` / `transform` | `0.58s, 0.72s` / `scale(1.028)` | **`0s` / `none`** | — |
| `[data-reveal]` `opacity` / `transform` | `1` / `matrix(1,0,0,1,0,0)` | **`1` / `none`** | — |
| `.space-cursor-glow` `opacity` (after real `mouseMoved`) | **`1`** | **`0`** | **`1`** |

- **Result:** **`PASS`** (verified live in Google Chrome; note built-in `webview_browser` tool lacks `page.emulateMedia()`, so verification used local Chrome CDP directly without installing new packages).

---

## 9. Cross-Browser & Device QA Matrix

| Browser / Device | Installed Locally | Tested in G3-5 | Result | Limitations |
| :--- | :--- | :--- | :--- | :--- |
| **Chromium (built-in webview) & Google Chrome (headless CDP)** | Yes | Yes (`10` viewports, Dark/Light, lifecycle, a11y, exact bounding boxes, runtime `prefers-reduced-motion`) | **`PASS`** | Standalone interactive Chrome profile not separately tested |
| **Microsoft Edge (desktop)** | Yes | Not separately automated | **`UNVERIFIED`** | Standalone browser unverified |
| **Mozilla Firefox** | No | No | **`UNVERIFIED`** | Not installed |
| **Safari / WebKit (macOS/iOS)** | No | No | **`UNVERIFIED`** | Windows host only |
| **Physical iOS / Android devices** | No | No | **`UNVERIFIED`** | Simulated viewports only |

---

## 10. CI Modernization (`.github/workflows/ci.yml`)

| Action | Before | After | Reason |
| :--- | :--- | :--- | :--- |
| `actions/checkout` (3 jobs) | `@v4` (Node 20) | **`@v6`** (Node 24) | Eliminates Node 20 deprecation warnings; stores credentials in `$RUNNER_TEMP`. *(Note: `v7` ESM exists as a future option.)* |
| `actions/setup-python` | `@v5` (Node 20) | **`@v6`** (Node 24) | Eliminates Node 20 deprecation warning; keeps `python-version: "3.12"` & `cache: pip`. |
| `actions/setup-node` | `@v4` (Node 20) | **`@v6`** (Node 24) | Eliminates Node 20 deprecation warning; keeps `node-version: "22"` & `cache: npm`. |

Unchanged: `permissions: contents: read`, `MARSIGHT_CLAUDE_ENABLED: "false"`, all 3 jobs, diff hygiene, and secret scan. *(Not pushed — remote GitHub Actions execution awaits separate release approval.)*

---

## 11. Final Test Results

| Suite | Baseline | Final Post-Fix | Notes |
| :--- | :--- | :--- | :--- |
| **Frontend (`node --test`, 13 files)** | `100` pass, `0` fail, `0` skip | **`101` pass, `0` fail, `0` skip** | `+1` behavioral FOV/lifecycle/banner test |
| **TypeScript (`tsc --noEmit`)** | Exit `0` | **Exit `0`** | Zero type errors |
| **Vite production build** | — | **Exit `0` (`29.47 s`)** | Clean bundle |
| **Backend Python 3.12.10 (`unittest`)** | `116` pass, `1` skip | **`116` pass, `1` skip** | Skip: `Set MARSIGHT_DTM_PATH to verify the real HiRISE DTM` |
| **Diff hygiene (`git diff --check`)** | Exit `0` | **Exit `0`** | Clean *(note harmless LF→CRLF warning on `ci.yml`)* |

---

## 12. Starter Issue Draft Refinement ([`docs/starter-issues.md`](./starter-issues.md))

- **Draft 6 (Updated — authorized):** Corrected relevant files to include [`frontend/src/features/MissionPlanner.tsx`](../frontend/src/features/MissionPlanner.tsx) (`L802`), noted `MarsIntelligenceWorkspace.tsx` does not pass `selectedDtmLine`, and updated Reproduction Step 2 to **Mission Planner briefing copy/download**.
- **Status of all 8 drafts (none published):**
  - `READY FOR FUTURE PUBLICATION`: Drafts **`4`** (cross-browser/mobile QA), **`6`** (refined multi-DTM briefing line), **`7`** (`SolElevationChart` sticky mobile Y-axis). *(Drafts **`1`** [CI Node 24], **`2`** [duplicate `banner`], **`3`** [`360×800` scroll cue], and **`8`** [post-drag `520×900` polar clip] are now **locally implemented in G3-5** and can be retired once G3-5 merges!)*
  - `DEFERRED`: Draft **`5`** (`README.md` freeze).

---

## 13. Contributor Collaboration Readiness

All G3-1 onboarding docs remain intact and aligned with `.github/workflows/ci.yml`, `frontend/package.json`, and `backend/requirements.txt`:
- Start: [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md) (Windows PowerShell + POSIX, zero paid APIs).
- Daily workflow & tests: [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md).
- Rules & scientific integrity: [`CONTRIBUTING.md`](../CONTRIBUTING.md).
- Conduct & security: [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md), [`SECURITY.md`](../SECURITY.md).
- Templates: `.github/ISSUE_TEMPLATE/` (3 forms) + `.github/PULL_REQUEST_TEMPLATE.md`.
- *Honest limitation:* No external first-time contributor has completed the flow yet; G3-1 docs remain local until merged to `main`.

---

## 14. Performance and Resource Review

- **Zero new dependencies** added; zero paid APIs.
- `preRender` frustum dirty check runs 2 integer comparisons per frame (updates only when pixel dimensions actually change).
- All added listeners (`resize`, `orientationchange`) are properly removed in the `useEffect` teardown alongside existing `ResizeObserver`, `IntersectionObserver`, and `visibilitychange` cleanups.
- Single persistent Cesium `Viewer` instance preserved; `shouldRunCesiumRenderLoop()` gating remains intact.

---

## 15. Independent Audit Findings

- **Root causes verified mathematically, not papered over:** Measured `301 px` Mars diameter in `final_step_28.png` matched stale desktop `fov = 57.7°` (`304.4 px` predicted) vs synced `fov = 73.1°` (`226.2 px`).
- **Desktop & Light Mode preserved:** `1920×1080`, `1440×900`, `1280×800` render cleanly with zero black rims, oval halos, or white backdrops.
- **Minor residual observation resolved:** `390×844` `.hero-scroll-cue` bottom-nav overlap (`~5 px`) fixed via mobile `margin-top: 0; padding: 2px 2px`, now yielding **`+36.2 px` clearance** (verified via Chrome CDP bounding boxes).
- **Scorecard accounting reconciled:** Previous chat summary mistakenly wrote `READY (5)` while listing 6 `READY` dimensions. With runtime `prefers-reduced-motion` now verified via Chrome CDP, the reconciled counts are **`READY` (7) + `READY WITH LIMITATIONS` (4) + `NEEDS WORK` (1) = 12 dimensions**.
- **Scientific logic, backend APIs, `render.yaml`, and `README.md` untouched.**

---

## 16. Final G3 Quality & Contributor Scorecard

**Category Totals (12 dimensions):** **`READY`: 7** · **`READY WITH LIMITATIONS`: 4** · **`NEEDS WORK`: 1** · **`DEFERRED`: 0**

| # | Dimension | Status | Evidence / Work Completed | Remaining Gap | Priority |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Responsive stability | **`READY`** | `10/10` viewports unclipped; `scrollWidth === clientWidth`; `+36.2 px` scroll-cue clearance at `390×844` | None blocking | Low |
| 2 | Cesium lifecycle stability | **`READY`** | Sync `isStageNearViewport()`, `preRender` dirty check, 2-cycle L3→Overview QA | Monitor production after eventual deploy | Medium |
| 3 | Accessibility | **`READY WITH LIMITATIONS`** | Unique `banner` (`1`), clear focus rings, non-color cues, scroll-cue overlap fixed | Real screen reader (NVDA/VoiceOver) unverified | Medium |
| 4 | Reduced-motion behaviour | **`READY`** | Source guards + unit tests + **live Chrome CDP emulation** (`no-preference` → `reduce` → restored) | Manual check in Firefox/Safari unverified | Low |
| 5 | Cross-browser verification | **`NEEDS WORK`** | Chromium & headless Chrome CDP verified across 10 viewports | Edge/Firefox/Safari/physical mobile unverified | Medium |
| 6 | Test coverage | **`READY`** | `101/101` FE, `116/117` BE (`1` optional raster skip), `tsc` & build pass | Optional `MARSIGHT_DTM_PATH` real raster skipped | Low |
| 7 | CI modernization | **`READY WITH LIMITATIONS`** | `ci.yml` updated to `checkout@v6`, `setup-python@v6`, `setup-node@v6` | Live GitHub Actions run pending future push | Medium |
| 8 | Contributor onboarding | **`READY WITH LIMITATIONS`** | Complete G3-1 docs verified locally | Pending merge to `main` (`6/8` → `8/8` live) | **High** |
| 9 | Starter issue quality | **`READY`** | Draft 6 fixed; Drafts `1/2/3/8` implemented locally; Draft 5 deferred | Retire implemented drafts upon merge; check labels | Low |
| 10 | Scientific communication | **`READY`** | Fail-closed typing, provenance, non-NASA caveats preserved | Draft 6 code fix still open (`help wanted`) | Low |
| 11 | Security guidance | **`READY WITH LIMITATIONS`** | `SECURITY.md` ready locally; `ci.yml` keeps `contents: read` & secret scan | Merge G3-1; verify GitHub Private Vuln. Reporting toggle | **High** |
| 12 | Maintainability | **`READY`** | Pure testable helper `computeSyncedPerspectiveFov()`; clean diffs; `0` new deps | None significant | Low |

---

## 17. Outstanding Limitations

- Real screen readers (NVDA/VoiceOver) and Edge/Firefox/Safari/physical mobile QA remain unverified.
- CI `v6` actions have not yet executed on GitHub Actions (no push authorized).
- G3-1 through G3-5 remain local and uncommitted on `main`.
- `README.md` freeze remains active (Draft 5 deferred).
- `mars-globe-dark.png` and `mars-globe-light.png` in `docs/assets/` still await post-PR #8 recapture (flagged in G3-4).

---

## 18. Final G3 Readiness Checklist

- [x] Root causes of mobile/post-drag polar clipping and return-from-Map sync fixed & verified across `10/10` viewports.
- [x] Duplicate `banner` landmark (`2 → 1`) and `360×800` scroll-cue overlap resolved.
- [x] `.github/workflows/ci.yml` modernized to Node 24-compatible `v6` actions.
- [x] `docs/starter-issues.md` Draft 6 caller corrected to `frontend/src/features/MissionPlanner.tsx:802`.
- [x] `101/101` frontend, `116/117` backend (`1` skip), `tsc --noEmit`, Vite build, and `git diff --check` green.
- [ ] Separate owner approval to commit/branch/PR G3-1..G3-5 to `main`.
- [ ] Post-merge: upload social preview, verify Private Vulnerability Reporting, retire resolved starter drafts (`1, 2, 3, 8`), recapture Dark/Light globe PNGs.
