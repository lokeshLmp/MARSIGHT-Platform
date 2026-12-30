import type { AnyTypedMarsCoord, MarsCoordinate } from '../shared/planetaryMath'

export type MarsBasemapLayerId =
  | 'viking_vis'
  | 'mola_shade'
  | 'mola_hrsc_blend'
  | 'themis_day_ir'
  | 'themis_night_ir'
  | 'ctx_global_caltech'

export type MarsOverlayLayerId = 'sim3292_geology'

export type MarsSiteMosaicId =
  | 'jez_ctx'
  | 'jez_hirise'
  | 'gale_ctx'
  | 'insight_ctx'
  | 'insight_hirise'

export type AnyMarsLayerId = MarsBasemapLayerId | MarsOverlayLayerId | MarsSiteMosaicId

export type DatasetAvailabilityStatus =
  | 'verified_available'
  | 'verified_limited'
  | 'backend_relayed'
  | 'unavailable'
  | 'planned'

export type PlanetaryDataType =
  | 'optical_imagery'
  | 'thermal_ir_imagery'
  | 'shaded_relief'
  | 'geologic_interpretation'

export type MarsLayerDefinition = {
  id: AnyMarsLayerId
  label: string
  shortLabel: string
  provider: string
  mission: string
  instrument: string
  sourceUrl: string
  url: string
  tileWidth: number
  tileHeight: number
  numberOfLevelZeroTilesX: number
  numberOfLevelZeroTilesY: number
  maxLevel: number
  nativeResolutionM: number
  resolutionLabel: string
  dataType: PlanetaryDataType
  dataTypeLabel: string
  coverageLabel: string
  bounds?: [number, number, number, number]
  crsLabel: string
  license: string
  status: DatasetAvailabilityStatus
  isBaseGlobal?: boolean
  defaultAlpha?: number
  credit: string
  description: string
  limitations: string[]
}

export type GlobeFootprint = {
  id: string
  label: string
  collection: string
  bbox: [number, number, number, number]
  footprint?: { type: string; coordinates: unknown } | null
  instrument?: string | null
  mission?: string | null
  resolutionM?: number | null
  isDtm?: boolean
  productKind?: 'dtm' | 'optical_observation' | 'thermal_mosaic' | 'unknown'
  stacItemUrl?: string
  selected?: boolean
}

export type GlobeRouteWaypoint = MarsCoordinate & {
  id?: string | null
  label?: string
  targetId?: string | null
  latitudeType?: 'planetocentric' | 'planetodetic' | 'unknown' | null
  coordinate?: AnyTypedMarsCoord | null
}

export type GlobeFocusTarget = MarsCoordinate & {
  heightMeters?: number
  label?: string
  seq: number
}

