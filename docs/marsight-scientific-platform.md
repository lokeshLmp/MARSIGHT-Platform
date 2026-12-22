# MARSIGHT — Multi-Region Scientific Data & Route Evaluation Reference

## 1. Multi-Region Exploration Architecture

`frontend/src/shared/marsRegions.ts` defines a unified regional schema used consistently across the Mars Map, Terrain Explorer, Mission Planner, Environmental Context Panel, and Mission Briefing Exporter:

| Region | Role | Primary Verified COG DTM | Extent (`lon/lat`) | Coverage Highlights & Honest Gaps |
|---|---|---|---|---|
| **Jezero Crater** | Primary Demonstration Mission | `DTEEC_002387_1985_003798_1985_A01` (`1.02 m/px` native; `4.08 m` @ `4×` overview) | `77.15°–77.72° E`, `18.20°–18.75° N` | 0.25 m/px HiRISE + 6 m/px CTX site mosaics, 6 HiRISE DTMs, 39+ CTX DTMs (`J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W` ~`20.12 m/px` regional CTX alt), THEMIS Day IR, SIM 3292 1:20M geology. Route A (Butler → Three Forks → Bright Angel) is `6.61 km` with `100%` sampled coverage (`58/58`) and `Elevated terrain concern` (`15.62°` peak slope); sampled points do not certify continuous corridor safety. |
| **Gale Crater / Mount Sharp** | Secondary Exploration Region | `DTEEC_019698_1750_019988_1750_U01` (`1.01 m/px`) | `137.00°–137.90° E`, `5.50°S–4.30°S` | Gale CTX mosaic (~6 m/px), 19 STAC HiRISE DTMs (Mount Sharp foothills), CTX DTMs (~20 m/px), THEMIS Day IR. No bundled Trek sub-metre HiRISE base mosaic tile layer. |
| **South Polar Residual Cap** | Secondary & COG Validation Region | `DTEPD_076532_0920_076203_0920_A01` (`2.01 m/px`) | `116.80°W–112.10°W`, `88.05°S–87.80°S` | Polar Stereographic `2287×4969` HiRISE COG (PDS benchmark + live `/vsicurl/` read). Zero USGS CTX DTMs (`matched: 0`) and THEMIS Day IR unavailable beyond `±65°`. |

## 2. Scientific Data Sources & Provenance Table

| Category | Dataset / Product | Provider / Mission | Resolution / Scale | Coordinate / Vertical Ref | Limitations |
|---|---|---|---|---|---|
| **Optical** | Viking VIS Global Color Mosaic | NASA/JPL/USGS (Mars Trek) | `232 m/px` (WMTS z≤7) | Mars 2000 Equirectangular | Visual reflectance only; no elevation encoding. |
| **Optical** | Murray Lab Global CTX Mosaic | Caltech / USGS OnMars | `~5–6 m/px` (z≤12) | GCS_Mars_2000_Sphere (512 px) | Uncontrolled strip mosaic; potential 10s-of-metres offset vs SOCET DTMs. |
| **Optical** | Jezero HiRISE (`jez_hirise`) & Site CTX (`jez_ctx`, `gale_ctx`) | U of A / USGS / NASA Trek | `0.25 m/px`, `6 m/px` | Mars 2000 Equirectangular | Spatially bounded rectangles only; reflectance only. |
| **Topographic** | MOLA & MOLA+HRSC Color Relief | MGS / MEX / USGS (Mars Trek) | `463 m/px`, `200 m/px` | Mars 2000 Equirectangular | Visual RGB hillshade tiles only; not raw elevation arrays. |
| **Topographic** | USGS STAC HiRISE & CTX DTMs (Remote COG) | USGS Astrogeology / U of A | `~1–2 m/px` (HiRISE), `~20 m/px` (CTX) | Per-product projected CRS (`Mars (2015) Sphere / Ocentric Equirectangular` or `South Polar`); MOLA equipotential aeroid (~100 m horizontal control) | Local strip coverage only; `NoData` (`-3.40282e38`) gaps preserved as `null`; sub-pixel boulders undetectable. |
| **Thermal** | THEMIS Day IR Controlled Mosaic v2 | ASU / NASA Odyssey (Trek) | `100 m/px` (WMTS z≤9) | Mars 2000 Equirectangular (`65°S–65°N` only) | Daytime IR brightness composite only; absent at polar latitudes `> ±65°`. |
| **Geological** | USGS Global Geologic Map (SIM 3292) | Tanaka et al. (2014) / USGS | `1:20,000,000` | Mars 2000 Equirectangular (CORS relay) | Generalized planetary-scale map; invalid for local rover hazard identification. |

## 3. COG Processing & Terrain Evaluation Workflow

- **Bounded `/vsicurl/` Range Reads (`backend/science_api/terrain_processing.py`)**: Reads GDAL headers and bounded tile windows (`<= 128×128` for Horn 3×3 derivatives; single nearest-pixel strips or COG internal-tile clusters for profiles and multi-km traverses). When a route spans `> 6` full-resolution internal tiles, the evaluator automatically selects the coarsest-needed embedded COG overview pyramid and reports both `overview_factor_used` and effective `resolution_m`.
- **Slope, Aspect, Hillshade & NoData Integrity**: Uses Horn's 3×3 finite differences scaled in projected CRS metric coordinates. Cells equal to `src.nodata` or non-finite values, along with any 3×3 neighborhood touching `NoData` or raster borders, return `null` rather than `0`.
- **Explainable Route Cost & Classification (`backend/science_api/route_evaluation.py`)**:
  - Endpoints: `POST /api/v1/routes/evaluate` and `POST /api/v1/routes/compare`.
  - Computes Mars 2000 IAU ellipsoid (`3,396,190 m × 3,376,200 m`) Vincenty leg distances, interval gain/loss/slope/RMS roughness across sampled points, coverage fraction (`valid / requested`), and separated Breakdown Sections: Measured Terrain, Derived Impedance/Effort, User Preferences, Model Assumptions, Uncertainty, and Unavailable Evidence.
  - Permitted classifications: `Evaluated with available terrain data`, `Elevated terrain concern`, `Incomplete terrain evidence`, `Not evaluated`, `Requires additional observation`. Never certifies safety or traversability.

## 4. Verification & Reproducibility

- Backend suite (mocked + synthetic GeoTIFF): `python -m unittest discover -s backend/tests -t . -v`
- Frontend suite: `npm --prefix frontend test`
- Live COG verification probes confirm live STAC discovery and S3 `/vsicurl/` processing on `DTEPD_076532_0920_076203_0920_A01`, `DTEEC_002387_1985_003798_1985_A01`, `J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W`, `DTEEC_048842_1985_048908_1985_U01`, and `DTEEC_019698_1750_019988_1750_U01` when outbound HTTPS access to USGS STAC and `astrogeo-ard.s3-us-west-2.amazonaws.com` is available.
- Keep `MARSIGHT_CLAUDE_ENABLED=false` unless explicitly authorized with backend credentials.
