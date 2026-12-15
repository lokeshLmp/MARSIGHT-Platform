# MARSIGHT Intelligence Architecture & Operational Reference

MARSIGHT Intelligence (`frontend/src/features/MarsIntelligenceWorkspace.tsx` and `backend/app/intelligence.py`) provides a tool-grounded planetary science workspace integrated directly into the MARSIGHT shell immediately below Mission Planner.

## 1. Architecture Overview

The backend separates scientific retrieval from optional language-model synthesis across four layers:

1. **Controlled Tool Selection (`plan_tools_for_query`)**: Inspects the prompt and active UI context (`selected_coord`, `exploration_level`, `camera_altitude_km`, `active_layer`, `selected_item_id`, `terrain_window`, `elevation_profile`, `waypoints`) and selects up to `MAX_TOOL_CALLS_PER_TURN` (4) allowlisted tools. Purely conceptual planetary questions trigger zero STAC requests.
2. **Authoritative MARSIGHT Scientific Tool Execution (`execute_scientific_tools`)**: Executes read-only, schema-validated tool adapters against existing MARSIGHT services:
   - `search_mars_datasets` -> USGS Astrogeology STAC (`/datasets` service across `mro_hirise_socet_dtms`, `mro_ctx_controlled_usgs_dtms`, `mro_hirise_uncontrolled_observations`).
   - `get_dataset_metadata` -> GeoTIFF header reader (`make_reader` / `build_dtm_metadata`) over allowlisted HTTPS COG URLs.
   - `inspect_observation_provenance` -> STAC provenance, registered `DTEPD_076532_0920_076203_0920_A01` metadata, and documented collection limitations.
   - `get_registered_dtm_statistics` -> Local host-raster population statistics when `MARSIGHT_DTM_PATH` is configured (explicitly reports `unavailable` / `unconfigured` when absent).
   - `sample_terrain_window` -> Summarizes active Terrain Explorer windows or runs bounded `32x32` Horn 3x3 `/vsicurl/` COG sampling (`analyze_remote_cog_window_at`).
   - `analyze_elevation_profile` -> Summarizes active elevation profiles or runs bounded 64-sample `remote_cog_profile_between` along mission waypoints.
   - `assess_coverage_and_limitations` -> Reports active basemap constraints (including `±65°` THEMIS Day IR bounds, Viking `232 m/px` max zoom `7`, MOLA ~100 m control accuracy, and optical strip vs elevation DTM separation).
3. **Evidence & Citations**: Produces traceable `CitationReference` records (`dataset_id`, `source_organization`, `observation_id`, `api_resource`, and direct `source_url`) derived strictly from executed tools—never invented by the language model.
4. **Structured Response Synthesis**:
   - **Default (`MARSIGHT_CLAUDE_ENABLED=false`)**: Zero Anthropic calls are made. The backend compiles an evidence-only `StructuredScientificAnswer` (`provider_status="disabled"`) detailing tool outputs, measured values, provenance, and limitations.
   - **Optional Claude Mode (`MARSIGHT_CLAUDE_ENABLED=true` with backend `ANTHROPIC_API_KEY`)**: Calls `anthropic.AsyncAnthropic` on the server using only compact `measured_context` JSON and recent sanitized conversation turns, validating structured JSON against `StructuredScientificAnswer`.

## 2. Endpoints

- `GET /api/assistant/tools` — Lists all 7 allowlisted scientific tools and backing API resources.
- `POST /api/assistant/query` — Synchronous structured response (`IntelligenceQueryResponse`). Setting `require_llm=true` returns HTTP `503` when Claude is disabled.
- `POST /api/assistant/query/stream` — Server-Sent Events stream emitting `status`, `tool_start`, `tool_result`, `result`, and `error` events without exposing private chain-of-thought.
- `POST /api/assistant/terrain-summary` — Preserved registered-DTM summary route (returns HTTP `503` when `MARSIGHT_CLAUDE_ENABLED=false` or `MARSIGHT_DTM_PATH` is unset).

## 3. Environment Variables & Local Activation

| Variable | Default | Purpose |
|---|---|---|
| `MARSIGHT_CLAUDE_ENABLED` | `false` | Master switch for outbound Anthropic API calls (`false` by default). |
| `ANTHROPIC_API_KEY` | empty | Backend-only secret credential; never exposed to `frontend/` or API responses. |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | Configured Claude model identifier used when enabled. |
| `MARSIGHT_CLAUDE_PROJECT_CAP_USD` | `5` | Informational budget threshold (authoritative cap enforced in Anthropic Console). |
| `MARSIGHT_DTM_PATH` | empty | Optional host path to canonical South Polar HiRISE DTM GeoTIFF (`DTEPD_076532_0920_076203_0920_A01`). |
| `MARSIGHT_STAC_URL` | `https://stac.astrogeology.usgs.gov/api` | USGS Astrogeology STAC discovery base URL. |

To test Claude narrative synthesis locally without altering production:

1. Create an untracked `.env` from `.env.example` (never commit `.env`).
2. Set `MARSIGHT_CLAUDE_ENABLED=true` and add a valid backend `ANTHROPIC_API_KEY`.
3. Install `backend/requirements-ai.txt` and start Uvicorn with `--env-file .env`.

## 4. Security Boundaries & Limitations

- **Strict validation**: Request models reject extra fields (`extra="forbid"`), bound message length (`<= 1500` chars), history turns (`<= 12`), and coordinate ranges.
- **No arbitrary execution**: Only the 7 typed read-only functions run on the server; no shell execution, eval, or unvalidated URL fetching is permitted (remote COG reads enforce the host allowlist in `raster_meta.py`).
- **Rate limiting**: Process-local per-client rate limiters enforce `15` tool queries/minute and `5` Claude synthesis calls/minute (with bounded `512`-client tracking) on `/api/assistant/query*`, plus `3` requests/minute on `/api/assistant/terrain-summary`.
- **Safe Markdown rendering**: `frontend/src/features/SafeMarkdown.tsx` renders text into React nodes directly without `dangerouslySetInnerHTML`, restricting links to `http://` and `https://`.
- **Persistence without DB**: Conversation threads are isolated and stored client-side in browser `localStorage` (`marsight-intelligence-conversations-v1`, capped at 16 conversations / 40 messages each).
- **Decision-support boundary**: No output constitutes landing certification, terrain traversability approval, or astronaut safety clearance.