export const MARS_BASEMAP_LAYERS: Record<MarsBasemapLayerId, MarsLayerDefinition> = {
  viking_vis: {
    id: 'viking_vis',
    label: 'Viking VIS Global Color Mosaic',
    shortLabel: 'Viking Optical',
    provider: 'NASA / JPL / USGS via Mars Trek',
    mission: 'Viking Orbiter 1 & 2',
    instrument: 'Visual Imaging Subsystem (VIS)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_Viking_MDIM21_ClrMosaic_global_232m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 7,
    nativeResolutionM: 232,
    resolutionLabel: '232 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Optical color mosaic (reflectance)',
    coverageLabel: 'Global Mars (90°S–90°N)',
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / USGS Public Domain',
    status: 'verified_available',
    isBaseGlobal: true,
    credit: 'Viking VIS Global Color Mosaic (232 m/px) · NASA / JPL / USGS via Mars Trek',
    description: 'Global visible-light Mars color mosaic (MDIM 2.1); does not encode elevation values.',
    limitations: ['Cached WMTS pyramid ends at zoom level 7.', 'Contains orbital strip seams and color-stretch artifacts.'],
  },
  mola_shade: {
    id: 'mola_shade',
    label: 'MGS MOLA Color Shaded Relief',
    shortLabel: 'MOLA Relief',
    provider: 'NASA / JPL / GSFC via Mars Trek',
    mission: 'Mars Global Surveyor',
    instrument: 'Mars Orbiter Laser Altimeter (MOLA)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_MGS_MOLA_ClrShade_merge_global_463m/1.0.0/default/default028mm/{z}/{y}/{x}.jpg',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 7,
    nativeResolutionM: 463,
    resolutionLabel: '463 m/px',
    dataType: 'shaded_relief',
    dataTypeLabel: 'Colorized topographic shaded relief (visual)',
    coverageLabel: 'Global Mars (90°S–90°N)',
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / GSFC Public Domain',
    status: 'verified_available',
    isBaseGlobal: true,
    credit: 'MGS MOLA Color Shaded Relief (463 m/px) · NASA / JPL / GSFC via Mars Trek',
    description: 'Colorized global topographic shaded relief derived from MOLA altimetry; RGB tiles do not store raw metres.',
    limitations: ['Visual RGB hillshade tiles only; query backend STAC DTMs for raw pixel elevation.'],
  },
  mola_hrsc_blend: {
    id: 'mola_hrsc_blend',
    label: 'MOLA + HRSC Blended Color Hillshade',
    shortLabel: 'MOLA + HRSC',
    provider: 'NASA GSFC / DLR / ESA / USGS via Mars Trek',
    mission: 'Mars Global Surveyor & Mars Express',
    instrument: 'MOLA + HRSC',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Mars_MOLA_blend200ppx_HRSC_ClrShade_clon0dd_200mpp_lzw/1.0.0/default/default028mm/{z}/{y}/{x}.jpg',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 8,
    nativeResolutionM: 200,
    resolutionLabel: '200 m/px',
    dataType: 'shaded_relief',
    dataTypeLabel: 'Blended topographic color hillshade (visual)',
    coverageLabel: 'Global Mars (90°S–90°N)',
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / ESA / DLR / USGS Public',
    status: 'verified_available',
    isBaseGlobal: true,
    credit: 'MOLA + HRSC Blended Color Hillshade (200 m/px) · NASA / ESA / DLR / USGS via Mars Trek',
    description: '200 m/px blended MOLA and HRSC topographic color hillshade for Level 2 regional terrain context.',
    limitations: ['Colorized hillshade visualization; not a substitute for pixel-level quantitative elevation.'],
  },
  themis_day_ir: {
    id: 'themis_day_ir',
    label: 'THEMIS Day IR Controlled Mosaic',
    shortLabel: 'THEMIS IR',
    provider: 'ASU / NASA / JPL / USGS via Mars Trek',
    mission: '2001 Mars Odyssey',
    instrument: 'Thermal Emission Imaging System (THEMIS)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_DayIR_ControlledMosaics_100m_v2_oct2018/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 9,
    nativeResolutionM: 100,
    resolutionLabel: '100 m/px',
    dataType: 'thermal_ir_imagery',
    dataTypeLabel: 'Daytime thermal infrared mosaic',
    coverageLabel: '65°S – 65°N latitude band only',
    bounds: [-179.9999997, -65.0006576, 179.9998849, 65.0007535],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / ASU Public Domain',
    status: 'verified_limited',
    credit: 'THEMIS Day IR Global Mosaic v2 (100 m/px, ±65°) · ASU / NASA / JPL via Mars Trek',
    description: '100 m/px daytime thermal-IR morphology mosaic highlighting thermal inertia and surface texture within ±65°.',
    limitations: ['Covers 65°S–65°N only; higher polar latitudes display underlying MOLA/Viking layers.'],
  },
  themis_night_ir: {
    id: 'themis_night_ir',
    label: 'THEMIS Night IR Controlled Mosaic',
    shortLabel: 'THEMIS Night IR',
    provider: 'ASU / NASA / JPL / USGS via Mars Trek',
    mission: '2001 Mars Odyssey',
    instrument: 'Thermal Emission Imaging System (THEMIS)',
    sourceUrl: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_NightIR_ControlledMosaics_100m_v2_oct2018/1.0.0/WMTSCapabilities.xml',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_NightIR_ControlledMosaics_100m_v2_oct2018/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 9,
    nativeResolutionM: 100,
    resolutionLabel: '100 m/px',
    dataType: 'thermal_ir_imagery',
    dataTypeLabel: 'Nighttime thermal infrared brightness mosaic (not live temperature)',
    coverageLabel: '65°S – 65°N latitude band only',
    bounds: [-179.9999997, -65.0006576, 179.9998849, 65.0007535],
    crsLabel: 'EPSG:104905 Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / ASU Public Domain',
    status: 'verified_limited',
    credit: 'THEMIS Night IR Global Mosaic v2 (100 m/px, ±65°) · ASU / NASA / JPL via Mars Trek',
    description:
      '100 m/px nighttime infrared brightness mosaic highlighting relative surface thermal inertia and rocky vs dusty regions within ±65°. Not live temperature telemetry.',
    limitations: [
      'Covers 65°S–65°N only; polar latitudes fall back to MOLA/Viking layers.',
      'Composited across seasons and local times — NOT live temperature telemetry or quantitative thermal inertia K.',
    ],
  },
  ctx_global_caltech: {
    id: 'ctx_global_caltech',
    label: 'Murray Lab Global CTX Mosaic',
    shortLabel: 'CTX Global',
    provider: 'Caltech Bruce Murray Laboratory / NASA / JPL via USGS OnMars',
    mission: 'Mars Reconnaissance Orbiter',
    instrument: 'Context Camera (CTX)',
    sourceUrl: 'https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX/MapServer',
    url: 'https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX/MapServer/tile/{z}/{y}/{x}',
    tileWidth: 512,
    tileHeight: 512,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 12,
    nativeResolutionM: 5,
    resolutionLabel: '~5–6 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Global orbital panchromatic CTX mosaic',
    coverageLabel: 'Near-global Mars (~99.1% coverage)',
    crsLabel: 'GCS_Mars_2000_Sphere (512 px 2×1 L0 equirectangular grid)',
    license: 'CC-BY / Public Scientific Research Product (Murray Lab, Caltech)',
    status: 'verified_available',
    isBaseGlobal: true,
    credit: 'Murray Lab Global CTX Mosaic (~5 m/px) · Dickson et al. / Caltech / USGS OnMars',
    description: 'Near-global (~99.1%) MRO Context Camera mosaic blended at ~5–6 m/px for Level 3 orbital surface exploration.',
    limitations: [
      'Uncontrolled beta mosaic; local tie-point offsets of tens of metres can exist against controlled DTMs.',
      'Cached tile pyramid serves zoom levels 0–12 reliably.',
    ],
  },
}

