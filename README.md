<div align="center">

# MARSIGHT

### An Integrated Mars Exploration Planning System

**Explore. Analyze. Interpret. Plan.**

A planetary exploration platform combining 3D Mars visualization, geospatial intelligence, terrain analysis, scientific data discovery, and AI-assisted interpretation in one integrated environment.

[**Launch Live Platform**](https://marsight-platform-web.onrender.com/) · [**Platform Repository**](https://github.com/lokeshLmp/MARSIGHT-Platform) · [**Research Repository**](https://github.com/lokeshLmp/MARSIGHT)

</div>

---

## 01 — The Vision

Mars exploration is fundamentally a problem of understanding an unfamiliar planetary environment through incomplete, heterogeneous, and spatially distributed scientific observations.

Orbital imagery, elevation models, geological observations, terrain characteristics, and mission constraints each describe a different aspect of the Martian surface. Interpreting these sources independently makes it difficult to develop a unified understanding of a region.

**MARSIGHT addresses this challenge by bringing planetary data exploration, terrain intelligence, scientific interpretation, and mission-planning concepts into a unified digital environment.**

The objective is to transform complex Mars datasets into an interactive and traceable exploration workflow.

Rather than presenting planetary data as isolated visualizations, MARSIGHT is designed around the relationship between:

- Planetary observations
- Geospatial datasets
- Terrain characteristics
- Scientific objectives
- Exploration constraints
- Mission-planning decisions

The platform is being developed as an extensible foundation for interactive planetary exploration and research.

## 02 — Platform Capabilities

### Planetary Visualization

An interactive three-dimensional Mars environment powered by CesiumJS.

- Explore the Martian globe.
- Switch between available planetary visualization layers.
- Navigate and inspect planetary regions.
- Connect the global visualization experience with regional exploration modules.

### Mars Intelligence Map

A geospatial exploration interface for investigating Mars and discovering relevant scientific datasets.

- Explore regions of scientific interest.
- Discover available planetary observations.
- Inspect dataset metadata and spatial coverage.
- Connect regional exploration with terrain-analysis workflows.

### Terrain & Geology Intelligence

A terrain-analysis environment built around Mars Digital Terrain Models.

- Inspect elevation information.
- Analyze supported terrain derivatives.
- Explore terrain windows.
- Examine slope and aspect characteristics.
- Generate hillshade visualizations where supported by the processing pipeline.

### Elevation Profile Analysis

Investigate elevation variation along a selected terrain profile.

- Sample elevation values along a profile.
- Examine changes in terrain elevation.
- Evaluate profile measurements within the supported raster coordinate system.
- Preserve the distinction between measured raster values and derived visual interpretations.

### Mission Route Planner

An exploration-planning interface designed to connect terrain understanding with mission objectives.

The broader planning direction includes:

- Route exploration.
- Distance and terrain considerations.
- Hazard-awareness concepts.
- Science-objective prioritization.
- Mobility and mission constraints.

Route-planning outputs should be interpreted as exploratory planning information, not validated rover navigation or operational safety instructions.

### Astronaut Survival & EVA

A mission-oriented environment for exploring astronaut operations and environmental considerations.

The module is part of the platform's broader mission-planning vision. Its interface and planning concepts should not be interpreted as validated life-support engineering or human-survival predictions.

### AI Science Assistant

An optional AI-assisted research interface designed to interpret structured terrain information produced by the scientific backend.

Its intended workflow is:

1. Obtain supported terrain measurements.
2. Construct a structured terrain summary.
3. Submit the summary to the configured AI provider.
4. Generate contextual explanations.
5. Keep AI-generated interpretation separate from measured scientific results.

AI is an interpretation layer, not a replacement for scientific computation.

### Scientific Data Catalogue

A centralized interface for exploring planetary datasets and their associated metadata.

- Discover supported collections.
- Inspect dataset identifiers.
- Examine available metadata.
- Understand data provenance.
- Distinguish dataset discovery from actual raster availability.

---

## 03 — Scientific Data Infrastructure

MARSIGHT integrates with planetary science data infrastructure, with a focus on Mars terrain products.

| Data infrastructure | Role |
|---|---|
| USGS Astrogeology STAC | Planetary dataset discovery and metadata |
| HiRISE | High-resolution Mars imaging and terrain products |
| Context Camera (CTX) | Additional Mars orbital observations and terrain products |
| GeoTIFF | Geospatial raster representation |
| Planetary coordinate systems | Spatial referencing and measurement interpretation |

### Data discovery and processing

The platform uses the USGS Astrogeology STAC infrastructure to discover planetary datasets.

A critical distinction is maintained between:

- A dataset being discoverable.
- Its metadata being accessible.
- Its raster asset being accessible.
- Its raster being supported by the processing pipeline.

These are separate technical stages. Discovering a dataset does not automatically establish that its raster can be processed.

This distinction is important for scientific reproducibility and accurate reporting.

---

## 04 — Scientific Computing & Terrain Processing

The backend provides geospatial processing capabilities for supported Mars Digital Terrain Models.

### Elevation statistics

For valid raster measurements, the processing pipeline supports:

| Measurement | Description |
|---|---|
| Minimum | Lowest valid elevation |
| Maximum | Highest valid elevation |
| Mean | Average valid elevation |
| Standard deviation | Statistical variation of valid elevations |
| Valid pixels | Number of usable raster cells |
| NoData pixels | Number of excluded raster cells |

### Terrain derivatives

Supported processing operations include:

- Slope estimation using a Horn-style neighbourhood method.
- Aspect calculation.
- Hillshade generation.
- Elevation profile sampling.
- Bounded raster-window processing.

### Processing principles

The scientific processing architecture emphasizes:

**Raster validation**  
Input raster metadata and supported properties are checked before processing.

**NoData-aware computation**  
Invalid or missing raster values are excluded from applicable measurements.

**Spatial awareness**  
Coordinate reference systems and measurement units are considered when interpreting terrain measurements.

**Bounded processing**  
Raster windows are processed without requiring every operation to load an entire large dataset into memory.

**Data provenance**  
Scientific outputs should remain traceable to their source datasets and processing context.

**Interpretation boundaries**  
Measured values, derived terrain products, and AI-generated explanations are treated as different categories of information.

---

## 05 — System Architecture

MARSIGHT follows a frontend/backend architecture that separates interactive visualization from scientific computation.

```text
                     MARSIGHT PLATFORM
                            |
              +-------------+-------------+
              |                           |
       FRONTEND APPLICATION        BACKEND SERVICES
              |                           |
       React + TypeScript               FastAPI
              |                           |
           Vite                         Pydantic
              |                           |
          CesiumJS                 Scientific Processing
              |                           |
       Interactive UI              Rasterio / GDAL
              |                           |
       Mars Exploration             NumPy Computation
              |                           |
       REST API Communication <----------+
                                          |
                              USGS Astrogeology STAC
                                          |
                               Mars Terrain Datasets
                                          |
                              Optional AI Integration
```

### Frontend

The frontend is responsible for:

- Interactive planetary visualization.
- User interface and application navigation.
- Scientific data presentation.
- Terrain exploration workflows.
- API communication.
- Interactive mission-planning interfaces.

### Backend

The backend is responsible for:

- REST API services.
- Dataset discovery.
- Raster metadata inspection.
- Terrain-window processing.
- Elevation statistics.
- Profile generation.
- Optional AI-assisted interpretation.

### Architectural separation

The separation of visualization and computation allows the platform to evolve independently on both sides.

The frontend can introduce new exploration interfaces without embedding scientific processing logic into the browser, while the backend can extend its dataset and processing capabilities without redesigning the entire application.

---

## 06 — Technology Stack

| Engineering area | Technology |
|---|---|
| Frontend framework | React |
| Programming language | TypeScript |
| Build system | Vite |
| 3D planetary visualization | CesiumJS |
| Styling | CSS, Tailwind CSS |
| Backend framework | Python, FastAPI |
| Data validation | Pydantic |
| Geospatial processing | Rasterio |
| Geospatial infrastructure | GDAL |
| Scientific computation | NumPy |
| Dataset discovery | USGS Astrogeology STAC |
| Raster format | GeoTIFF |
| AI integration | Anthropic Python SDK |
| AI provider | Claude |
| Deployment | Render |

---

## 07 — API Architecture

The backend exposes REST endpoints for service health, dataset discovery, terrain processing, and optional AI interpretation.

### Core endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Service health and configuration status |
| GET | `/datasets` | Planetary dataset discovery |
| GET | `/dtm/{item_id}/metadata` | Terrain dataset metadata |
| GET | `/api/v1/dtm/{item_id}/statistics` | Elevation statistics |
| GET | `/api/v1/dtm/{item_id}/window` | Registered-raster window analysis |
| GET | `/api/v1/dtm/{item_id}/profile` | Registered-raster elevation profile |
| GET | `/api/v1/dtm/{item_id}/cog-window` | Remote Cloud Optimized GeoTIFF window processing |
| GET | `/api/v1/dtm/{item_id}/cog-profile` | Remote Cloud Optimized GeoTIFF profile processing |
| POST | `/api/assistant/terrain-summary` | Optional AI-assisted terrain interpretation |

Some processing endpoints depend on raster registration, dataset availability, and upstream asset accessibility. Their availability is therefore data-dependent.

### API documentation

The FastAPI application provides an interactive Swagger interface at:

`/docs`

For the deployed backend:

[**Open MARSIGHT API Documentation**](https://marsight-platform-api.onrender.com/docs)

---

## 08 — Deployment Architecture

MARSIGHT uses independently deployed frontend and backend services.

| Service | Deployment | Responsibility |
|---|---|---|
| Frontend | Render Static Site | React application and interactive visualization |
| Backend | Render Web Service | FastAPI, dataset discovery, and scientific processing |

### Live environment

**Production frontend**

https://marsight-platform-web.onrender.com/

**Backend health**

https://marsight-platform-api.onrender.com/health

**API documentation**

https://marsight-platform-api.onrender.com/docs

The frontend communicates with backend services through HTTPS-based API requests.

---

## 09 — Local Development

### Prerequisites

- Git
- Node.js and npm
- Python
- Required Python geospatial dependencies

### Clone the repository

```bash
git clone https://github.com/lokeshLmp/MARSIGHT-Platform.git

cd MARSIGHT-Platform
```

### Frontend setup

```bash
cd frontend

npm install

npm run dev
```

The frontend development server is available at:

`http://localhost:5173`

### Backend setup

From the repository root:

```powershell
python -m venv .venv

.\.venv\Scripts\Activate.ps1

pip install -r backend/requirements.txt

uvicorn backend.main:app --reload
```

The backend development server is available at:

`http://127.0.0.1:8000`

Interactive API documentation:

`http://127.0.0.1:8000/docs`

### Configuration

Some scientific processing workflows require an appropriately configured and supported raster dataset.

The optional AI integration requires the relevant backend-side provider configuration. The core visualization and scientific processing architecture is designed to operate independently of the AI integration.

---

## 10 — Engineering Validation

MARSIGHT is developed with an emphasis on functional validation, frontend/backend integration, and scientific data handling.

### Recorded validation snapshot — 14 December 2026

| Validation area | Recorded result |
|---|---|
| Frontend automated tests | 11 passed |
| TypeScript type checking | Passed |
| Production frontend build | Passed |
| Backend automated tests | 55 passed, 1 skipped |
| Production browser inspection | Completed |
| Desktop and responsive layout checks | Completed |
| Production module walkthrough | Completed |
| Browser console errors during reported inspection | 0 |
| Failed HTTP requests during reported inspection | 0 |

The skipped backend test depends on a local raster fixture.

Production checks included the major exploration modules, planetary visualization controls, API connectivity, and available remote terrain-data workflows.

These results represent a recorded validation snapshot, not a guarantee that every external dataset, upstream service, or optional integration will always be available.

---

## 11 — Scientific Scope & Limitations

MARSIGHT is an exploratory planetary science and mission-planning platform.

Its outputs depend on the quality, coverage, accessibility, spatial reference systems, measurement units, and processing characteristics of the underlying datasets.

Important distinctions:

- Dataset discovery does not guarantee raster accessibility.
- Processing is dependent on supported raster products and available assets.
- Terrain derivatives depend on appropriate spatial and measurement assumptions.
- Elevation-profile distances depend on coordinate-system interpretation.
- AI-generated explanations are not independent scientific measurements.
- Exploratory route analysis does not establish rover traversability.
- The platform does not certify landing-site safety or predict astronaut survival.

The goal is to make scientific information more accessible while preserving the distinction between observation, computation, and interpretation.

---

## 12 — Research & Development Roadmap

The longer-term direction of MARSIGHT is to develop a more comprehensive planetary exploration environment.

Areas of continued development include:

- Expanded Mars terrain dataset coverage.
- Improved planetary coordinate transformations.
- More extensive terrain comparison capabilities.
- Enhanced geological and spatial intelligence.
- More sophisticated exploration-route evaluation.
- Improved scientific provenance and reproducibility.
- Deeper integration between scientific observations and mission-planning workflows.
- Further validation of AI-assisted scientific interpretation.
- Expanded mission simulation and EVA planning capabilities.

The roadmap is intended to evolve alongside the platform's scientific and engineering capabilities.

---

## 13 — Project Philosophy

MARSIGHT is built around five principles:

1. **Scientific traceability** — results should be connected to their underlying data.
2. **Engineering separation** — visualization, processing, and interpretation should have clear responsibilities.
3. **Responsible computation** — measurements and derived interpretations should not be confused.
4. **Extensibility** — new datasets and analytical capabilities should fit into a coherent architecture.
5. **Exploration-first design** — complex planetary information should be accessible through an intuitive interactive environment.

---

## 14 — References & Scientific Infrastructure

- [NASA Mars Exploration](https://science.nasa.gov/mars/)
- [USGS Astrogeology Science Center](https://astrogeology.usgs.gov/)
- [HiRISE — University of Arizona](https://www.uahirise.org/)
- [CesiumJS](https://cesium.com/platform/cesiumjs/)
- [React](https://react.dev/)
- [TypeScript](https://www.typescriptlang.org/)
- [FastAPI](https://fastapi.tiangolo.com/)
- [Rasterio](https://rasterio.readthedocs.io/)
- [GDAL](https://gdal.org/)
- [NumPy](https://numpy.org/)
- [Anthropic Documentation](https://docs.anthropic.com/)

---

<div align="center">

## MARSIGHT

### Making planetary exploration more accessible through science, computation, and intelligent engineering.

**An integrated environment for understanding the Red Planet.**

</div>
