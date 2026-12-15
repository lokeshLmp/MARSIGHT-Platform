import type { ConnectivitySnapshot } from '../apiConnectivity'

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

export function buildFeatureStatuses(connectivity: ConnectivitySnapshot): FeatureStatus[] {
  const health = connectivity.health
  const apiOnline = connectivity.phase === 'online' || connectivity.phase === 'degraded'
  const stacConfigured = Boolean(health?.datasets?.stac_configured)
  const rasterReady = health?.raster?.status === 'ready'
  const aiEnabled = Boolean(health?.ai?.enabled)

  return [
    {
      id: 'planetary-map',
      label: 'Mars intelligence map',
      state: 'IMPLEMENTED',
      dataState: 'connected',
      description:
        'Interactive 3D Mars 2000 ellipsoid globe with NASA Mars Trek Viking VIS & MOLA Shaded Relief layers, rover sites, and STAC footprint overlays.',
      source: { label: 'NASA Mars Trek', url: 'https://trek.nasa.gov/mars/' },
      limitations: [
        'Basemaps provide visual optical & shaded relief tiles, not raw pixel elevation values.',
      ],
    },
    {
      id: 'dataset-discovery',
      label: 'Scientific data catalogue',
      state: 'IMPLEMENTED',
      dataState: apiOnline && stacConfigured ? 'connected' : apiOnline ? 'not_connected' : 'unknown',
      description:
        'Paginated USGS Astrogeology STAC discovery (HiRISE & CTX DTMs) and on-demand remote GeoTIFF header verification.',
      source: { label: 'USGS Astrogeology STAC', url: 'https://stac.astrogeology.usgs.gov/' },
      limitations: [
        'Catalogue discovery depends on USGS STAC availability.',
      ],
    },
    {
      id: 'terrain-analysis',
      label: 'Terrain & geology intelligence',
      state: 'IMPLEMENTED',
      dataState: apiOnline ? 'connected' : 'unknown',
      description:
        rasterReady
          ? 'Full-raster HiRISE statistics, Horn 3×3 slope/aspect/hillshade windows, slope-class morphology, and transects active.'
          : 'Live bounded Horn 3×3 terrain windows, slope morphology, and elevation transects via validated remote USGS COG range requests.',
      source: { label: 'USGS Mars HiRISE DTM', url: 'https://stac.astrogeology.usgs.gov/docs/data/mars/hirise_dtms/' },
      limitations: [
        rasterReady
          ? 'Host raster configured.'
          : 'Full-raster statistics await MARSIGHT_DTM_PATH; bounded windows & profiles use live remote COG range reads.',
      ],
    },
    {
      id: 'route-planning',
      label: 'Mission planner & EVA simulation',
      state: 'EXPERIMENTAL',
      dataState: apiOnline ? 'connected' : 'sample',
      description:
        'Mars 2000 ellipsoid Vincenty geodesic traverses, STAC corridor coverage checks, documented environmental baselines, EVA timing model, and mission briefings.',
      limitations: [
        'Geodesic distances are exact; EVA duration models are illustrative and never certify crew safety.',
      ],
    },
    {
      id: 'mission-assistant',
      label: 'MARSIGHT Intelligence',
      state: aiEnabled ? 'IMPLEMENTED' : 'EXPERIMENTAL',
      dataState: aiEnabled || apiOnline ? 'connected' : 'not_connected',
      description: aiEnabled
        ? 'Tool-grounded planetary intelligence workspace with USGS STAC/COG retrieval and Claude synthesis.'
        : 'Tool-grounded STAC/COG evidence retrieval active; Claude synthesis disabled (MARSIGHT_CLAUDE_ENABLED=false).',
      limitations: [
        'AI and retrieved interpretations require independent scientific verification.',
      ],
    },
  ]
}
