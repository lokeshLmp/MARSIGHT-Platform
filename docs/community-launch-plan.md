# MARSIGHT — Community Launch & Organic Developer Growth Plan (G3-3)

**Status:** Local preparation only — **not published**
**Baseline:** `main` @ `71627bf3963a0f1b096ad52fef507043527cd747`
**Repository:** [lokeshLmp/MARSIGHT-Platform](https://github.com/lokeshLmp/MARSIGHT-Platform)
**Live platform:** [marsight-platform-web.onrender.com](https://marsight-platform-web.onrender.com/)

> MARSIGHT is an independent, MIT-licensed open-source project developed in connection with the NASA Space Apps Challenge 2026. It is **not** affiliated with, sponsored by, or endorsed by NASA or USGS, and it is **not** a spacecraft control or mission-safety certification system.
>
> This document coordinates **Phase G3-3** without duplicating [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md), [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md), [`docs/architecture.md`](./architecture.md), or [`docs/starter-issues.md`](./starter-issues.md). Nothing in this plan has been posted, sent, committed, or published.

---

## 1. Executive Summary

This plan prepares MARSIGHT for authentic, low-noise community participation by developers, GIS engineers, students, and planetary-science enthusiasts. It builds strictly on the verified repository state and keeps the project within its zero-cost operating constraint (`MARSIGHT_CLAUDE_ENABLED=false`, no paid APIs, no paid promotion, no Render changes).

**What this plan prioritizes:**
- Publishing the prepared G3-1 contributor documentation to `main` *before* launching Discussions or external outreach, so visitors land on complete Community Standards (`8/8` core items).
- Opening **3 focused GitHub Discussions** (Welcome/Announcement, one evidence-backed Show & Tell, one technical Ideas prompt) on a restrained cadence rather than flooding empty categories.
- Deferring Q&A posts until a genuine unresolved technical question exists.
- Focusing external sharing on **high-fit technical communities** whose rules are verified (Cesium Community Forum, OpenPlanetary Discourse Forum, Cloud-Native Geospatial / STAC community, Dev.to technical write-up, and LinkedIn), while holding Hacker News `Show HN` conditionally and explicitly skipping communities whose rules prohibit self-promotion (such as `r/planetaryscience`).
- Routing interested developers into reproducible, well-scoped tasks already documented in [`docs/starter-issues.md`](./starter-issues.md).

**Hard boundaries preserved:** `README.md` remains frozen until project completion; no G3-1 or G3-2 files were modified; no Discussions, Issues, releases, social posts, or outreach messages were published.

---

## 2. Existing Community Audit

Audited directly against the live public repository pages and local workspace on 2026-12-29 (read-only; no logins or mutations).

### 2.1 Public GitHub State (`lokeshLmp/MARSIGHT-Platform`)

| Area | Verified Live State |
| :--- | :--- |
| **Discussions** | Enabled (`HTTP 200`). **6 categories:** `Announcements`, `General`, `Ideas`, `Polls`, `Q&A`, `Show and tell`. **0 published discussions** (verified under both default open and unfiltered views). |
| **Issues** | **0 open**, **0 closed** (`No results matched your search`). |
| **Community Standards** (`/community`) | **6 of 8 core items present on `main`:** `Description`, `README`, `Contributing`, `License`, `Issue templates`, `Pull request template`. **2 missing on `main`:** `Code of conduct`, `Security policy` *(both drafted locally in G3-1, not yet merged)*. Optional `Accessibility` file is not present. |
| **Repository About** | Description matches actual stack (`CesiumJS, React, FastAPI, USGS Astrogeology STAC and Cloud Optimized GeoTIFFs`). Website set to `https://marsight-platform-web.onrender.com/`. **11 topics:** `cesiumjs`, `cloud-optimized-geotiff`, `digital-terrain-model`, `fastapi`, `geospatial`, `gis`, `mars`, `nasa-space-apps`, `planetary-science`, `stac`, `typescript`. |
| **Traction & Releases** | `2` stars, `0` forks, `0` watchers, `1` contributor (`lokeshLmp`), `0` releases, `0` tags. |

### 2.2 Local Templates & Documentation Inventory

| Artifact | Status | Role in Community Workflow |
| :--- | :--- | :--- |
| [`.github/ISSUE_TEMPLATE/bug_report.yml`](../.github/ISSUE_TEMPLATE/bug_report.yml) | On `main` | Structured browser, viewport, theme, region, API, and console capture |
| [`.github/ISSUE_TEMPLATE/feature_request.yml`](../.github/ISSUE_TEMPLATE/feature_request.yml) | On `main` | Problem statement, scientific/user value, missing-data behavior |
| [`.github/ISSUE_TEMPLATE/scientific_data_quality.yml`](../.github/ISSUE_TEMPLATE/scientific_data_quality.yml) | On `main` | STAC collection/item ID, DTM/optical/unknown classification, coverage vs NoData |
| [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) | On `main` | Test gates, Dark/Light visual QA, scientific integrity & safety checklist |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md) | Modified locally (G3-1) | Prerequisites, CI-matched commands, scientific taxonomy, PR rules |
| [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) | Untracked local (G3-1) | Contributor Covenant v2.1 + scientific honesty clause (no fake email/SLA) |
| [`SECURITY.md`](../SECURITY.md) | Untracked local (G3-1) | Responsible disclosure, supported scope, exclusions (no fake alias/bounty) |
| [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md) | Untracked local (G3-1) | First-time Windows & POSIX setup, safe env placeholders, troubleshooting |
| [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md) | Untracked local (G3-1) | Verification commands, CI jobs, visual/accessibility checklist |
| [`docs/architecture.md`](./architecture.md) | Modified locally (G3-1) | Current frontend/backend module map and active API routes |
| [`docs/starter-issues.md`](./starter-issues.md) | Untracked local (G3-2) | 8 verified draft issues (1 deferred for README freeze; 1 needs caller refinement) |

### 2.3 Key Audit Findings

- **What already works:** Discussion categories, issue forms (including a strong scientific data quality form), PR template, About metadata, and 11 relevant topics are live. Local G3-1 docs fully support a first-time contributor once merged to `main`.
- **What is missing on `main`:** `CODE_OF_CONDUCT.md`, `SECURITY.md`, `docs/GETTING_STARTED.md`, `docs/DEVELOPMENT.md`, and the refreshed `CONTRIBUTING.md` / `docs/architecture.md` are still local and uncommitted. Launching external outreach *before* merging G3-1 would send newcomers to outdated setup instructions and leave `6/8` Community Standards.
- **Unanswered questions:** None (`0` discussions, `0` issues). No replies are currently needed.
- **Category suitability:** `Announcements`, `Show and tell`, and `Ideas` map directly to the launch package below. `General` is suitable for introductions/open chat once visitors arrive. `Q&A` and `Polls` should stay empty until real user questions or concrete design choices arise.
- **Overlap check:** Discussions should link to `docs/GETTING_STARTED.md`, `docs/DEVELOPMENT.md`, and `docs/architecture.md` rather than pasting setup guides inline.
- **Documentation accuracy note (G3-2 Draft 6):** The actual caller of `getBriefingDtmLine()` is [`frontend/src/features/MissionPlanner.tsx`](../frontend/src/features/MissionPlanner.tsx) (line `802`), not `frontend/src/components/MissionPlanner.tsx` (which does not exist). `docs/starter-issues.md` is preserved untouched in G3-3; refine Draft 6 before publishing it as a GitHub Issue.

---

## 3. Discussion Launch Package Overview

Keep the initial launch minimal and high-signal: **three** discussions published only after G3-1 documentation lands on `main`. Every draft below accurately reflects the live implementation (`MARSIGHT_CLAUDE_ENABLED=false` by default, `raster.status: "unconfigured"` on the hosted API without `MARSIGHT_DTM_PATH`, deterministic Mars24 solar geometry, live USGS Astrogeology STAC discovery).

---

## 4. Discussion Drafts (Prepared — Not Published)

### B1. Community Welcome / Announcement

- **Category:** `Announcements` *(pin after publishing)*
- **Suggested title:** `Welcome to MARSIGHT Discussions — architecture, scientific scope, and how to contribute`
- **Dependencies:** Merge G3-1 docs to `main` first so all linked files exist publicly.

```markdown
Welcome to the MARSIGHT Discussions space.

**MARSIGHT** (An Integrated Mars Exploration Planning System) is an independent, MIT-licensed open-source web platform for interactive Mars exploration, terrain analysis, and mission-planning visualization. It was developed in connection with the NASA Space Apps Challenge 2026. It is not affiliated with or endorsed by NASA or USGS, and it does not control spacecraft or certify mission safety.

### What problem it addresses
Planetary datasets are rich but scattered across different projections, resolutions, and catalogs. MARSIGHT brings public imagery, digital terrain discovery, remote raster profiling, geological map context, and solar geometry into one browser workflow — while making coverage gaps, data provenance, and model assumptions explicit instead of hiding them.

### Current architecture
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS 4, and CesiumJS 1.130 on the Mars 2000 ellipsoid (`3,396.19 × 3,376.20 km`).
- **Backend:** FastAPI (Python 3.12), NumPy, Rasterio, and HTTPX.
- **Public data sources:** NASA Mars Trek WMTS/XYZ tiles, USGS Astrogeology STAC API and remote Cloud Optimized GeoTIFFs (COGs), USGS SIM 3292 geologic MapServer, and deterministic NASA GISS Mars24 equations.
- **Optional AI layer:** Disabled by default (`MARSIGHT_CLAUDE_ENABLED=false`). All core exploration, STAC, terrain, routing, and ephemeris features work without paid APIs.

### Implemented capabilities vs. current limitations
Available today:
- Dual-theme 3D Mars globe with progressive L1–L4 public imagery layers (Viking VIS, MOLA, MOLA+HRSC, THEMIS Day/Night IR, Murray Lab CTX, bounded Jezero/Gale landing-site mosaics).
- Live USGS STAC discovery with fail-closed classification (`dtm`, `optical_observation`, or `unknown`), plus bounded remote COG elevation windows, Horn 3×3 slope/aspect/hillshade derivatives, and transect profiles.
- Vincenty geodesic route planning, per-leg STAC route evaluation (capped at 2 remote COGs per route), Route A vs B comparison with cross-DTM non-comparability checks, and deterministic Markdown/JSON mission briefings.
- 12 curated science targets across Jezero Crater, Gale Crater, and South Polar Residual Cap with STAC containment checks, SIM 3292 point identify, and Mars24 1-sol solar elevation curves.

Known limitations (current release):
- Hosted on Render free tier, so first API requests after idle periods can take 30–60 seconds to wake.
- `MARSIGHT_DTM_PATH` is not configured on the hosted API (`raster.status: "unconfigured"`); terrain analysis uses bounded remote USGS COG reads on demand.
- Cross-browser and physical mobile device QA beyond Chromium has not yet been completed.
- Earth–Mars distance, one-way light time, live weather, dust opacity, and rover telemetry are not computed or ingested.

### Where to start
- Live demo: https://marsight-platform-web.onrender.com/
- First-time setup: `docs/GETTING_STARTED.md`
- Tests, CI, and verification workflow: `docs/DEVELOPMENT.md`
- System architecture: `docs/architecture.md`
- Contribution & scientific integrity rules: `CONTRIBUTING.md`
- Community expectations & security reporting: `CODE_OF_CONDUCT.md`, `SECURITY.md`

If you are exploring the codebase, testing it on a different browser or device, or spotting a scientific provenance or usability issue, feel free to introduce yourself in `General` or open a structured report via Issues.
```

---

### B2. Show & Tell — Real Technical Demonstration

- **Category:** `Show and tell`
- **Suggested title:** `Show & Tell: Separating STAC footprint overlap from valid raster coverage on Mars routes`
- **Primary asset (verified locally):** [`docs/assets/jezero-route-b-coverage.png`](./assets/jezero-route-b-coverage.png) *(also optionally link [`docs/assets/terrain-explorer-profile.png`](./assets/terrain-explorer-profile.png) and [`docs/assets/sol-elevation-curve.png`](./assets/sol-elevation-curve.png) for context — note the screenshot below specifically shows the single-DTM partial-coverage state).*

```markdown
In planetary GIS, a common quiet failure is treating a dataset's **bounding polygon** as proof that usable elevation pixels exist underneath a route. In MARSIGHT, we built a route-coverage overlay on CesiumJS specifically to keep those two facts visibly separate.

### What the attached capture shows
The screenshot (`docs/assets/jezero-route-b-coverage.png`) shows the Mars Intelligence Map view over Jezero Crater (`Three Forks Delta Front` → `Bright Angel` → `Western Rim Carbonate Margin (Candidate)`) evaluated against a single HiRISE DTM (`DTEEC_002387_1985_003798_1985_A01`):

- **Sampled valid pixels:** `29/50 (58.0%)` — with `4` NoData samples and `17` out-of-coverage samples rendered distinctly along the traverse.
- **STAC footprint overlap (not valid pixels):**
  - Leg 1: `58.0%` footprint overlap vs `100.0%` valid sampled pixels.
  - Leg 2: `58.0%` footprint overlap vs `25.0%` valid sampled pixels.
- Distinct legend styling separates valid spans, NoData/unverified markers, out-of-coverage markers, unevaluated/stale routes, and DTM transition markers.

### Technical challenge addressed
1. **Fail-closed product classification:** STAC metadata does not always declare whether an item carries a raster elevation asset. MARSIGHT classifies products strictly through `classifyStacProductKind()` — an item counts as a DTM only when `has_dtm_asset === true && product_kind === 'dtm'`, and optical-only items only when `product_kind === 'optical_observation' && has_dtm_asset !== true`. Incomplete or conflicting metadata remains `unknown`.
2. **Centerline sampling vs. corridor reality:** `routeCoverageGeometry.ts` preserves per-sample validity, NoData gaps, out-of-coverage spans, and cross-DTM transitions directly from backend evaluation responses without interpolating missing elevations or inventing terrain safety scores.
3. **Cross-DTM comparability:** On multi-DTM auto-discovery evaluations (when a route crosses independently controlled products, such as a HiRISE DTM and a CTX DTM), MARSIGHT surfaces `Multiple DTMs (N)` and suppresses route-wide elevation/effort totals rather than combining incompatible vertical references. Automatic remote sampling is capped at 2 distinct COGs per route.

### Data sources & limitations
- **Measured historical products:** USGS Astrogeology STAC (`mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms`) and remote COG range reads; Mars Trek optical/topographic basemap tiles (note Murray Lab global CTX is uncontrolled relative to SOCET DTMs, so tens of metres of horizontal offset are possible).
- **Model-derived / software policy:** 95% whole-route HiRISE coherence and 75% per-leg fallback thresholds are deterministic selection policies, not scientific accuracy guarantees. Flat-geodesic EVA timing is an illustrative baseline only.
- **Not represented:** Continuous corridor clearance, sub-pixel boulder hazards, or live telemetry. Missing evidence is never proof of safe terrain.

Feedback is welcome on whether the distinction between footprint overlap, sampled centerline validity, and NoData gaps is immediately readable — especially on narrower screens.
```

---

### B3. Ideas — Scientific Intelligence & Usability

- **Category:** `Ideas`
- **Suggested title:** `Design question: How should MARSIGHT communicate partial coverage and model assumptions at a glance?`
- **Purpose:** Invite substantive UX and planetary-GIS reasoning on an unsolved design trade-off rather than generic feature wishes.

```markdown
One recurring design tension in MARSIGHT is **precision versus readability**. Right now, the route evaluation panel, briefing exports, and Mars24 1-sol elevation chart explicitly report caveats such as:

- STAC footprint overlap vs. sampled centerline valid pixels vs. NoData vs. out-of-coverage
- Truncated STAC discovery (`matched > returned`) vs. unavailable collections vs. zero matching items
- Cross-DTM non-comparability (suppressing route-wide elevation gain/loss and slope totals)
- Deterministic model outputs (Mars24 solar geometry, flat-geodesic EVA timing) vs. archived orbital measurements vs. static regional reference profiles

These distinctions keep the tool scientifically honest, but they can produce dense text panels — particularly on mobile viewports (`360–390 px`) and for first-time users who are not planetary GIS specialists.

### Open design questions
1. **Visual hierarchy for provenance:** What compact visual encoding (badges, hatching, split tables, progressive disclosure) best helps someone distinguish *measured*, *model-derived*, *static reference*, and *unavailable* without hiding important caveats behind collapsed menus?
2. **Incomplete coverage phrasing:** When a route leg has `100%` STAC footprint overlap but `<100%` valid sampled pixels (due to NoData), or when a STAC search is truncated, what wording makes the limitation unmistakable without overwhelming the core map view?
3. **Target comparison workflow:** In `ScienceTargetInspector`, would side-by-side comparison of two targets' evidence states (observed facts vs. literature references vs. missing data) add meaningful scientific clarity, or add unnecessary clutter?

If you work with geospatial UIs, scientific notebooks, or accessibility, concrete examples of tools that communicate data uncertainty cleanly would be especially useful.
```

---

### B4. Q&A Assessment

**Recommendation: Do not publish a `Q&A` discussion right now.**

No genuine, unresolved user or contributor question currently exists in Issues or Discussions. Manufacturing a synthetic question solely to populate the `Q&A` tab or pursue badge progress would weaken community trust. Keep `Q&A` open and ready for authentic questions once users begin running MARSIGHT locally or integrating with its endpoints.

---

## 5. Recommended Launch Sequence & Cadence

A sustainable pace for a solo maintainer — one item per milestone rather than posting everything on day one.

| Step | Timing | Action / Category | Purpose | Required Assets / Dependency | Desired Response |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **0** | Prerequisite | Merge G3-1 docs to `main` (plus optional manual social preview upload) | Reach `8/8` Community Standards and publish accurate setup docs | Separate owner approval (outside G3-3) | Clean public onboarding landing path |
| **1** | Launch Day (Week 1) | `Announcements` — **B1 Welcome** (pinned) | Anchor repository purpose, scope, limitations, and contributor links | G3-1 docs live on `main` | Introductions & orientation questions in `General` |
| **2** | Week 1–2 | `Show and tell` — **B2 Route Coverage** | Demonstrate a concrete engineering & scientific-honesty feature | `docs/assets/jezero-route-b-coverage.png` (already in repo) | Feedback on GIS readability & edge cases |
| **3** | Week 3 | `Ideas` — **B3 Uncertainty UX** | Invite substantive design & accessibility input | After at least a few external views or initial issue activity | Thoughtful UX / GIS provenance suggestions |
| **4** | As earned (Month 2+) | Optional second `Show and tell` (e.g., Mars24 1-sol curve or isolated Mars globe limb) | Share technical write-up after real updates or community interest | Verified screenshots (`sol-elevation-curve.png`, `mars-globe-dark.png` / `light.png`) | Technical discussion on solar geometry or WebGL rendering |

*Publish Draft 1–4, 7, 8 starter issues (and Draft 6 after refining its caller reference) on a separate owner-approved pass so early Discussions visitors have real entry points.*

---

## 6. External Community Research & Prioritized Outreach Table

All rules below were checked against current public community documentation (2026-12-29). Unclear or restrictive communities are downgraded rather than assumed safe.

| Priority | Community | Audience Fit | Rules Verified | Recommended Format | Rationale | Risks | Classification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Cesium Community Forum** ([community.cesium.com](https://community.cesium.com/)) | **High** — CesiumJS 1.130 engineers, WebGL/3D geospatial builders | **Yes** — Discourse forum encourages project showcases (`Showcase` tag / `General` category) describing use case, stack, screenshots, and live/repo link; blog/demo features can be requested separately. | `[Showcase]` forum post with Jezero capture + Dark/Light globe visuals + live/GitHub links + `SkyAtmosphere` limb-isolation lesson. | Direct technical audience for Mars 2000 ellipsoid rendering, `premultipliedAlpha: false` isolation, and CesiumJS route overlays. | Minimal if framed technically without hype; disclose Render free-tier wake time. | **Recommended** |
| **2** | **OpenPlanetary Forum** ([forum.openplanetary.org](https://forum.openplanetary.org/) / [openplanetary.org](https://www.openplanetary.org/)) | **Very High** — planetary scientists, research software developers, PDS/USGS users | **Yes** — Discourse forum (`Tools and Web Services`, `Data Access and Discovery`, `Programming and Workflows`); strict Code of Conduct across Forum, Slack, and GitHub. | Concise tool introduction emphasizing USGS STAC/COG provenance, SIM 3292 limitations, Mars24 equations, and request for scientific critique. | Best possible audience for evaluating scientific honesty, datum offsets (CTX uncontrolled vs SOCET), and dataset gaps. | Scientific rigor is high — any overclaim will lose credibility immediately. Do not treat as promotional blast; follow CoC. | **Recommended** |
| **3** | **Cloud-Native Geospatial (CNG) / STAC Community** ([cloudnativegeo.org](https://cloudnativegeo.org/), [stacspec.org](https://stacspec.org/)) | **High** — STAC, COG, Rasterio, and cloud-native earth/planetary data practitioners | **Partial** — Collaborative open-data community (`#stac` Slack, Discourse, bi-weekly calls). *Note:* `stac-utils/awesome-stac` was **not** found as an active repo under `stac-utils` during verification; do not target an unverified list URL. | Participate first in `#stac` / CNG Discourse; share the remote COG + fail-closed STAC classification pattern as a real-world planetary STAC consumer. | Strong alignment with live USGS STAC discovery, truncation handling (`matched > returned`), and remote COG sampling caps. | Posting cold into Slack without participating first feels promotional; verify exact active forum/list channel before submitting. | **Recommended** *(participate first)* |
| **4** | **Dev.to** ([dev.to](https://dev.to/)) | **Medium–High** — web, React, Python, and open-source developers | **Yes** — Educational/engineering articles welcomed; pure promotional drops restricted. AI-assisted articles must be disclosed and must **not** promote products/businesses. | Original, human-written engineering deep dive ("How I built a Mars terrain planner with CesiumJS, FastAPI, STAC, and COGs — and avoided fake terrain data"). | Evergreen technical article linked from portfolio, Discussions, and future blog posts. | Violating self-promotion or AI-disclosure rules risks flagging/removal; keep human-authored and tutorial-focused. | **Recommended** |
| **5** | **LinkedIn** (personal network) | **Medium** — hiring managers, engineering peers, Space Apps community | **Yes** — Personal project updates are standard; professional tone and transparency expected. | Short, grounded engineering update highlighting problem, stack, key lessons, live demo, and open-source repo. | Low friction, authentic network visibility for an independent Space Apps-connected project. | Avoid exaggeration, buzzwords, or engagement bait ("comment X for link"). | **Recommended** |
| **6** | **Hashnode** ([hashnode.com](https://hashnode.com/)) | **Medium** — developer bloggers, React/Python readers | **Yes** — Acceptable Use Policy disallows bulk/automated posting, engagement farming, and pure self-promotion without educational value; includes a "Hide from Hashnode Community" toggle if needed. | Cross-post the same original technical article (with canonical URL) only if maintaining a personal dev blog. | Useful secondary publication if you already blog on Hashnode; redundant otherwise. | Low value compared to focusing effort on one strong Dev.to write-up. | **Conditional** |
| **7** | **Hacker News — `Show HN`** ([news.ycombinator.com/showhn.html](https://news.ycombinator.com/showhn.html)) | **High** (technical breadth) — developers, graphics engineers, space enthusiasts | **Yes** — Working no-signup demo required; plain factual title (`Show HN: ...`); human-written backstory comment; author must actively reply; **strict ban** on vote solicitation and AI-generated comments; avoid reposting/deleting. | `Show HN:` link to live demo + concise backstory comment explaining stack, scientific caveats, and Render free-tier wake delay. | Significant genuine technical feedback if demo loads reliably and maintainer has time to answer comments live for several hours. | **Cold-start risk:** Render free tier sleeping on a sudden spike can hurt first impressions; strict moderation against hype or solicitation. | **Conditional** *(wait until ready to monitor live + note cold start)* |
| **8** | **Reddit — `r/gis` & `r/opensource`** | **Medium–High** — GIS professionals (`r/gis`), FOSS developers (`r/opensource`) | **Partial** — Sitewide 9:1 anti-spam guideline; `r/gis` strongly favors open source + technical context and dislikes low-effort app pitches; `r/opensource` requires OSI license, solid docs, and real FOSS utility. | Only **after** genuine non-promotional participation on the account, share technical stack + MIT repo + live demo. | Can yield sharp GIS/CRS and open-source review comments. | New/link-only accounts get removed by spam filters; re-read each subreddit sidebar immediately before posting. | **Conditional** |
| **9** | **Reddit — `r/webdev`** | **Low–Medium** — broad web developers | **Yes** — Commercial promotion banned; project showcases strictly limited to **Showoff Saturday** flair with "project, not product" technical focus. | Only on Saturday with technical architecture breakdown if you actively participate in `r/webdev`. | Niche planetary GIS depth may be secondary to general web tooling, though CesiumJS visuals can appeal. | Posting on wrong day or without account history leads to immediate removal. | **Conditional** |
| **10** | **Reddit — `r/planetaryscience` & `r/space`** | **High** (domain) / **Poor** (posting rules) | **Yes** — `r/planetaryscience` Rule 3 explicitly bans self-promotion (*"No Self-Promotion or Community Advertising"*). `r/space` is heavily moderated against direct project/product promotion. | **Do not post** promotional project showcases. Participate only to answer questions or discuss published science. | Domain experts are better reached cleanly via **OpenPlanetary** (whose forum explicitly welcomes tools/web services). | High risk of post removal and account ban. | **Not recommended** |

---

## 7. Tailored Outreach Drafts (Prepared — Not Sent)

These cover the **five strongest, most appropriate opportunities** plus one **conditional `Show HN` draft**. None contain star requests, hype, NASA affiliation claims, invented metrics, or fabricated test results.

### D1. Cesium Community Forum Showcase (`Recommended`)

- **Suggested title:** `[Showcase] MARSIGHT — Open-source Mars terrain & route-coverage visualizer built with CesiumJS`
- **Attach:** `docs/assets/jezero-route-b-coverage.png`, `docs/assets/mars-globe-dark.png`, `docs/assets/mars-globe-light.png`

```markdown
I have been building **MARSIGHT**, an independent MIT-licensed Mars exploration and terrain-planning web app using CesiumJS 1.130, React 19, TypeScript, and a FastAPI backend backed by USGS Astrogeology STAC and remote Cloud Optimized GeoTIFFs (COGs).

- Live demo: https://marsight-platform-web.onrender.com/ *(Render free tier; API may take 30–60 s to wake on first request, though Mars Trek basemaps load independently)*
- Source code: https://github.com/lokeshLmp/MARSIGHT-Platform

### How CesiumJS is used
- **Mars 2000 ellipsoid** (`3,396,190 × 3,396,190 × 3,376,200 m`) with progressive L1–L4 imagery switching (Viking VIS, MOLA shaded relief, MOLA+HRSC, THEMIS Day/Night IR, Murray Lab global CTX, and bounded Jezero/Gale mosaics).
- **Planetary limb isolation in Dark & Light themes:** Disabling CesiumJS 1.130's outer `SkyAtmosphere` (`show = false`) removed an opaque dark grazing rim, and pairing `premultipliedAlpha: false` with a theme-matched straight-alpha clear color (`Color.fromBytes(233, 226, 213, 0)` on our `#e9e2d5` Light canvas) avoided a 1 px dark MSAA edge hairline.
- **Route-coverage overlays:** Instead of treating STAC bounding boxes as valid terrain, per-sample valid pixels, NoData gaps, out-of-coverage spans, and DTM transitions are rendered as distinct entities along Vincenty geodesic traverses.

### Current limitations
- Cross-browser/physical mobile testing beyond Chromium is still pending.
- Local raster DTM ingestion (`MARSIGHT_DTM_PATH`) is unconfigured on the hosted API, so terrain sampling uses bounded remote COG reads (capped at 2 distinct COGs per route).
- Not affiliated with NASA or USGS; intended for exploration and visualization, not operational navigation or safety certification.

Would appreciate any CesiumJS feedback — especially on handling camera minimum distance during post-drag viewport resizes in narrow aspect ratios (we have a documented open issue for `520×900` polar clipping after manual drag).
```

### D2. OpenPlanetary Discourse Forum (`Recommended` — `Tools and Web Services`)

- **Suggested title:** `MARSIGHT: Open-source browser explorer for USGS Mars STAC, remote COGs, SIM 3292, and Mars24`

```markdown
Sharing an independent open-source project for feedback from the planetary-science and research-software community: **MARSIGHT** (MIT license; developed in connection with the NASA Space Apps Challenge 2026, not affiliated with or endorsed by NASA or USGS).

- Live platform: https://marsight-platform-web.onrender.com/ *(note: hosted API runs on a free tier and sleeps when idle)*
- Repository: https://github.com/lokeshLmp/MARSIGHT-Platform

### What it connects today
- **Imagery:** NASA Mars Trek WMTS/XYZ layers across global and bounded landing-site mosaics (Jezero Crater, Gale Crater, South Polar Residual Cap).
- **STAC & remote COGs:** Live queries to `stac.astrogeology.usgs.gov/api` (`mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms`, and optional observation collections) with bounded remote COG range reads for Horn 3×3 slope/aspect/hillshade windows and profiles.
- **Geology & ephemeris:** Point-identify relay to USGS SIM 3292 (1:20M generalized context — explicitly labeled not a local hazard map) and deterministic NASA GISS Mars24 AM2000 (2015-rev) solar geometry and 288-substep 1-sol elevation curves.

### Scientific-integrity choices I would love critique on
- **Fail-closed STAC typing:** Items count as DTMs only when both `has_dtm_asset === true` and `product_kind === 'dtm'`. Conflicting or missing metadata stays `unknown`.
- **Coverage vs. footprint:** Route panels separate STAC footprint overlap from sampled centerline valid pixels, NoData counts, out-of-coverage segments, and STAC truncation (`matched > returned`).
- **Cross-DTM guard:** When auto-discovery selects more than one DTM along a route, MARSIGHT suppresses route-wide elevation/effort totals rather than combining independent vertical references.
- **Explicit gaps:** Earth–Mars distance, one-way light time, live weather, dust opacity, and CRISM spectral cubes are explicitly reported as unavailable (not estimated or fabricated).

Murray Lab global CTX is also disclosed as uncontrolled relative to SOCET DTMs (possible tens-of-metres horizontal offset). If any planetary GIS or Mars24 practitioners notice misleading phrasing, datum caveats I missed, or better ways to present product provenance, I would be grateful for candid feedback.
```

### D3. Cloud-Native Geospatial / STAC Community (`Recommended` — after participating first)

- **Suggested channel:** Active CNG / `#stac` discussion venue (do not post cold)

```markdown
Sharing a small real-world STAC + COG consumer built in the open for planetary data: **MARSIGHT** (MIT, React + FastAPI + Rasterio).

It queries USGS Astrogeology's STAC API live and runs bounded remote COG range reads for elevation windows, transects, and route sampling — without downloading multi-GB HiRISE rasters upfront. A few patterns that mattered in practice:

- Separating **STAC footprint intersection** from **valid sampled raster pixels** and **NoData** segments, because a 100% overlapping polygon can still yield partial valid pixels.
- Surfacing **upstream truncation** (`matched > returned`) explicitly rather than treating empty/limited pages as absence of data.
- **Fail-closed asset classification** (`has_dtm_asset === true && product_kind === 'dtm'`) so optical observations or ambiguous metadata never silently populate elevation metrics.
- Enforcing a **2-COG cap** per route evaluation and suppressing route-wide totals when legs cross independently controlled DTMs.

Demo: https://marsight-platform-web.onrender.com/ (free-tier API may wake on first hit)
Repo: https://github.com/lokeshLmp/MARSIGHT-Platform

Curious how other browser-based STAC/COG apps handle truncation warnings and cross-product non-comparability cleanly in the UI.
```

### D4. Dev.to Technical Article Outline (`Recommended` — write in your own voice, disclose any AI assistance)

- **Working title:** `Building an Honest Mars Terrain Explorer with CesiumJS, FastAPI, STAC, and COGs`
- **Tags:** `opensource`, `typescript`, `python`, `geospatial`
- **Outline:**
  1. **The problem with pretty planetary demos:** Why showing a 3D globe without provenance, NoData gaps, or CRS caveats misleads users.
  2. **Architecture overview:** Thin diagram matching `docs/architecture.md` (React 19 + lazy CesiumJS 1.130 + FastAPI + USGS STAC/COG + SIM 3292 + Mars24).
  3. **Three engineering lessons worth sharing:**
     - *Lesson 1 — Fail-closed STAC product classification:* Why `has_dtm_asset !== false` is a subtle bug and how explicit `dtm` / `optical_observation` / `unknown` typing fixed it across catalogue, inspector, and globe footprints.
     - *Lesson 2 — Footprint overlap ≠ valid terrain:* Walking through `docs/assets/jezero-route-b-coverage.png` (`29/50` valid, `4` NoData, `17` OOB, Leg 2 `58.0%` footprint vs `25.0%` valid) and cross-DTM non-comparability.
     - *Lesson 3 — Isolating a CesiumJS Mars globe in Dark & Light themes:* Disabling `SkyAtmosphere` (`show = false`) and matching `premultipliedAlpha: false` straight-alpha clear colors to eliminate limb halos and MSAA hairlines.
  4. **What is intentionally unavailable:** Zero fabricated telemetry, disabled-by-default AI (`MARSIGHT_CLAUDE_ENABLED=false`), unconfigured local raster on hosted free tier, cross-browser QA still open.
  5. **How to explore or contribute:** Direct link to `docs/GETTING_STARTED.md` and GitHub repo (no hype or star ask).

### D5. LinkedIn Project Update (`Recommended`)

```markdown
I have been building and refining MARSIGHT, an independent open-source Mars exploration and terrain-planning platform (MIT license, developed in connection with the NASA Space Apps Challenge 2026 — not affiliated with NASA or USGS).

The core focus is combining interactive 3D visualization with scientific restraint:
- Interactive Mars 2000 ellipsoid globe in CesiumJS 1.130 (React 19 + TypeScript) with seamless Dark and Light themes.
- Live USGS Astrogeology STAC discovery and bounded remote Cloud Optimized GeoTIFF (COG) terrain analysis via FastAPI, NumPy, and Rasterio.
- Explicit separation of STAC footprint overlap, valid sampled pixels, NoData gaps, and cross-DTM non-comparability.
- Deterministic NASA GISS Mars24 solar geometry and USGS SIM 3292 regional geological context — with unavailable capabilities (live weather, rover telemetry, Earth–Mars light time) stated plainly rather than estimated or invented.

The optional AI layer stays disabled by default (`MARSIGHT_CLAUDE_ENABLED=false`), so everything runs with zero paid APIs. Current limitations include Render free-tier wake latency and pending cross-browser QA outside Chromium.

Live demo: https://marsight-platform-web.onrender.com/
Source & contributor guide: https://github.com/lokeshLmp/MARSIGHT-Platform

If you work in CesiumJS, geospatial engineering, or planetary data, I would welcome candid technical feedback or ideas on communicating partial data coverage more clearly.
```

### D6. Hacker News `Show HN` Draft (`Conditional` — only when free to answer comments live; verify no cold-start surprise)

- **URL:** `https://marsight-platform-web.onrender.com/`
- **Title (plain, factual):** `Show HN: MARSIGHT – Open-source Mars terrain and route-coverage explorer (CesiumJS, STAC)`
- **First comment (human-written backstory, submit manually):**

```markdown
Hi HN — I built MARSIGHT (MIT, developed alongside NASA Space Apps Challenge 2026; not affiliated with NASA or USGS) as a browser explorer for public Mars orbital imagery, USGS Astrogeology STAC/COG terrain products, SIM 3292 geology, and deterministic Mars24 solar geometry.

Source: https://github.com/lokeshLmp/MARSIGHT-Platform

A note before clicking: the backend API runs on a Render free tier and may take 30–60 s to wake when idle, though the CesiumJS globe and NASA Mars Trek basemaps load directly in the browser. No account or sign-up is needed.

The main thing I tried to get right was avoiding misleading terrain visualizations:
- Product classification is fail-closed (`dtm`, `optical_observation`, or `unknown`).
- Route evaluations distinguish STAC footprint overlap from sampled valid pixels, NoData, and out-of-coverage spans (and suppress route-wide elevation totals when a route crosses independently controlled DTMs).
- Remote COG reads are bounded and capped at 2 distinct COGs per route; local multi-GB raster ingestion is optional and unconfigured on the hosted API.
- AI features are off by default (`MARSIGHT_CLAUDE_ENABLED=false`).

Still early — cross-browser/physical mobile testing outside Chromium is pending, and Mars24 light-time/Earth–Mars distance are explicitly unimplemented. Happy to answer questions about the CesiumJS limb-isolation fix, STAC/COG handling, or anything that breaks.
```

---

## 8. Contributor Participation Strategy

### 8.1 End-to-End Pathway

| Stage | Existing Resource | Gap / Readiness |
| :--- | :--- | :--- |
| **1. Discovery** | Repository About, 11 topics, `docs/assets/marsight-social-preview.png` (ready to upload) | Social preview not yet uploaded; `README.md` frozen until project completion |
| **2. Understanding** | [`docs/architecture.md`](./architecture.md) (G3-1), [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md) (G3-1) | Needs G3-1 merge to `main` so public visitors see accurate overview & commands |
| **3. Getting started** | [`docs/GETTING_STARTED.md`](./GETTING_STARTED.md) (Windows PowerShell + POSIX, zero paid APIs) | Merge G3-1 to `main` |
| **4. Finding a task** | [`docs/starter-issues.md`](./starter-issues.md) (8 verified drafts) | Issues not yet published; labels (`good first issue`, `help wanted`, etc.) need checking/creating when publishing |
| **5. Discussing the task** | Discussions (`Announcements`, `Ideas`, `General`) + Issue templates | Launch B1–B3 after G3-1 merges |
| **6. Making a contribution** | [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`docs/DEVELOPMENT.md`](./DEVELOPMENT.md) | Clear CI-matched commands (`npm --prefix frontend test`, `tsc --noEmit`, `build`, `unittest`, `git diff --check`) |
| **7. Code review** | [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) + 3-job CI | No guaranteed review SLA — state honestly as an independent solo-maintained project |
| **8. Merged contribution** | MIT License, clean commit history, genuine `Co-authored-by` only when truly paired | Acknowledge contributors factually in PR discussion and future release notes |

### 8.2 Verified Starter Issue Triage (from [`docs/starter-issues.md`](./starter-issues.md))

*All drafts remain local and unmodified in G3-3. Do not publish in this phase.*

| Suitability Group | Drafts | Notes |
| :--- | :--- | :--- |
| **Ready for future publication (`good first issue` / `help wanted`)** | **Draft 1** (CI Node.js 24 actions — note `v7` is latest alongside `v5`/`v6`), **Draft 2** (duplicate `banner` ARIA landmark), **Draft 3** (`360×800` scroll cue occlusion), **Draft 4** (cross-browser & physical mobile QA), **Draft 7** (mobile `SolElevationChart` Y-axis usability), **Draft 8** (post-drag `520×900` polar clipping) | Clear scope, reproducible evidence, exact files, testable acceptance criteria. |
| **Requires wording refinement before publication** | **Draft 6** (`getBriefingDtmLine()` multi-DTM listing) | Update reproduction step 2 to **Mission Planner briefing copy/download** and cite [`frontend/src/features/MissionPlanner.tsx`](../frontend/src/features/MissionPlanner.tsx) line `802` (not `frontend/src/components/MissionPlanner.tsx`, which does not exist, and not `MarsIntelligenceWorkspace.tsx`, which does not pass `selectedDtmLine`). |
| **Deferred** | **Draft 5** (`README.md` quickstart & visual showcase) | Hold until the owner lifts the `README.md` freeze. |

### 8.3 First-Time Contributor & PR Review Tone

- Welcome the contribution plainly, note any missing test or visual check specifically, and distinguish *blocking* correctness/scientific-integrity issues from *optional* polish.
- Never promise fixed review turnaround times or invent additional maintainers.
- When requesting changes on scientific labels, provenance, or fail-closed classification, link directly to [`CONTRIBUTING.md`](../CONTRIBUTING.md#scientific-integrity-requirements) and explain the concrete risk (e.g., treating missing data as absence).

---

## 9. Moderation & Trust Recommendations

Grounded directly in [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md), [`CONTRIBUTING.md`](../CONTRIBUTING.md), and [`SECURITY.md`](../SECURITY.md) — no moderation team or SLA is invented.

| Scenario | Recommended Handling |
| :--- | :--- |
| **New participant welcome** | Respond constructively, link relevant doc (`GETTING_STARTED.md` or `starter-issues.md`), keep tone peer-to-peer. |
| **Constructive technical disagreement** | Focus on reproducible evidence, CRS/datum specs, API responses, and source files rather than personalities. Document accepted trade-offs in the issue/PR. |
| **Off-topic discussions** | Politely note the scope of MARSIGHT (planetary exploration & engineering) and redirect to `General` or suggest an external forum (e.g., OpenPlanetary) when appropriate. |
| **Scientifically incorrect claims** | Correct calmly with primary source citations (USGS STAC metadata, SIM 3292 scale limits, NASA GISS Mars24 equations). Ask contributors to use `scientific_data_quality.yml` when flagging concrete product discrepancies. |
| **Unsupported safety / habitability claims** | Reject clearly and respectfully: MARSIGHT never certifies crew safety, rover traversability, or habitability, and missing/incomplete data is never evidence of safe terrain. |
| **Abusive behavior** | Apply proportionate action per [`CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) (warning, edit/removal, temporary restriction, or ban). Do not debate harassment publicly or publish private information. |
| **Vulnerability disclosures** | Follow [`SECURITY.md`](../SECURITY.md): move sensitive details out of public threads immediately (never reproduce exploit payloads or secrets publicly). Verify separately in GitHub Settings whether Private Vulnerability Reporting is enabled. |
| **Contributor privacy** | Remove accidental emails, tokens, local absolute paths, or personal identifiers from public bug reports/logs before triage; remind reporters never to attach `.env` files. |
| **Evidence-based discussions** | Keep thread summaries tied to reproducible commands, commit SHAs, item IDs, and explicit distinction between measured data, model outputs, and unavailable capabilities. |

---

## 10. Genuine GitHub Achievement Guidance

Zero-cost, organic only — no artificial stars, questions, PRs, or fake co-authors. Based on current public GitHub achievement eligibility documentation:

| Achievement | Current Eligibility (Public) | Ethical Path for MARSIGHT | Policy in G3-3 |
| :--- | :--- | :--- | :--- |
| **Pull Shark** | Default `2` merged PRs (`Bronze` `16`, `Silver` `128`, `Gold` `1,024`) | Continue landing genuine, reviewed feature/fix/doc PRs (owner already holds `Pull Shark x2`). | Natural byproduct of real work. |
| **Starstruck** | Default `16` stars on **one** repository (`Bronze` `128`, `Silver` `512`, `Gold` `4,096`) | Earn organically from real developers discovering MARSIGHT via Cesium Forum, OpenPlanetary, Dev.to, social preview, and a clean first beta release. | Never solicit stars or do star exchanges. |
| **Galaxy Brain** | Default `2` answers marked as Answer in GitHub Discussions (`Bronze` `8`, `Silver` `16`, `Gold` `32`) | Answer genuine user/contributor questions in MARSIGHT Discussions or other public open-source repos where you genuinely help. | Do **not** manufacture Q&A threads. |
| **Pair Extraordinaire** | Default `1` co-authored commit on a merged PR (`Bronze` `10`, `Silver` `24`, `Gold` `48`) | Use `Co-authored-by: Name <verified-email>` only when genuinely collaborating with another human contributor with their consent. | Never fabricate co-authorship trailers. |
| **Public Sponsor** | Sponsor a developer/org via GitHub Sponsors | **Excluded** under the zero-cost constraint. | Do not spend money. |

*(Achievement tracking defaults to public activity and can take hours to 24–48 h to refresh.)*

---

## 11. Community Readiness Scorecard

Status labels: `READY`, `READY WITH LIMITATIONS`, `NEEDS WORK`, `DEFERRED`. No arbitrary popularity scores are assigned.

| # | Dimension | Status | Current Evidence | Strengths | Remaining Gaps | Recommended Action | Priority |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Project discoverability** | `READY WITH LIMITATIONS` | Description, website URL, and 11 topics live; `marsight-social-preview.png` (`1280×640`) ready locally | Clear niche keywords (`cesiumjs`, `stac`, `cloud-optimized-geotiff`, `mars`) | Social preview not uploaded; `0` releases/tags; `og:image` unverified | Manually upload social preview; tag `v0.1.0-beta.1` after G3-1 merges | Medium |
| 2 | **Technical presentation** | `READY WITH LIMITATIONS` | 7 PNGs in `docs/assets/`, clean About sidebar, live demo | Authentic UI captures & honest non-NASA disclaimer | `README.md` frozen (`0/6` app screenshots embedded, outdated backend quickstart) | Unfreeze/update `README.md` only when owner authorizes | Low *(blocked by freeze)* |
| 3 | **Contributor onboarding** | `READY WITH LIMITATIONS` | Full G3-1 suite (`CONTRIBUTING.md`, `GETTING_STARTED.md`, `DEVELOPMENT.md`, `architecture.md`) verified locally | Exact CI-matched Windows + POSIX commands; zero paid APIs | Not yet merged to `main` (public repo lacks `CODE_OF_CONDUCT.md` & `SECURITY.md`) | Merge G3-1 docs to `main` before outreach | **High** |
| 4 | **Documentation clarity** | `READY` | All 7 G3 files validated (`0` broken links, `0` secrets, `0` trailing WS, `0` fake contacts) | Clear cross-links, data-classification taxonomy, honest limits | One caller inaccuracy in G3-2 Draft 6 (`MissionPlanner.tsx:802`) | Fix Draft 6 wording prior to publishing that issue | Low |
| 5 | **Discussion readiness** | `READY WITH LIMITATIONS` | 6 live categories enabled; B1–B3 drafted here; B4 Q&A deferred honestly | Zero noise, grounded technical content, realistic cadence | `0` published discussions yet; depends on G3-1 merge | Publish B1, then B2, then B3 after owner approval | Medium |
| 6 | **Issue readiness** | `READY WITH LIMITATIONS` | 3 live issue templates (incl. scientific data quality); 8 verified drafts in `docs/starter-issues.md` | Reproducible evidence, clear acceptance criteria, Candidate #9 excluded | `0` published issues; labels not verified/created; Draft 6 needs caller fix; Draft 5 deferred | Verify labels, refine Draft 6, publish approved subset | Medium |
| 7 | **External community fit** | `READY` | 10 communities audited against public rules; `r/planetaryscience` excluded honestly | High-fit channels prioritized (`Cesium`, `OpenPlanetary`, `CNG/STAC`, `Dev.to`, `LinkedIn`) | `stac-utils/awesome-stac` unverified; HN needs live monitoring; Reddit needs history | Start with Cesium Forum + OpenPlanetary after G3-1 merges | Medium |
| 8 | **Scientific communication** | `READY` | Explicit distinction of live, historical, static, model-derived, and unavailable data throughout drafts | Honest `jezero-route-b-coverage.png` description; fail-closed classification; non-NASA disclaimer | Keep monitoring future posts for overclaims | Retain checklist in PR template and outreach reviews | High *(ongoing)* |
| 9 | **Moderation readiness** | `READY WITH LIMITATIONS` | `CODE_OF_CONDUCT.md` & `SECURITY.md` drafted locally; no fake SLA/team | Clear scientific honesty, privacy, and responsible disclosure expectations | Not yet merged to `main`; GitHub Private Vulnerability Reporting toggle unverified | Merge G3-1 files; manually verify Security tab setting | **High** |
| 10 | **Long-term sustainability** | `READY` | Zero-cost architecture (`MARSIGHT_CLAUDE_ENABLED=false`), solo-realistic cadence, `0` paid dependencies | No hype treadmill, no spam, clear scope boundaries | Single maintainer capacity; Render free-tier wake latency | Keep cadence light (1 post/milestone); review PRs honestly without SLA promises | Medium |

---

## 12. Outstanding Dependencies

1. **Merge G3-1 documentation to `main`** (`CONTRIBUTING.md`, `docs/architecture.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `docs/DEVELOPMENT.md`, `docs/GETTING_STARTED.md`) so public visitors and Community Standards reflect accurate onboarding, conduct, and security docs.
2. **Manual GitHub Settings checks (owner only):** upload `docs/assets/marsight-social-preview.png`, confirm Private Vulnerability Reporting toggle under *Security*, and verify/create issue labels before publishing starter issues.
3. **Draft 6 refinement before publication:** update `docs/starter-issues.md` Draft 6 to cite `frontend/src/features/MissionPlanner.tsx:802` and Mission Planner briefing export rather than `MARSIGHT Intelligence` preview.
4. **First tagged beta pre-release (`v0.1.0-beta.1`)** recommended after G3-1 merges (separate approval required).
5. **`README.md` freeze:** remains in effect until project completion; Draft 5 stays deferred.
6. **Cross-browser / mobile QA & runtime reduced-motion emulation:** remain unverified and should continue to be disclosed honestly in outreach.

---

## 13. Publication Approval Checklist (Before Any External Action)

- [ ] G3-1 files merged to `main` and Community Standards show `8/8` core items.
- [ ] `docs/assets/marsight-social-preview.png` uploaded manually and `og:image` verified.
- [ ] GitHub Private Vulnerability Reporting status verified in repository *Security* tab.
- [ ] Draft 6 in `docs/starter-issues.md` updated to reference `frontend/src/features/MissionPlanner.tsx:802` before posting as an issue.
- [ ] Owner explicitly approves **each** Discussion post (`B1`, `B2`, `B3`) prior to publishing.
- [ ] Owner explicitly approves **each** external post (`Cesium`, `OpenPlanetary`, `CNG/STAC`, `Dev.to`, `LinkedIn`, conditional `Show HN`) prior to sending.
- [ ] Before posting on Reddit (`r/gis`, `r/opensource`, `r/webdev`), re-check current subreddit sidebar rules and confirm active non-promotional participation history.
- [ ] Keep `MARSIGHT_CLAUDE_ENABLED=false`, zero paid services, and non-NASA disclaimers intact in every public post.
- [ ] Maintain zero artificial stars, vote solicitation, fake Q&A, or fabricated co-authorship.