export const GEOLOGY_OVERLAY_LAYER: MarsLayerDefinition = {
  id: 'sim3292_geology',
  label: 'USGS Global Geologic Map of Mars (SIM 3292)',
  shortLabel: 'Geology (SIM 3292)',
  provider: 'USGS Astrogeology (Tanaka et al., 2014) via Mars Trek relay',
  mission: 'Multi-mission synthesis (Viking, MGS, Odyssey, MEX)',
  instrument: 'Published geological unit synthesis (~1:20,000,000)',
  sourceUrl: 'https://pubs.usgs.gov/sim/3292/',
  url: '/api/v1/tiles/mars-geology/{z}/{y}/{x}.png',
  tileWidth: 256,
  tileHeight: 256,
  numberOfLevelZeroTilesX: 2,
  numberOfLevelZeroTilesY: 1,
  maxLevel: 8,
  nativeResolutionM: 3000,
  resolutionLabel: '1:20M scale',
  dataType: 'geologic_interpretation',
  dataTypeLabel: 'Published geologic map units (interpretation)',
  coverageLabel: 'Global Mars (90°S–90°N)',
  crsLabel: 'Mars 2000 Equirectangular (relayed Trek WMTS)',
  license: 'USGS Public Domain',
  status: 'backend_relayed',
  defaultAlpha: 0.42,
  credit: 'USGS SIM 3292 Global Geologic Map of Mars · Tanaka et al. (2014)',
  description: 'Published planetary geologic unit map overlaid semi-transparently for Level 2–3 geological context.',
  limitations: [
    'Global 1:20M synthesis; boundary positions are generalized and not accurate for local rover hazard mapping.',
    'Served via bounded backend CORS relay because the upstream ArcGIS service omits CORS headers.',
  ],
}

