import type { BackendHealth } from '../apiClient'

export type FeatureState = 'IMPLEMENTED' | 'EXPERIMENTAL' | 'MOCK' | 'PLANNED'
export type DataState = 'connected' | 'sample' | 'not_connected' | 'unknown'

export interface FeatureStatus {
  id: string
  label: string
  state: FeatureState
  dataState: DataState
  description: string
  source?: { label: string; url: string; retrievedAt?: string }
  limitations: string[]
}

export function buildFeatureStatuses(health: BackendHealth | null): FeatureStatus[] {
  const apiReachable = Boolean(health)
  const rasterReady = health?.raster?.status === 'ready'
  const stacConfigured = Boolean(health?.datasets?.stac_configured)
  const aiEnabled = Boolean(health?.ai?.enabled)

  return [
    {
      id: 'planetary-map',
      label: 'Mars intelligence map',
      state: 'IMPLEMENTED',
      dataState: 'connected',
      description:
        'Interactive 3D Mars globe on the Mars 2000 ellipsoid streaming NASA Mars Trek Viking VIS imagery with coordinate picking and STAC footprint overlays.',
      source: { label: 'NASA Mars Trek', url: 'https://trek.nasa.gov/mars/' },
      limitations: [
        'Streams a global visual mosaic (232 m/px), not an elevation raster.',
        'Individual DTM terrain pixels require a registered backend raster.',
      ],
    },
    {
      id: 'dataset-discovery',
      label: 'Dataset discovery',
      state: 'IMPLEMENTED',
      dataState: apiReachable && stacConfigured ? 'connected' : 'unknown',
      description:
        'Searches USGS Astrogeology STAC collections (HiRISE & CTX DTMs) by bounding box and inspects remote GeoTIFF header metadata on demand.',
      source: { label: 'USGS Astrogeology STAC', url: 'https://stac.astrogeology.usgs.gov/' },
      limitations: [
        'Catalogue queries depend on USGS STAC uptime.',
        'Discovered footprints are metadata only until a raster is processed.',
      ],
    },
    {
      id: 'terrain-analysis',
      label: 'Terrain & geology',
      state: 'IMPLEMENTED',
      dataState: rasterReady ? 'connected' : apiReachable ? 'not_connected' : 'unknown',
      description:
        'Computes NoData-aware elevation statistics, Horn 3×3 slope/aspect/hillshade windows, elevation profiles, and product provenance for the approved HiRISE DTM.',
      source: { label: 'USGS Mars HiRISE DTM', url: 'https://stac.astrogeology.usgs.gov/docs/data/mars/hirise_dtms/' },
      limitations: [
        rasterReady
          ? 'Live pixel analysis active for DTEPD_076532_0920_076203_0920_A01.'
          : 'Live raster endpoints await MARSIGHT_DTM_PATH configuration on the API host.',
      ],
    },
    {
      id: 'route-planning',
      label: 'Mission route planner',
      state: 'EXPERIMENTAL',
      dataState: apiReachable ? 'connected' : 'sample',
      description:
        'Computes Mars 2000 ellipsoid Vincenty geodesic distances, leg bearings, and STAC dataset coverage checks alongside documented surface planning baselines.',
      limitations: [
        'Geodesic distances are exact on the Mars ellipsoid; arbitrary routes do not compute pixel-level slope hazards without local DTMs.',
        'Human mission baselines are documented reference constants or illustrative models, not crew safety certifications.',
      ],
    },
    {
      id: 'mission-assistant',
      label: 'AI research assistant',
      state: aiEnabled ? 'IMPLEMENTED' : 'EXPERIMENTAL',
      dataState: aiEnabled && rasterReady ? 'connected' : 'not_connected',
      description:
        'Backend-only Claude interpretation grounded exclusively in measured backend raster statistics, derivative windows, and profile samples.',
      limitations: [
        aiEnabled
          ? 'Interpretations require independent scientific verification.'
          : 'Requires backend ANTHROPIC_API_KEY, MARSIGHT_CLAUDE_ENABLED=true, and a configured HiRISE raster.',
      ],
    },
  ]
}
