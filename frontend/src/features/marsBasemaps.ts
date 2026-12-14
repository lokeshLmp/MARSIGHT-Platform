import type { MarsCoordinate } from '../shared/planetaryMath'

export type MarsBasemapLayerId = 'viking_vis' | 'mola_shade'

export type GlobeFootprint = {
  id: string
  label: string
  collection: string
  bbox: [number, number, number, number]
  selected?: boolean
}

export type GlobeRouteWaypoint = MarsCoordinate & {
  label?: string
}

export type GlobeFocusTarget = MarsCoordinate & {
  heightMeters?: number
  label?: string
  seq: number
}

export const MARS_BASEMAP_LAYERS: Record<
  MarsBasemapLayerId,
  {
    id: MarsBasemapLayerId
    label: string
    shortLabel: string
    url: string
    maxLevel: number
    resolutionLabel: string
    credit: string
    description: string
  }
> = {
  viking_vis: {
    id: 'viking_vis',
    label: 'Viking VIS Global Color Mosaic',
    shortLabel: 'Viking Optical',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg',
    maxLevel: 8,
    resolutionLabel: '232 m/px',
    credit: 'Viking VIS Global Color Mosaic · NASA / JPL / USGS via Mars Trek',
    description: 'Optical global surface color mosaic; does not encode elevation values.',
  },
  mola_shade: {
    id: 'mola_shade',
    label: 'MGS MOLA Color Shaded Relief',
    shortLabel: 'MOLA Relief',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_MGS_MOLA_ClrShade_merge_global_463m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg',
    maxLevel: 7,
    resolutionLabel: '463 m/px',
    credit: 'MGS MOLA Color Shaded Relief · NASA / JPL / GSFC via Mars Trek',
    description: 'Colorized global topographic shaded relief visualization; not raw pixel elevation.',
  },
}