export const SITE_HIGHRES_MOSAICS: MarsLayerDefinition[] = [
  {
    id: 'jez_ctx',
    label: 'Jezero Crater CTX Orthomosaic (Controlled)',
    shortLabel: 'Jezero CTX',
    provider: 'USGS / NASA / JPL via Mars Trek',
    mission: 'Mars Reconnaissance Orbiter / Mars 2020',
    instrument: 'CTX (SOCET Set controlled)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/JEZ_ctx_B_soc_008_orthoMosaic_6m_Eqc_latTs0_lon0/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 13,
    nativeResolutionM: 6,
    resolutionLabel: '6 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Controlled site CTX orthomosaic',
    coverageLabel: 'Jezero Crater region (77.16°–77.70° E, 18.21°–18.72° N)',
    bounds: [77.1604655, 18.2110274, 77.6991776, 18.7211945],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / USGS Public Domain',
    status: 'verified_limited',
    credit: 'Mars 2020 Jezero CTX Orthomosaic (6 m/px) · USGS / NASA via Mars Trek',
    description: 'Controlled 6 m/px CTX orthophoto mosaic covering the Jezero Crater basin and Mars 2020 landing ellipse.',
    limitations: ['Strictly bounded to Jezero Crater mosaic rectangle.'],
  },
  {
    id: 'jez_hirise',
    label: 'Jezero Crater HiRISE Orthomosaic (25 cm/px)',
    shortLabel: 'Jezero HiRISE',
    provider: 'USGS / University of Arizona / NASA via Mars Trek',
    mission: 'Mars Reconnaissance Orbiter / Mars 2020',
    instrument: 'HiRISE (SOCET Set controlled)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/JEZ_hirise_soc_006_orthoMosaic_25cm_Eqc_latTs0_lon0_first_dd/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 17,
    nativeResolutionM: 0.25,
    resolutionLabel: '0.25 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Sub-metre controlled HiRISE orthomosaic',
    coverageLabel: 'Jezero Crater delta & crater floor (77.22°–77.58° E, 18.31°–18.67° N)',
    bounds: [77.2229331, 18.3067994, 77.583964, 18.669315],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / USGS / U of A Public Domain',
    status: 'verified_limited',
    credit: 'Mars 2020 Jezero HiRISE Orthomosaic (25 cm/px) · U of A / USGS / NASA via Mars Trek',
    description: '25 cm/px controlled HiRISE optical orthomosaic over Perseverance’s landing and delta traverse zone.',
    limitations: ['Strictly bounded to Jezero HiRISE mosaic rectangle; optical imagery only (load STAC DTMs for elevation).'],
  },
  {
    id: 'gale_ctx',
    label: 'Gale Crater CTX Block-Adjusted Mosaic',
    shortLabel: 'Gale CTX',
    provider: 'USGS / NASA / JPL via Mars Trek',
    mission: 'Mars Reconnaissance Orbiter / MSL Curiosity',
    instrument: 'CTX',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/Gale_CTX_BlockAdj_dd/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 12,
    nativeResolutionM: 6,
    resolutionLabel: '~6 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Block-adjusted site CTX mosaic',
    coverageLabel: 'Gale Crater / Aeolis Mons (135.18°–139.24° E, 6.57°S–2.81°S)',
    bounds: [135.1842593, -6.5732988, 139.2413012, -2.8077809],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / USGS Public Domain',
    status: 'verified_limited',
    credit: 'Gale Crater CTX Mosaic (~6 m/px) · NASA / JPL / USGS via Mars Trek',
    description: 'Block-adjusted ~6 m/px CTX mosaic covering Gale Crater and Aeolis Mons (Mount Sharp).',
    limitations: ['Bounded to Gale Crater mosaic rectangle.'],
  },
  {
    id: 'insight_ctx',
    label: 'Elysium Planitia / InSight CTX Mosaic',
    shortLabel: 'InSight CTX',
    provider: 'USGS / NASA / JPL via Mars Trek',
    mission: 'Mars Reconnaissance Orbiter / InSight',
    instrument: 'CTX',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/InSightCTXMosaic_112917/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 13,
    nativeResolutionM: 6,
    resolutionLabel: '~6 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Site CTX mosaic',
    coverageLabel: 'InSight landing corridor (133.94°–137.28° E, 3.73°–5.07° N)',
    bounds: [133.935732, 3.728413, 137.2761299, 5.0696168],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / JPL / USGS Public Domain',
    status: 'verified_limited',
    credit: 'InSight Elysium Planitia CTX Mosaic (~6 m/px) · NASA / JPL via Mars Trek',
    description: 'Controlled regional CTX mosaic over the InSight landing zone in western Elysium Planitia.',
    limitations: ['Bounded to InSight landing corridor rectangle.'],
  },
  {
    id: 'insight_hirise',
    label: 'InSight Landing Site HiRISE Observation',
    shortLabel: 'InSight HiRISE',
    provider: 'University of Arizona / NASA via Mars Trek',
    mission: 'Mars Reconnaissance Orbiter / InSight',
    instrument: 'HiRISE (ESP_058005_1845)',
    sourceUrl: 'https://trek.nasa.gov/mars/',
    url: 'https://trek.nasa.gov/tiles/Mars/EQ/ESP_058005_1845_RED_spline_rect/1.0.0/default/default028mm/{z}/{y}/{x}.png',
    tileWidth: 256,
    tileHeight: 256,
    numberOfLevelZeroTilesX: 2,
    numberOfLevelZeroTilesY: 1,
    maxLevel: 17,
    nativeResolutionM: 0.25,
    resolutionLabel: '~0.25 m/px',
    dataType: 'optical_imagery',
    dataTypeLabel: 'Rectified HiRISE RED image mosaic',
    coverageLabel: 'InSight Homestead Hollow (135.57°–135.70° E, 4.33°–4.67° N)',
    bounds: [135.5687727, 4.3304903, 135.6963018, 4.6680121],
    crsLabel: 'Mars 2000 Equirectangular (Trek default028mm)',
    license: 'NASA / U of A Public Domain',
    status: 'verified_limited',
    credit: 'HiRISE ESP_058005_1845 InSight Observation (~0.25 m/px) · U of A / NASA via Mars Trek',
    description: 'Sub-metre rectified HiRISE image covering Homestead Hollow at the InSight lander site.',
    limitations: ['Bounded to single HiRISE strip footprint; optical reflectance only.'],
  },
]

export const ALL_MARS_IMAGERY_LAYERS: MarsLayerDefinition[] = [
  ...Object.values(MARS_BASEMAP_LAYERS),
  GEOLOGY_OVERLAY_LAYER,
  ...SITE_HIGHRES_MOSAICS,
]

export function getMarsLayerById(id: AnyMarsLayerId): MarsLayerDefinition {
  if (id in MARS_BASEMAP_LAYERS) {
    return MARS_BASEMAP_LAYERS[id as MarsBasemapLayerId]
  }
  if (id === GEOLOGY_OVERLAY_LAYER.id) {
    return GEOLOGY_OVERLAY_LAYER
  }
  const site = SITE_HIGHRES_MOSAICS.find((entry) => entry.id === id)
  if (!site) {
    return MARS_BASEMAP_LAYERS.viking_vis
  }
  return site
}
