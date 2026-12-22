# <div align="center">MARSIGHT</div>

<div align="center">

### An Integrated Mars Exploration Planning System

*Explore. Analyze. Understand Mars.*

A unified planetary exploration environment bringing together interactive 3D visualization, scientific terrain intelligence, geospatial analysis, and mission planning.

<br/>

**[Live Platform](https://marsight-platform-web.onrender.com/)** &nbsp; | &nbsp; **[Backend API](https://marsight-platform-api.onrender.com/)** &nbsp; | &nbsp; **[Source Code](https://github.com/lokeshLmp/MARSIGHT-Platform)**

<br/>

Planetary Science &nbsp; · &nbsp; Geospatial Intelligence &nbsp; · &nbsp; Exploration Technology

</div>

---

## Overview

MARSIGHT is an integrated planetary exploration platform designed to make the exploration and analysis of Mars more accessible through modern visualization technologies and scientific data infrastructure.

It brings together planetary surface visualization, digital terrain analysis, geospatial data processing, and exploration planning in a unified digital environment.

The platform focuses on transforming complex planetary datasets into meaningful interactive experiences while maintaining scientific context, data provenance, and technical reliability.

## Core Capabilities

<table>
<tr>
<td width="50%" valign="top">

### 01 / Planetary Visualization

- Interactive 3D Mars globe.
- CesiumJS-powered visualization.
- Planetary surface navigation.
- Terrain-aware exploration.

</td>
<td width="50%" valign="top">

### 02 / Terrain Intelligence

- Digital Terrain Model integration.
- Elevation analysis.
- Geospatial raster processing.
- Terrain profiling and interpretation.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 03 / Scientific Data

- USGS Astrogeology integration.
- STAC-based dataset discovery.
- Cloud Optimized GeoTIFF support.
- Planetary dataset provenance.

</td>
<td width="50%" valign="top">

### 04 / Mission Planning

- Integrated exploration workflows.
- Geographical exploration context.
- Terrain-informed planning.
- Scientific exploration insights.

</td>
</tr>
</table>

### 05 / MARSIGHT Intelligence

An AI-assisted scientific exploration environment designed to support information discovery, structured analysis, and evidence-grounded exploration workflows.

AI-generated information is intended to support scientific exploration rather than replace authoritative scientific validation.

---

## System Architecture

MARSIGHT follows a modular architecture integrating the frontend visualization environment, scientific backend, geospatial processing services, and external planetary data infrastructure.

```mermaid
flowchart TB
    U["User"]

    subgraph FRONTEND["Frontend Layer"]
        UI["React + TypeScript"]
        GLOBE["CesiumJS Mars Globe"]
        PLAN["Mission Planning"]
        INT["Intelligence Workspace"]
    end

    subgraph BACKEND["Backend Layer"]
        API["FastAPI"]
        GEO["Geospatial Processing"]
        TERRAIN["Terrain Analysis"]
        DATA["Scientific Data Services"]
    end

    subgraph DATA_LAYER["Planetary Data Infrastructure"]
        STAC["USGS Astrogeology STAC"]
        COG["Cloud Optimized GeoTIFF"]
        DTM["Mars Terrain Datasets"]
    end

    AI["Optional AI Provider"]

    U --> UI
    UI --> GLOBE
    UI --> PLAN
    UI --> INT
    UI <--> API

    API --> GEO
    API --> TERRAIN
    API --> DATA

    DATA --> STAC
    DATA --> COG
    COG --> DTM

    API -.-> AI

    classDef frontend fill:#17324d,stroke:#4d8db8,color:#ffffff
    classDef backend fill:#263b35,stroke:#65a58a,color:#ffffff
    classDef data fill:#49352b,stroke:#c58a65,color:#ffffff
    classDef external fill:#343047,stroke:#9181c7,color:#ffffff

    class UI,GLOBE,PLAN,INT frontend
    class API,GEO,TERRAIN,DATA backend
    class STAC,COG,DTM data
    class AI external
```


## Technology Stack

| Category | Technology |
|:--|:--|
| Frontend | React, TypeScript, Vite |
| Styling | Tailwind CSS |
| 3D Visualization | CesiumJS |
| Backend | Python, FastAPI |
| Geospatial Processing | Rasterio, GDAL, NumPy |
| Data Validation | Pydantic |
| Planetary Data | USGS Astrogeology STAC |
| Scientific Formats | GeoTIFF, COG, DTM |
| AI Integration | Optional server-side AI provider |
| Deployment | Render |

## Scientific Data Infrastructure

MARSIGHT is designed to work with established planetary science datasets and geospatial technologies.

| Source / Technology | Purpose |
|:--|:--|
| USGS Astrogeology | Planetary data infrastructure |
| HiRISE | High-resolution Mars imaging and terrain products |
| CTX | Contextual Mars surface imagery |
| Digital Terrain Models | Elevation and surface analysis |
| STAC | Structured scientific dataset discovery |
| Cloud Optimized GeoTIFF | Efficient geospatial raster access |

Dataset availability, resolution, coverage, and processing capabilities depend on the source products.

## Engineering Principles

- **Scientific Integrity** — Preserve source attribution and distinguish observations from interpretations.
- **Modularity** — Separate visualization, data processing, and intelligence services.
- **Performance** — Optimize scientific data access and processing.
- **Reliability** — Validate inputs and handle unavailable resources gracefully.
- **Security** — Keep sensitive credentials and provider configuration server-side.
- **Accessibility** — Present complex planetary information through an intuitive interface.

## Getting Started

### Prerequisites

- Node.js and npm
- Python 3.11+
- Git

### Clone the Repository

```bash
git clone https://github.com/lokeshLmp/MARSIGHT-Platform.git
cd MARSIGHT-Platform
```

### Frontend

Run the following from the frontend application directory:

```bash
npm install
npm run dev
```

### Backend

Create and activate a Python virtual environment from the backend application directory:

```bash
python -m venv .venv
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Start the API using the project's configured FastAPI entry point:

```bash
uvicorn main:app --reload
```

> **Note:** Adjust the working directories, dependency manifests, and application entry point to match the repository's actual structure.

## Deployment

| Service | Environment |
|:--|:--|
| Web Application | [MARSIGHT Web](https://marsight-platform-web.onrender.com/) |
| Backend API | [MARSIGHT API](https://marsight-platform-api.onrender.com/) |

The frontend and backend are deployed as separate services. Production configuration is managed through environment variables and service-level configuration.

## Project Scope

MARSIGHT is an independent planetary exploration software project developed in connection with the NASA Space Apps Challenge 2026.

It is not an official NASA product, NASA-operated mission system, or substitute for validated scientific research.

The platform is intended to support interactive exploration, geospatial analysis, scientific data accessibility, and exploration planning.

## Roadmap

MARSIGHT's continuing development focuses on:

- Advanced planetary surface intelligence.
- Deeper terrain analysis capabilities.
- Expanded scientific dataset integration.
- Improved exploration planning workflows.
- Evidence-grounded intelligence capabilities.
- Enhanced planetary visualization.

## Acknowledgements

Built upon the work and technologies of the planetary science and open-source communities:

- NASA Space Apps Challenge
- USGS Astrogeology Science Center
- HiRISE
- Mars Reconnaissance Orbiter / CTX
- CesiumJS
- Open-source scientific Python ecosystem

---

<div align="center">

### MARSIGHT

**Advancing the way we explore, analyze, and understand Mars.**

<br/>

Created by **Lokesh Patil**

[GitHub](https://github.com/lokeshLmp) · [LinkedIn](https://www.linkedin.com/in/lokesh-patil-548267331/)

</div>
