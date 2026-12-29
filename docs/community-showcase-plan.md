# MARSIGHT — Technical Showcase, Demo Experience & External Visibility Plan (G3-4)

**Status:** Local preparation only — **no video rendered, nothing published**
**Baseline:** `main` @ `71627bf3963a0f1b096ad52fef507043527cd747`
**Production frontend:** [marsight-platform-web.onrender.com](https://marsight-platform-web.onrender.com/)
**Production API health:** [marsight-platform-api.onrender.com/health](https://marsight-platform-api.onrender.com/health)
**Related community plan:** [`docs/community-launch-plan.md`](./community-launch-plan.md)

> MARSIGHT is an independent, MIT-licensed open-source project developed in connection with the NASA Space Apps Challenge 2026. It is **not** affiliated with, sponsored by, or endorsed by NASA or USGS, and it is **not** a spacecraft control or mission-safety certification system.
>
> This document prepares **Phase G3-4** without duplicating [`docs/community-launch-plan.md`](./community-launch-plan.md), [`docs/architecture.md`](./architecture.md), [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md), or [`docs/starter-issues.md`](./starter-issues.md). All pre-existing G3-1, G3-2, and G3-3 files and frozen `README.md` remain untouched.

---

## 1. Executive Summary

This showcase package turns the verified, deployed MARSIGHT application into a cohesive, technically credible demonstration for open-source developers, GIS/CesiumJS engineers, planetary-science practitioners, and NASA Space Apps reviewers.

**Key G3-4 outcomes:**
- **Live production verified:** Both the Render frontend and API responded cleanly (`status: "ok"`, `version: "0.1.0"`, `ai.enabled: false`, `raster.status: "unconfigured"`).
- **Main narrative & 130-second video package completed:** 6-act storyline, timestamped storyboard, word-for-word narration script, shot list, caption/transcript cues, and free local recording instructions.
- **Honest production tool status:** No local recording/editing binaries (`ffmpeg`, `obs64`, `vlc`, `shotcut`, `kdenlive`, `blender`, `handbrakecli`, `playwright`) were found installed. **No MP4 video file was rendered in G3-4**; complete recording instructions are provided instead.
- **Asset currency audit:** All 6 app screenshots (`1024×640`) and `marsight-social-preview.png` (`1280×640`) were visually inspected. Two older globe captures (`mars-globe-dark.png`, `mars-globe-light.png`) show pre-PR #8 faint limb hairlines and are **marked for replacement** from live production.
- **Full technical article draft completed** for future owner-reviewed publication (not published).

---

## 2. Production Verification (2026-12-29, Read-Only)

### 2.1 Backend API `/health`

Verified via direct `GET https://marsight-platform-api.onrender.com/health` (completed in `31 s`, including Render free-tier wake-up):

| Field | Observed Value |
| :--- | :--- |
| `status` / `service` / `version` | `"ok"` / `"marsight-api"` / `"0.1.0"` |
| `datasets.stac_configured` | `true` (`https://stac.astrogeology.usgs.gov/api`) |
| `datasets.collections` | `mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms` |
| `raster.configured` / `status` | `false` / `"unconfigured"` (`MARSIGHT_DTM_PATH is not set on this host.`) |
| `raster.registered_items` | `["DTEPD_076532_0920_076203_0920_A01"]` *(metadata registration only)* |
| `ai.enabled` / `provider_requests_enabled` / `flag_enabled` | `false` / `false` / `false` *(no paid AI requests permitted)* |
| `ai.model` / `project_cap_usd` | `"claude-haiku-5-5"` / `5` *(inactive while flag is `false`)* |

*(No secret values or credentials were accessed or displayed.)*

### 2.2 Live Frontend Verification (`https://marsight-platform-web.onrender.com/`)

Verified read-only across desktop `1440×900` and mobile `390×844` (host-verified origin `https://marsight-platform-web.onrender.com`, no blocked origins):

| Check | Status | Observed Evidence |
| :--- | :--- | :--- |
| **Overview — Dark Mode (`1440×900`)** | `VERIFIED` | Headline `"Beyond the horizon."`, clean circular Viking Optical (`232 m/px`) globe limb against dark canvas with **no black rim, oval halo, or broken textures**. API badge settled to `API online (697 ms) · STAC ready` (`968 ms` on reload); sidebar `API, STAC & Remote COG online`, `Subsystems active · 03 / 04`, `API connected v0.1.0`. |
| **Overview — Light Mode (`1440×900`)** | `VERIFIED` | Mars blends seamlessly against warm ivory `#e9e2d5` gridded canvas with **no dark hairline or white rectangle backdrop**. |
| **Mars Map (`1440×900`)** | `VERIFIED` | `Jezero Crater`, `Gale Crater`, `South Polar Cap` switch cleanly. `Optical`, `Topographic`, `Thermal`, `Geological` tabs switch cleanly. `L2` (`MOLA + HRSC`, `THEMIS IR`) and manual layers (incl. `THEMIS Night IR`, `CTX Global`, `Overlay USGS SIM 3292 Global Geology (1:20M)`) render. `STAC FOOTPRINTS (15)` (`Point search (±1.5°)`) loaded and drew strip polygons. |
| **Mission Planner (`1440×900`)** | `VERIFIED` | Jezero presets (`Route A · Butler to Bright Angel` 6.61 km, `Route B · Three Forks to Western Rim` 5.65 km), compare button, DTM selector (`Primary` + 2 `Alt` + `Auto-discover`), Mars24 ephemeris (`Ls 42.336°`, `Sol 54386`, `LTST 23:00:12`, `Elev -51.7°`), and 1-sol curve (`12.77 Mars h`, `Mixed diurnal (sampled 288-substep grid)`) all responded live. |
| **Terrain Explorer & Data Catalogue (`1440×900`)** | `VERIFIED` | Both views rendered cleanly (`Analyze the measured surface.`, `Start with the source.`) with zero crashes. |
| **MARSIGHT Intelligence (`1440×900`)** | `VERIFIED` | `EVIDENCE ENGINE · CLAUDE DISABLED` badge, `UNIFIED MISSION CONTEXT · JEZERO CRATER`, and all four briefing actions (`Preview .md`, `Copy .md`, `Download .md`, `Export .json`) visible. |
| **Mobile Overview (`390×844`)** | `VERIFIED (with visual note)` | `html`, `body`, `main` measured `375 px` wide (no horizontal scrollbar); 6-tab bottom bar docked cleanly; `SCROLL TO EXPLORE` visible above bottom nav. **Observed visual limitation:** at `390×844` (`ORBIT 4,483 KM`, short `~242 px` canvas), the **top and bottom poles of Mars are slightly clipped flat**. Capture demo video on **desktop `1440×900` / `1920×1080`**, and note this mobile framing caveat honestly. *(Also observed one transient unpainted canvas briefly on returning from Map `L2` to Overview at `390×844`.)* |
| **Console / Same-Origin Network** | `VERIFIED` | Zero console errors; zero same-origin HTTP `>=400` responses. |
| **Exact `scrollWidth <= clientWidth` JS read** | `UNVERIFIED` | `page.evaluate` disabled in browser sandbox; checked via element `boundingBox()` and screenshot inspection instead. |
| **Cross-origin HTTP status table** | `UNVERIFIED` | Sandbox request list omits cross-origin entries; live UI responses confirmed API, STAC, and Mars24 calls succeeded. |

---

## 3. Technical Showcase Capability Audit

| Capability | Implemented Where | What Users See | Why It Matters | Data / Model Basis | Key Limitations to Disclose | Showcase Suitability |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **A. 3D Mars Visualization** | `frontend/src/features/MarsGlobe.tsx`, `marsVisualConfig.ts`, `marsBasemaps.ts` | Dual-theme Mars 2000 ellipsoid globe, progressive L1–L4 imagery, Dark/Light switching, interactive camera | Clean, responsive planetary context without fake halos or opaque limb rims | Historical NASA Mars Trek WMTS/XYZ tiles (Viking VIS, MOLA, HRSC, THEMIS Day/Night IR, CTX); **illustrative** lighting & ground atmosphere | Not live spacecraft imagery; Murray Lab CTX uncontrolled (~tens-of-metres offset vs SOCET); `SkyAtmosphere.show = false` workaround; mobile `390×844` & post-drag `520×900` polar clip | **Primary (Act 1 & 2)** |
| **B. Route Coverage Intelligence** | `backend/science_api/route_evaluation.py`, `frontend/src/features/MissionPlanner.tsx`, `routeCoverageGeometry.ts` | Geodesic waypoints, per-leg valid vs NoData vs OOB spans, STAC footprint overlap vs valid pixels, DTM transitions | Core differentiator: prevents treating bounding boxes as valid terrain | Live USGS STAC discovery + bounded remote COG reads (max 2 COGs/route) + Vincenty Mars 2000 geodesy | Centerline sampling only (not continuous corridor); 95%/75% selection thresholds are software policy, not accuracy guarantees; cross-DTM totals suppressed | **Primary (Act 3)** |
| **C. Science Target Intelligence** | `frontend/src/features/ScienceTargetInspector.tsx`, `scienceTargetIntelligence.ts`, `shared/marsRegions.ts` | 12 curated targets, fail-closed DTM/optical/unknown STAC tags, truncation notices, SIM 3292 point identify | Separates in-platform observations from external literature references & missing data | Live STAC containment + USGS SIM 3292 (`1:20M`) + curated reference profiles | SIM 3292 is regional context, never local hazard clearance; unverified dates flagged; optical mosaic layers not indexed in STAC discovery | **Primary (Act 4)** |
| **D. Environmental Context (Mars24)** | `backend/science_api/mars_ephemeris.py`, `frontend/src/features/SolElevationChart.tsx`, `solCurveFormatting.ts` | `Ls`, season, `Sol`, `MST/LMST/LTST`, solar elevation/azimuth, 288-substep 1-sol elevation curve + grazing heuristic | Gives deterministic solar context with explicit sampling limitations | **Model-derived:** NASA GISS Mars24 AM2000 (2015-rev), unobstructed ellipsoid | Not live weather or sensor telemetry; no terrain shadowing; Earth–Mars distance & one-way light time **unavailable** | **Primary (Act 5)** |
| **E. Terrain Analysis (COG)** | `backend/science_api/terrain_processing.py`, `frontend/src/features/TerrainExplorer.tsx` | Elevation transect profile (`cog-profile-between`), Horn 3×3 slope/aspect/hillshade, explicit NoData breaks | Samples real elevation pixels on demand without multi-GB downloads | Remote USGS COG range reads (historical MRO HiRISE/CTX DTMs) | Local `MARSIGHT_DTM_PATH` unconfigured on hosted API; vertical datum unconfirmed in some headers (assumed aeroid convention) | **Secondary (quick cutaway / article)** |
| **F. Unified Mission Briefing** | `frontend/src/features/missionBriefing.ts`, `MarsIntelligenceWorkspace.tsx` | `UNIFIED MISSION CONTEXT`, evidence-completeness pills, `Preview .md` / `Copy .md` / `Download .md` / `Export .json`, `CLAUDE DISABLED` badge | Reproducible, deterministic export that explicitly lists unavailable capabilities | Aggregates existing route, geology, ephemeris & target state (no invented values) | Draft 6 caveat: `MissionPlanner.tsx:802` `getBriefingDtmLine()` lists only 1 DTM on multi-DTM routes | **Secondary (Act 6 brief glimpse)** |

---

## 4. Selected Demonstration Narrative

**Working title:** *"MARSIGHT — Planning and Understanding Exploration on Mars"*
**Target duration:** **130 seconds (`02:10`)** — calm, technical, unhurried.

- **Act 1 — Introduction (`00:00–00:12`):** Establish Mars and MARSIGHT as an independent, open-source exploration planning and visualization platform (*not affiliated with NASA*).
- **Act 2 — Explore (`00:12–00:30`):** Interactive Mars 2000 ellipsoid globe in Dark and Light themes, layer switching across Mars Trek optical/topographic/thermal mosaics and SIM 3292 geology.
- **Act 3 — Plan (`00:30–00:58`):** Mission Planner route workflow over Jezero Crater (`Route B · Three Forks to Western Rim`), showing why **STAC footprint overlap ≠ valid sampled pixels**, NoData gaps, out-of-coverage spans, and cross-DTM non-comparability.
- **Act 4 — Investigate (`00:58–01:18`):** Open `ScienceTargetInspector` on `Three Forks Delta Front` — show fail-closed STAC product typing, explicit truncation (`12/36`, `12/121`), and provenance vs. literature claims.
- **Act 5 — Understand (`01:18–01:38`):** Compute Mars24 ephemeris and 1-sol solar elevation curve, highlighting that outputs are **deterministic model calculations**, not live Mars weather or terrain-shadow observations.
- **Act 6 — Open Source & Close (`01:38–02:10`):** Show `MARSIGHT Intelligence` (`EVIDENCE ENGINE · CLAUDE DISABLED`), real architecture stack (`React · TypeScript · CesiumJS · FastAPI · Python · USGS STAC · COGs`), key limitations, repository link, and independent-project closing frame.

---

## 5. Detailed Video Storyboard (`00:00–02:10`, 16:9 `1920×1080`)

*No copyrighted music, stock footage, or NASA logo marks. Original screen capture + original voiceover (or clean captions with no music if audio licensing is uncertain).*

| Timestamp | Scene | Screen Content | Camera / Interaction | Narration (Cue Summary) | On-Screen Text (Minimal) | Transition | Technical Verification Requirement |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `00:00–00:12` | **1. Opening** | Live production Overview (`1920×1080` or `1440×900` Dark Mode), `"Beyond the horizon."` + Mars globe centered | Gentle slow drag-rotate on Mars globe (~15°) | Introduce MARSIGHT & independent open-source disclaimer | `MARSIGHT` · `Independent open-source project · Not affiliated with NASA` | Clean fade-in (`0.6 s`) | API badge online; zero black limb rim or halo |
| `00:12–00:30` | **2. Explore** | Toggle Dark → Light Mode on Overview, then click `Mars map` and switch `Optical` → `Topographic` → `Thermal` | Slow theme toggle; click 2–3 tabs smoothly, pause `2 s` per layer | Show Mars 2000 ellipsoid & historical Mars Trek layers + seamless Light canvas | `Mars 2000 Ellipsoid · Historical Mars Trek Mosaics` | Smooth cross-dissolve (`0.4 s`) | Light `#e9e2d5` canvas has zero dark hairline/white box |
| `00:30–00:58` | **3. Plan** | `Mission planner` → `Jezero Crater` → load Route B → evaluate (pre-warmed API so no 30 s wait in capture) → click `View on globe` | Scroll gently to legend & coverage breakdown (`valid`, `NoData`, `OOB`, `STAC footprint`) | Explain why bounding polygon ≠ valid terrain pixels; explain cross-DTM guard | `STAC Footprint ≠ Valid Raster Pixels` · `NoData & OOB shown explicitly` | Cut on button click (`0.2 s`) | Show real backend evaluation output; no fake rows |
| `00:58–01:18` | **4. Investigate** | Open `Three Forks Delta Front` in `ScienceTargetInspector` | Hold on Section A & B showing `MATCHED`, `STAC: PARTIAL`, truncation counts, and nearby STAC list | Explain fail-closed classification (`dtm` / `optical_observation` / `unknown`) & provenance | `Fail-Closed STAC Typing · Truncation Disclosed` | Gentle cross-fade (`0.3 s`) | Confirm live STAC truncation badge visible |
| `01:18–01:38` | **5. Understand** | `Mission planner` → Mars24 panel with computed `Ls`, `Sol`, `LTST` and `1-Sol Solar Elevation Curve` | Hover cursor briefly along curve (`~06h → 12h → 18h` LMST) | Explain deterministic Mars24 model vs live telemetry; disclose unavailable light time | `Model-Derived (NASA GISS Mars24) · Not Live Weather` | Cross-fade (`0.3 s`) | Hover readout legible; disclaimer line visible |
| `01:38–01:55` | **6a. Open Source** | `MARSIGHT Intelligence` showing `EVIDENCE ENGINE · CLAUDE DISABLED` + quick static architecture card (`React 19 · TypeScript · CesiumJS 1.130 · FastAPI · Python 3.12 · USGS STAC · COGs`) | Hold cleanly on Workspace, fade to clean typography stack card | Name the real stack, zero-cost AI-off default, and contributor docs | `MIT License · Zero Paid APIs Required · CLAUDE DISABLED` | Cross-fade (`0.5 s`) | Confirm `CLAUDE DISABLED` badge visible |
| `01:55–02:10` | **6b. Closing** | Clean dark frame matching `marsight-social-preview.png` visual style (dark charcoal/navy, copper-orange & cyan accents) | Static hold (`15 s` total incl. `1.5 s` fade out) | Mention known limits honestly and invite developers/researchers to explore repo | `github.com/lokeshLmp/MARSIGHT-Platform` · `marsight-platform-web.onrender.com` · `Not affiliated with NASA or USGS` | Slow fade-out (`1.5 s`) | URLs spelled accurately; zero star solicitation |

---

## 6. Full Narration Script (~285 words · ~125–130 s at calm ~135 wpm)

> **[00:00–00:12 — Opening]**
> Exploring Mars starts with public orbital data — imagery, elevation models, geological maps, and solar geometry. MARSIGHT is an independent, MIT-licensed open-source web platform built to bring those sources together without hiding their limits. It is not affiliated with or endorsed by NASA or USGS.
>
> **[00:12–00:30 — Explore]**
> The core workspace runs on CesiumJS using the Mars 2000 ellipsoid, with both Dark and Light themes designed to isolate the planet cleanly. Users can move across historical NASA Mars Trek mosaics — Viking optical, MOLA relief, THEMIS infrared, and bounded landing-site imagery — while seeing each layer's resolution and coverage notes.
>
> **[00:30–00:58 — Plan]**
> In the Mission Planner, routes are evaluated against live USGS Astrogeology STAC discovery and bounded remote Cloud Optimized GeoTIFF reads. Crucially, MARSIGHT separates a dataset's bounding footprint from actual valid elevation pixels. Along a traverse, valid samples, NoData gaps, out-of-coverage spans, and DTM transitions are all displayed distinctly — because missing terrain data is never proof of safe ground.
>
> **[00:58–01:18 — Investigate]**
> Selecting a science target opens its evidence inspector. Products are classified fail-closed: an item counts as a DTM only when metadata explicitly confirms elevation assets. Truncated searches and literature references stay separated from directly observed in-platform facts.
>
> **[01:18–01:38 — Understand]**
> For lighting context, MARSIGHT computes deterministic solar longitude, local solar times, and one-sol elevation curves using NASA GISS Mars24 equations on an unobstructed ellipsoid. These values are clearly labeled as model-derived — not live weather telemetry or terrain-shadow measurements.
>
> **[01:38–02:10 — Open Source & Close]**
> Under the hood, MARSIGHT pairs React, TypeScript, and CesiumJS with a FastAPI and Rasterio backend. Optional AI features stay disabled by default, so everything runs with zero paid APIs. Current limits — including free-tier wake latency and pending cross-browser testing — are documented openly. Explore the live app or repository at `github.com/lokeshLmp/MARSIGHT-Platform`.

---

## 7. Recording Shot List

| Shot # | View & Viewport | Prep State Before Recording | Action During Take | Target Clip |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Overview · Dark · `1920×1080` (100% zoom, bookmarks bar hidden) | API pre-warmed (`API online`) | Slow 15° globe drag, steady finish | `14 s` (trim to `12 s`) |
| 2 | Overview · Dark → Light | Same frame as Shot 1 | Click `Light`, wait `3 s` | `8 s` |
| 3 | Mars Map · Jezero · `1920×1080` | Basemap tiles fully loaded | Click `Topographic`, pause `2 s`; click `Thermal`, pause `2 s` | `14 s` |
| 4 | Mission Planner · Jezero Route B | Pre-loaded & pre-evaluated (so no wake delay) | Scroll slowly over per-leg coverage breakdown; click `View on globe` | `32 s` (trim to `28 s`) |
| 5 | Science Target Inspector · `Three Forks Delta Front` | `Query / refresh live evidence` completed | Hold `5 s`, slight scroll to show truncation & nearby STAC list | `24 s` (trim to `20 s`) |
| 6 | Mission Planner · Mars24 + 1-Sol Curve | Ephemeris & curve computed | Move cursor smoothly across 3 sample points on the curve | `24 s` (trim to `20 s`) |
| 7 | `MARSIGHT Intelligence` | Confirm `CLAUDE DISABLED` badge visible | Hold cleanly (`8 s`); use clean closing title card in edit | `12 s` (trim to `10 s`) |
| 8 | Closing title card (exported PNG/slide) | Dark charcoal `#0d131a` matching social preview | Static `15 s` with fade-out | `15 s` |

*Do **not** record the `390×844` mobile view in the main demo until the slight top/bottom polar clip observed on live production is fixed. Avoid browser chrome containing personal bookmarks, emails, or open tabs.*

---

## 8. Video Production Method & Local Tool Audit

### 8.1 Installed Local Tool Audit (2026-12-29, Zero Installs Performed)

| Tool | Status |
| :--- | :--- |
| `ffmpeg` / `ffprobe` | `NOT_FOUND` |
| `obs64` / `obs` (incl. `Program Files\obs-studio`) | `NOT_FOUND` |
| `vlc`, `shotcut`, `kdenlive`, `blender`, `handbrakecli` | `NOT_FOUND` |
| `playwright` (CLI) | `NOT_FOUND` |
| `python` (`3.12`), `node` | `FOUND` |
| Windows Game Bar (`HKCU\...\GameDVR`) | `PRESENT` *(built-in OS capture; `AppCaptureEnabled` unset/default)* |

**Explicit production status:** **NO video file (`.mp4`/`.webm`) was rendered in G3-4.** Automated editing/encoding without installing tools is not available in this environment. Below is the complete zero-cost manual production workflow.

### 8.2 Zero-Cost Recording & Editing Instructions

- **Option A — Zero-install capture (Windows built-in):**
  1. Open Chrome/Edge to `https://marsight-platform-web.onrender.com/` at `1920×1080` (full screen `F11` hides browser tabs/bookmarks).
  2. Pre-warm the backend API (`API online`) and run Route B / STAC / Mars24 once before pressing record.
  3. Press `Win+Alt+R` (Xbox Game Bar) to record each shot or one continuous take (captures `1080p` H.264 `.mp4` locally into `Videos\Captures`).
  4. Trim/assemble clips in **Windows Clipchamp** (built into Windows 11, free tier exports `1080p` MP4 without watermark) or record cleanly in one steady run.
- **Option B — Higher control (optional free manual install by owner later):**
  - **OBS Studio** (free, open source, GPL) for lossless/clean `1920×1080 @ 30 fps` scene switching + **DaVinci Resolve Free** or **Shotcut** (free, GPL) for cuts, subtle cross-dissolves, burned-in captions, and audio normalization.
- **Recommended Export Settings:**
  - Container: `.mp4` (H.264 `yuv420p` for universal web/GitHub/LinkedIn playback)
  - Resolution / Frame rate: `1920×1080`, `30 fps` (avoid `60 fps` — CesiumJS static pauses gain nothing and double file size)
  - Video bitrate: `6–10 Mbps` VBR (crisp UI text & fine gridlines)
  - Audio (if narrated): AAC `192 kbps`, `48 kHz`, mono or stereo, normalized to `-16 LUFS` (or **silent + captions** if no clean mic environment)
  - Music: **None recommended** unless using a verified CC0 / original track with attribution saved in the repo.
- **Final Output QA Checklist:** Verify no typos, no personal tabs/notifications, no black bars, legible text at `720p`, accurate Mars24 disclaimer, and exact `.srt` / `.vtt` sync.

---

## 9. Showcase Asset Inventory & Visual Currency Audit

Every existing asset in `docs/assets/` was visually inspected directly via `read_file` and measured via `System.Drawing.Image`:

| File | Dimensions / Size | Visual Check vs. Live Production (`2026-12-29`) | Role Recommendation | Currency Status |
| :--- | :--- | :--- | :--- | :--- |
| [`docs/assets/marsight-social-preview.png`](./assets/marsight-social-preview.png) | `1280×640` / `623,973` B | Razor-sharp, non-NASA disclaimer (`Independent open-source project · Not affiliated with NASA`), stack `CesiumJS · React · FastAPI · USGS STAC / COG`, no obsolete claims | **GitHub Social Preview / Closing Card Reference** | **`CURRENT — READY TO UPLOAD`** |
| [`docs/assets/mars-globe-dark.png`](./assets/mars-globe-dark.png) | `1024×640` / `326,889` B | Shows **Mars Map** (not Overview hero) AND **retains a faint dark outer limb ring** (captured pre-PR #8) | Recapture Overview + Map Dark Mode (`1440×900` / `1920×1080`) | **`MARK FOR REPLACEMENT`** |
| [`docs/assets/mars-globe-light.png`](./assets/mars-globe-light.png) | `1024×640` / `456,786` B | Shows **Mars Map** AND **retains a thin dark rim** around the planet limb against `#e9e2d5` (pre-PR #8) | **Best Light-Theme concept**, recapture post-PR #8 | **`MARK FOR REPLACEMENT`** |
| [`docs/assets/jezero-route-b-coverage.png`](./assets/jezero-route-b-coverage.png) | `1024×640` / `472,790` B | Crisp & scientifically accurate: `29/50 (58.0%)` valid, `4` NoData, `17` OOB, single DTM `DTEEC_002387_1985_003798_1985_A01`, Leg 1 `58.0%` vs `100.0%`, Leg 2 `58.0%` vs `25.0%` | **Strongest Route Coverage & Technical Image** | **`CURRENT`** |
| [`docs/assets/science-target-inspector.png`](./assets/science-target-inspector.png) | `1024×640` / `178,806` B | Shows `Three Forks Delta Front`, `STAC: PARTIAL`, truncation (`12/36`, `12/121`), `MATCHED` DTM, nearby STAC items; Card A has whitespace below metadata (pre-masonry polish) | **Strong Scientific Evidence Image** (optional recapture for fuller masonry framing) | **`CURRENT (optional polish recapture)`** |
| [`docs/assets/sol-elevation-curve.png`](./assets/sol-elevation-curve.png) | `1024×640` / `189,253` B | Razor-sharp `1-Sol Solar Elevation Curve`, `12.75 Mars h`, `288 substeps`, full sampling limitation note | **Strongest Model-Derived Science Image** | **`CURRENT`** |
| [`docs/assets/terrain-explorer-profile.png`](./assets/terrain-explorer-profile.png) | `1024×640` / `177,506` B | Crisp `128/128` nearest-pixel transect (`-2440.70 m` to `-2419.46 m`, `1341.0 m`), explicit vertical ref caveat, AND visible `DISABLED BY PROJECT CONFIGURATION` AI panel | **Strongest Technical Pipeline & Cost-Safety Image** | **`CURRENT`** |

**Top picks today:**
- **Strongest opening image (once recaptured):** Live post-PR #8 Dark Overview globe (`"Beyond the horizon."`, clean limb). Until recaptured, use `marsight-social-preview.png` as lead card.
- **Strongest technical image:** `jezero-route-b-coverage.png` (runner-up: `terrain-explorer-profile.png`).
- **Strongest scientific-evidence image:** `science-target-inspector.png` & `sol-elevation-curve.png`.
- **Best Light-theme image:** Recapture live Light Overview/Map post-PR #8 into `docs/assets/showcase/` before featuring externally.
- **Best route coverage image:** `jezero-route-b-coverage.png`.

*(No new screenshots were stored in `docs/assets/showcase/` during G3-4 because the browser subagent cannot write PNGs into the repository folder without altering user workflow; record fresh captures directly into `docs/assets/showcase/` when ready.)*

---

## 10. Technical Article Draft (Prepared — Not Published)

**Working title:** *Building an Interactive Mars Exploration Planning Platform with CesiumJS, React and Scientific Terrain Data*
**Suggested tags:** `opensource`, `cesiumjs`, `geospatial`, `python`, `typescript`
**AI disclosure note:** Write/edit the final published version in your own voice; per Dev.to guidelines, disclose any AI assistance and keep the post strictly educational rather than promotional.

---

### Draft Body

#### Why Planetary Mission-Planning Visualization Is Hard
Most web-based Mars demos stop at wrapping a global texture around a sphere. Once you try to ask practical exploration questions — *is there actually elevation data under this traverse?*, *which DTM produced this slope?*, *is that sunlight angle a measurement or a calculation?* — the visual simplicity breaks down. Planetary datasets span incompatible projections, uncontrolled versus SOCET-controlled products, sparse HiRISE footprints, and real NoData voids inside otherwise valid bounding polygons.

I built **MARSIGHT** (MIT license, developed alongside the NASA Space Apps Challenge 2026 — independent, not affiliated with NASA or USGS) to explore how a browser-based planetary tool can stay interactive *without* hiding missing evidence.

#### Why CesiumJS, and Two Rendering Lessons on Mars
MARSIGHT uses **CesiumJS 1.130** directly on the **Mars 2000 ellipsoid** (`3,396,190 × 3,396,190 × 3,376,200 m`) inside a lazy-loaded React 19 + TypeScript + Vite 6 shell. Two practical rendering pitfalls came up quickly:

1. **Planetary limb isolation in dual themes:** On CesiumJS 1.130, the default outer `SkyAtmosphere` produced a dark grazing rim around Mars on both dark and light backdrops. Disabling outer `SkyAtmosphere` (`show = false`) while preserving restrained ground lighting fixed the rim, and pairing `premultipliedAlpha: false` with a straight-alpha clear color matched to our Light canvas (`Color.fromBytes(233, 226, 213, 0)` on `#e9e2d5`) eliminated a 1 px dark MSAA edge hairline.
2. **Render-loop gating:** Running a continuous WebGL render loop inside inactive workspace tabs wastes GPU cycles. Gating `useDefaultRenderLoop` via `shouldRunCesiumRenderLoop()` (`mounted && active && documentVisible && inViewport`) pauses rendering cleanly when users switch to Terrain Explorer or Mission Planner.

#### STAC Discovery & Remote COG Sampling (No Multi-GB Downloads)
The FastAPI backend (Python 3.12, NumPy, Rasterio, HTTPX) connects live to the **USGS Astrogeology STAC API** (`mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms`, and optional observation collections). Rather than downloading multi-gigabyte HiRISE GeoTIFFs onto a small free-tier host, MARSIGHT executes bounded **remote Cloud Optimized GeoTIFF (COG)** range reads for windows, Horn 3×3 slope/aspect/hillshade derivatives, and nearest-pixel elevation profiles (`GET /api/v1/dtm/.../cog-profile-between`).

#### Fail-Closed Product Classification
A subtle failure mode we caught during review was *fail-open* classification: treating `has_dtm_asset !== false && product_kind !== 'optical_observation'` as a DTM. Missing or conflicting metadata silently showed up as confirmed elevation coverage. Standardizing every surface (catalogue, inspector, globe footprints) on a single fail-closed classifier fixed it:

- `dtm` requires **both** `has_dtm_asset === true` **and** `product_kind === 'dtm'`.
- `optical_observation` requires `product_kind === 'optical_observation'` **and** `has_dtm_asset !== true`.
- Everything missing, empty, or conflicting stays **`unknown`**.

#### Separating Footprint Overlap from Valid Terrain Coverage
In `docs/assets/jezero-route-b-coverage.png`, a Jezero Crater traverse evaluated against `DTEEC_002387_1985_003798_1985_A01` shows `29/50 (58.0%)` valid sampled pixels, `4` NoData samples, and `17` out-of-coverage samples. On Leg 2 specifically, STAC footprint overlap is `58.0%`, while valid sampled pixels are only `25.0%`. Displaying bounding-box overlap alone would hide real gaps.

When auto-discovery crosses multiple independently controlled DTMs (capped at 2 distinct remote COGs per route), MARSIGHT surfaces `Multiple DTMs (N)` and suppresses route-wide elevation/effort totals rather than blending incompatible vertical references. Deterministic selection policies (95% whole-route HiRISE coherence, 75% per-leg fallback) are disclosed as software rules, not scientific accuracy guarantees.

#### Provenance, SIM 3292, and Mars24 Solar Context
- **Geology:** USGS **SIM 3292** (`1:20,000,000`) provides generalized regional context via point identify — explicitly labeled *not* a local hazard assessment.
- **Solar & seasonal geometry:** Deterministic **NASA GISS Mars24 AM2000 (2015-rev)** calculations supply `Ls`, season, `Sol`, `MST/LMST/LTST`, and 288-substep 1-sol elevation curves on an unobstructed ellipsoid. Earth–Mars distance, one-way light time, live weather, and terrain shadowing remain explicitly unavailable.
- **Zero-cost AI boundary:** Optional LLM integration stays disabled by default (`MARSIGHT_CLAUDE_ENABLED=false`) so every core feature runs without paid APIs.

#### Current Limitations & Next Directions
- Hosted on a Render free tier (cold-start wake latency ~30–60 s on idle API hits); `MARSIGHT_DTM_PATH` is unconfigured (`raster.status: "unconfigured"`).
- Cross-browser and physical mobile QA outside Chromium is pending; slight polar clipping on the `390×844` mobile Overview globe and post-drag `520×900` resize remains an open issue.
- `MissionPlanner.tsx`'s briefing helper (`getBriefingDtmLine()`) currently prints only the primary DTM on multi-DTM routes (tracked locally in `docs/starter-issues.md`).
- No live rover telemetry, CRISM spectral cubes, or spacecraft control features exist or are claimed.

Future work focuses on fixing those mobile/briefing polish issues, completing multi-browser QA, and improving compact visual communication of partial coverage and uncertainty.

Live app: [marsight-platform-web.onrender.com](https://marsight-platform-web.onrender.com/) · Source: [github.com/lokeshLmp/MARSIGHT-Platform](https://github.com/lokeshLmp/MARSIGHT-Platform)

---

## 11. External Showcase Strategy (Building on G3-3)

See [`docs/community-launch-plan.md`](./community-launch-plan.md) Section 6–7 for full rules verification and ready-to-send outreach copy. Summary mapping of **where the demo video and article fit best**:

| Role | Best Venue | Content Format | Required Assets | Pre-Showcasing Participation | Primary Risk / Dependency |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Best first technical showcase** | **Cesium Community Forum** (`community.cesium.com`) | `[Showcase]` post + embedded 130 s video/GIF + live demo | Recaptured post-PR #8 Dark/Light PNGs + `jezero-route-b-coverage.png` | Low (tag `[Showcase]` cleanly) | Merge G3-1 docs first; recapture clean limb PNGs |
| **2. Best planetary-science audience** | **OpenPlanetary Discourse** (`forum.openplanetary.org`) | Technical intro seeking critique (`Tools and Web Services`) | `jezero-route-b-coverage.png`, `sol-elevation-curve.png`, `science-target-inspector.png` | Recommended (respect CoC) | High scientific scrutiny — keep every caveat visible |
| **3. Best geospatial dev audience** | **CNG / STAC community** (`cloudnativegeo.org`, `stacspec.org`) | Concise STAC/COG pattern share in `#stac` / Discourse | `jezero-route-b-coverage.png` + `terrain-explorer-profile.png` | **Yes — participate first** | Do not drop links cold; no `stac-utils/awesome-stac` repo assumed |
| **4. Best long-form technical article** | **Dev.to** (`dev.to`) | Full technical article (Section 10 draft, human-edited) | Architecture diagram + 3–4 current PNGs + video link | Optional (account + AI disclosure if used) | Pure promo gets flagged; keep tutorial-first |
| **5. Best professional visibility** | **LinkedIn** | Concise post + 130 s native video upload (with captions!) | Captioned `1080p` MP4 or recaptured globe + coverage carousel | Low (own network) | Avoid buzzwords / hype / star solicitation |
| **Conditional** | **Hacker News `Show HN`** | Direct live link + backstory comment | No login wall; cold-start note in first comment | Be online to reply for hours | Render free-tier wake delay during spike; zero vote soliciting |
| **Avoid for showcases** | **`r/planetaryscience`**, **`r/space`** | Do **not** post promotional showcases | — | — | Explicit self-promotion ban (`r/planetaryscience` Rule 3) |

---

## 12. Social Preview Audit

- **Asset:** [`docs/assets/marsight-social-preview.png`](./assets/marsight-social-preview.png)
- **Dimensions / File size:** `1280×640` px (exact GitHub 2:1 social preview ratio), `623,973` bytes (`< 1 MB` GitHub limit).
- **Text & branding check:** Reads `"MARSIGHT"`, `"AN INTEGRATED MARS EXPLORATION PLANNING SYSTEM"`, `"Explore Mars. Understand the evidence. Plan with scientific context."`, `"Independent open-source project · Not affiliated with NASA"`, `"CesiumJS · React · FastAPI · USGS STAC / COG"`.
- **Palette consistency:** Matches deep-space charcoal/navy, copper-orange, and restrained cyan identity.
- **Obsolescence / endorsement check:** Zero obsolete feature claims; zero NASA logos or endorsement implication.
- **Status:** **`READY TO UPLOAD`** *(no competing second preview needed; manual upload only by owner via GitHub Settings → Social preview)*.

---

## 13. Demonstration Accessibility & Caption Plan

- **Transcript:** Section 6 provides the complete spoken transcript for screen readers, LinkedIn/YouTube alt-text, and blog embeds.
- **Caption file cue outline (`.srt` / `.vtt` ready once footage is cut):**
  - `00:00:00,000 --> 00:00:12,000` — *"MARSIGHT is an independent, MIT-licensed Mars exploration platform. Not affiliated with NASA or USGS."*
  - `00:00:12,000 --> 00:00:30,000` — *"Built with CesiumJS on the Mars 2000 ellipsoid, with Dark and Light themes and historical Mars Trek mosaics."*
  - `00:00:30,000 --> 00:00:58,000` — *"Routes distinguish STAC footprint overlap from valid pixels, NoData gaps, out-of-coverage spans, and DTM transitions."*
  - `00:00:58,000 --> 00:01:18,000` — *"Products are classified fail-closed (DTM, optical, or unknown), with truncation and literature separated from observations."*
  - `00:01:18,000 --> 00:01:38,000` — *"Mars24 solar times and 1-sol elevation curves are deterministic model calculations — not live weather telemetry."*
  - `00:01:38,000 --> 00:02:10,000` — *"React, TypeScript, CesiumJS, FastAPI, STAC, and COGs. AI disabled by default. Explore at github.com/lokeshLmp/MARSIGHT-Platform."*
- **Visual readability:** Keep on-screen text `>= 36 px` at `1080p`, high contrast (`#e6edf3` on dark / `#1b222c` on light), minimum `2.5–3 s` hold per label, transitions `<= 0.6 s` without flashing.
- **Non-color-only encoding:** Point out text labels & symbols in route legend (`Valid`, `NoData`, `OOB`, `DTM transition`) alongside colors.
- **Keyboard note:** `SolElevationChart` dots are keyboard-focusable (`tabIndex={0}`); keep captions accurate — do **not** claim formal WCAG AA/AAA certification without a dedicated audit.

---

## 14. Scientific Integrity Checklist (Apply to Final Recorded Cut & Post)

- [ ] Clearly distinguishes **historical observations** (Mars Trek, HiRISE/CTX DTMs, THEMIS), **live queries** (USGS STAC, remote COG range reads, SIM 3292 identify), **model-derived estimates** (Mars24, flat-geodesic EVA baseline), **illustrative rendering** (ground atmosphere/lighting), **static references** (SIM 3292 `1:20M` scale, supplied South Polar summary), and **unavailable information** (live weather, dust opacity, Earth–Mars distance/light time, rover telemetry).
- [ ] Never implies live spacecraft imagery or rover/orbiter control.
- [ ] Never implies every terrain pixel is valid or missing data proves safe terrain.
- [ ] Never describes a route as certified safe for a real rover/crew.
- [ ] Never implies NASA or USGS affiliation/endorsement.
- [ ] Never cites fabricated benchmarks, accuracy scores, or test results.

---

## 15. Production Readiness Scorecard

| Area | Status | Evidence / Gap |
| :--- | :--- | :--- |
| Live production web & API | `READY` | Both live (`200`, `ai.enabled: false`, STAC/Mars24 working; `31 s` wake noted) |
| Narrative, storyboard, script, shot list | `READY` | Complete 130 s package grounded in verified features |
| Rendered `.mp4` video | `DEFERRED` | Local machine lacks `ffmpeg` / `obs64` / editor; Windows Game Bar + Clipchamp workflow documented |
| Showcase screenshots (`docs/assets/`) | `READY WITH LIMITATIONS` | 4 current + 1 upload-ready social preview; `mars-globe-dark.png` & `light.png` marked for post-PR #8 recapture |
| Technical article draft | `READY` | Full draft in Section 10, zero fake metrics, ready for owner voice edit |
| External showcase strategy | `READY` | Prioritized venues aligned with G3-3 verified rules |
| Captions & accessibility plan | `READY WITH LIMITATIONS` | Transcript + `.srt` cues prepared; final sync awaits rendered video |
| Mobile `390×844` globe framing | `NEEDS WORK` *(outside G3-4 scope)* | Slight polar clip observed live — record desktop only until fixed |

---

## 16. Outstanding Dependencies

1. **Merge G3-1 docs to `main`** (`CONTRIBUTING.md`, `docs/architecture.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `docs/DEVELOPMENT.md`, `docs/GETTING_STARTED.md`) before external showcasing.
2. **Recapture `mars-globe-dark.png` and `mars-globe-light.png`** from post-PR #8 live production into `docs/assets/showcase/` (removing the outdated pre-PR #8 faint limb hairline).
3. **Record & edit the 130 s `.mp4` + generate synced `.srt`/`.vtt`** locally using Windows Game Bar + Clipchamp (or optional OBS Studio / Shotcut installed manually by owner).
4. **Upload `docs/assets/marsight-social-preview.png`** manually in GitHub Settings → Social preview.
5. **Fix minor existing issues in separate PRs (if prioritized):** mobile `390×844` & post-drag `520×900` polar clipping, `MissionPlanner.tsx:802` Draft 6 multi-DTM briefing line, `360×800` scroll cue overlap, duplicate `banner` ARIA landmark.
6. **`README.md` freeze:** remains in effect until project completion.

---

## 17. Publication Approval Checklist

- [ ] Owner reviews & approves this plan (`docs/community-showcase-plan.md`).
- [ ] G3-1 documentation merged to `main` (`8/8` Community Standards live).
- [ ] Fresh post-PR #8 Dark/Light screenshots captured before external posts.
- [ ] Rendered video reviewed for typos, audio levels, captions, pacing, and non-NASA disclaimer.
- [ ] Article edited in owner's own voice (with AI disclosure if applicable on Dev.to).
- [ ] Owner explicitly approves **each** external submission before posting.
- [ ] `MARSIGHT_CLAUDE_ENABLED=false`, zero paid services, zero Render changes, and zero artificial engagement preserved.
