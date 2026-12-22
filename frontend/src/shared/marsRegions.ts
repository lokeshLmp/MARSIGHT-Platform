import type { MarsBasemapLayerId, MarsSiteMosaicId } from '../features/marsBasemaps'
import type { MarsCoordinate } from './planetaryMath'

export type MarsRegionId = 'jezero' | 'gale' | 'south-polar'

export type ScientificCategoryId = 'optical' | 'topographic' | 'thermal' | 'geological'

export type CoverageStatus = 'available' | 'bounded' | 'metadata_only' | 'unavailable'

export interface RegionLayerCoverage {
  id: string
  category: ScientificCategoryId
  title: string
  instrument: string
  resolutionLabel: string
  status: CoverageStatus
  coverageNote: string
  limitation: string
  sourceUrl: string
  basemapId?: MarsBasemapLayerId
  siteMosaicId?: MarsSiteMosaicId
  isGeologyOverlay?: boolean
  stacCollection?: string
}

export interface ScienceTarget {
  id: string
  regionId: MarsRegionId
  name: string
  featureType: string
  latDeg: number
  lonDeg: number
  scientificObjective: string
  observationStatus: 'observed_in_dtm_or_mosaic' | 'candidate_target'
  supportingProducts: string[]
  provenanceNote: string
  sourceUrl: string
}

export interface RouteAlternativePreset {
  id: string
  regionId: MarsRegionId
  name: string
  summary: string
  waypoints: Array<{
    label: string
    latDeg: number
    lonDeg: number
    targetId?: string
  }>
}

export interface EnvironmentalDatum {
  parameter: string
  value: string
  classification:
    | 'PUBLISHED SCIENTIFIC REFERENCE'
    | 'CLIMATOLOGICAL RANGE'
    | 'HISTORICAL MEASUREMENT'
    | 'ENGINEERING ASSUMPTION'
  source: string
  implication: string
}

export interface RegionalEnvironmentProfile {
  regionId: MarsRegionId
  climateSummary: string
  seasonAndSolarNote: string
  dustContext: string
  commGeometryNote: string
  factors: EnvironmentalDatum[]
}

export interface RegionDtmRef {
  itemId: string
  collection: 'mro_hirise_socet_dtms' | 'mro_ctx_controlled_usgs_dtms'
  label: string
  resolutionLabel: string
  centerCoord: MarsCoordinate
  verticalReference: string
  note?: string
}

export interface MarsRegionConfig {
  id: MarsRegionId
  name: string
  shortName: string
  role: 'PRIMARY DEMONSTRATION MISSION' | 'SECONDARY EXPLORATION REGION'
  subtitle: string
  center: MarsCoordinate
  defaultHeightMeters: number
  bbox: [number, number, number, number]
  extentLabel: string
  crsReference: string
  primaryDtm: RegionDtmRef
  alternateDtms?: RegionDtmRef[]
  categories: Record<ScientificCategoryId, RegionLayerCoverage[]>
  missingDataSummary: string[]
  scienceTargets: ScienceTarget[]
  routeAlternatives: RouteAlternativePreset[]
  environmentProfile: RegionalEnvironmentProfile
}

export const CATEGORY_META: Record<ScientificCategoryId, { label: string; description: string }> = {
  optical: {
    label: 'A · Optical Imagery',
    description: 'Visible/panchromatic orbital mosaics (reflectance only — does not encode elevation).',
  },
  topographic: {
    label: 'B · Topographic & DTMs',
    description: 'MOLA/HRSC regional relief visualization and quantitative HiRISE/CTX COG elevation DTMs.',
  },
  thermal: {
    label: 'C · Thermal IR',
    description: 'Odyssey THEMIS daytime and nighttime infrared brightness mosaics (±65° band only; not live temperature telemetry).',
  },
  geological: {
    label: 'D · Geological Context',
    description: 'USGS SIM 3292 1:20M planetary unit synthesis (regional context, not local hazard mapping).',
  },
}

export const MARS_REGIONS: Record<MarsRegionId, MarsRegionConfig> = {
  jezero: {
    id: 'jezero',
    name: 'Jezero Crater · Mars 2020 Basin',
    shortName: 'Jezero Crater',
    role: 'PRIMARY DEMONSTRATION MISSION',
    subtitle: 'Noachian paleolake delta basin along western Isidis Planitia margin',
    center: { latDeg: 18.498, lonDeg: 77.402 },
    defaultHeightMeters: 165_000,
    bbox: [77.15, 18.2, 77.72, 18.75],
    extentLabel: '77.15°–77.72° E, 18.20°–18.75° N',
    crsReference:
      'STAC HiRISE DTMs use Mars (2015) Sphere / Ocentric Equirectangular (metre spacing); Trek mosaics use Mars 2000 Equirectangular.',
    primaryDtm: {
      itemId: 'DTEEC_002387_1985_003798_1985_A01',
      collection: 'mro_hirise_socet_dtms',
      label: 'Jezero Three Forks / Neretva · HiRISE DTM (~1.02 m/px native)',
      resolutionLabel: '1.02 m/px',
      centerCoord: { latDeg: 18.498, lonDeg: 77.402 },
      verticalReference: 'Controlled to MOLA Mars 2000 equipotential datum (~100 m MOLA horizontal control accuracy)',
      note: 'Production-verified strip intersecting Octavia E. Butler, Three Forks Delta, and Bright Angel Margin (4.08 m posting at 4× COG overview on multi-km routes).',
    },
    alternateDtms: [
      {
        itemId: 'J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W',
        collection: 'mro_ctx_controlled_usgs_dtms',
        label: 'Jezero Basin Wide · CTX DTM Alternative (~20.12 m/px · lower resolution than HiRISE)',
        resolutionLabel: '20.12 m/px',
        centerCoord: { latDeg: 18.498, lonDeg: 77.402 },
        verticalReference: 'Controlled to MOLA Mars 2000 equipotential datum (CTX ASP stereo control)',
        note: 'Regional CTX (~20 m/px native) is ~20× coarser than native HiRISE and smooths local scarps/boulders; use only as broader corridor context (e.g., Western Rim).',
      },
      {
        itemId: 'DTEEC_048842_1985_048908_1985_U01',
        collection: 'mro_hirise_socet_dtms',
        label: 'Jezero Crater East / Belva · HiRISE DTM (~1.02 m/px)',
        resolutionLabel: '1.02 m/px',
        centerCoord: { latDeg: 18.4627, lonDeg: 77.5228 },
        verticalReference: 'Controlled to MOLA Mars 2000 equipotential datum (~100 m MOLA horizontal control accuracy)',
        note: 'Covers eastern delta and Belva margin only (partial/OOB west of ~77.46° E).',
      },
    ],
    categories: {
      optical: [
        {
          id: 'jez-hirise-mosaic',
          category: 'optical',
          title: 'Jezero HiRISE Controlled Orthomosaic',
          instrument: 'MRO HiRISE',
          resolutionLabel: '0.25 m/px',
          status: 'bounded',
          coverageNote: 'Strictly bounded 77.22°–77.58° E, 18.31°–18.67° N (Mars Trek WMTS z≤17).',
          limitation: 'Optical reflectance mosaic only; supplies visual morphology, not pixel elevation.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          siteMosaicId: 'jez_hirise',
        },
        {
          id: 'jez-ctx-mosaic',
          category: 'optical',
          title: 'Jezero CTX Orthomosaic (SOCET Set)',
          instrument: 'MRO CTX',
          resolutionLabel: '6 m/px',
          status: 'bounded',
          coverageNote: 'Covers 77.16°–77.70° E, 18.21°–18.72° N.',
          limitation: 'Bounded regional mosaic; optical only.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
        },
        {
          id: 'jez-viking',
          category: 'optical',
          title: 'Viking VIS + Murray Lab Global CTX',
          instrument: 'Viking VIS / MRO CTX',
          resolutionLabel: '232 m/px & ~5–6 m/px',
          status: 'available',
          coverageNote: 'Continuous L1/L3 backdrop covering 100% of Jezero extent.',
          limitation: 'Murray Lab CTX is uncontrolled (~tens of metres horizontal offset vs SOCET DTMs possible).',
          sourceUrl: 'https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX/MapServer',
          basemapId: 'viking_vis',
        },
      ],
      topographic: [
        {
          id: 'jez-stac-hirise-dtm',
          category: 'topographic',
          title: 'USGS STAC HiRISE SOCET DTMs',
          instrument: 'MRO HiRISE Stereo',
          resolutionLabel: '~1.0–2.0 m/px',
          status: 'bounded',
          coverageNote: '6 catalogued STAC products intersecting [77.3..77.6° E, 18.3..18.6° N]; strip footprints vary.',
          limitation: 'Local stereo strips leave inter-strip gaps; 1 m/px spacing does not resolve sub-metre boulders.',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/hirise_dtms/',
          stacCollection: 'mro_hirise_socet_dtms',
        },
        {
          id: 'jez-stac-ctx-dtm',
          category: 'topographic',
          title: 'USGS STAC CTX Controlled DTMs',
          instrument: 'MRO CTX Stereo (ASP)',
          resolutionLabel: '~20 m/px',
          status: 'bounded',
          coverageNote: '54 catalogued STAC CTX DTMs verified over Jezero & Isidis margin (limit 100 query) fill broader regional corridors.',
          limitation: '~20 m posting smooths steep local scarps, small craters, and rover-scale hazards.',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/ctxdtms/',
          stacCollection: 'mro_ctx_controlled_usgs_dtms',
        },
        {
          id: 'jez-mola-hrsc',
          category: 'topographic',
          title: 'MOLA & MOLA+HRSC Shaded Relief Tiles',
          instrument: 'MGS MOLA / MEX HRSC',
          resolutionLabel: '463 m/px & 200 m/px',
          status: 'available',
          coverageNote: 'Complete regional coverage across Jezero.',
          limitation: 'Visual colorized RGB tiles only; quantitative analysis requires STAC COG GeoTIFF reads.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'mola_hrsc_blend',
        },
      ],
      thermal: [
        {
          id: 'jez-themis-day',
          category: 'thermal',
          title: 'THEMIS Day IR Controlled Mosaic v2',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px',
          status: 'available',
          coverageNote: 'Jezero (18.4° N) is fully within the 65°S–65°N THEMIS coverage band.',
          limitation:
            'Daytime IR radiometric brightness only (~100 m/px, season/solar local time composited); not live temperature telemetry.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'themis_day_ir',
        },
        {
          id: 'jez-themis-night',
          category: 'thermal',
          title: 'THEMIS Night IR Controlled Mosaic v2',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px',
          status: 'available',
          coverageNote: 'Verified WMTS (EPSG:104905, maxLevel 9, ±65° band) covers 100% of Jezero.',
          limitation:
            'Composited nighttime IR brightness only (not live temperature telemetry or quantitative thermal inertia).',
          sourceUrl: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_NightIR_ControlledMosaics_100m_v2_oct2018/1.0.0/WMTSCapabilities.xml',
          basemapId: 'themis_night_ir',
        },
      ],
      geological: [
        {
          id: 'jez-sim3292',
          category: 'geological',
          title: 'USGS Global Geologic Map (SIM 3292)',
          instrument: 'Tanaka et al. (2014) Synthesis',
          resolutionLabel: '1:20,000,000',
          status: 'bounded',
          coverageNote: 'Global unit boundaries relayed over Jezero basin via backend tile proxy.',
          limitation:
            '1:20M global cartographic generalization — depicts basin-scale units only; NOT suitable for local contact or hazard mapping.',
          sourceUrl: 'https://pubs.usgs.gov/sim/3292/',
          isGeologyOverlay: true,
        },
      ],
    },
    missingDataSummary: [
      'No live Perseverance rover telemetry or in-situ NAVCAM stereo mesh is ingested.',
      'Nighttime THEMIS thermal inertia rasters and CRISM mineralogical spectral cubes are not ingested.',
      'Individual HiRISE DTMs do not continuously tile the entire Jezero crater rim; uncovered segments remain Not Evaluated unless bridged by CTX DTMs.',
    ],
    scienceTargets: [
      {
        id: 'jez-butler-site',
        regionId: 'jezero',
        name: 'Octavia E. Butler / Floor Fractured Plains',
        featureType: 'Landing & crater floor reference',
        latDeg: 18.4446,
        lonDeg: 77.4509,
        scientificObjective: 'Baseline comparison between crater-floor volcanic/igneous units and deltaic strata.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_002387_1985_003798_1985_A01 (1.02 m/px live COG)', 'jez_hirise (0.25 m/px)', 'jez_ctx (6 m/px)'],
        provenanceNote: 'Coordinate observed inside Mars Trek Jezero HiRISE 25 cm orthomosaic and DTEEC_002387 STAC strip.',
        sourceUrl: 'https://mars.nasa.gov/mars2020/',
      },
      {
        id: 'jez-belva-scarp',
        regionId: 'jezero',
        name: 'Belva Margin & Eastern Delta Scarp',
        featureType: 'Measured HiRISE DTM sampling target',
        latDeg: 18.4627,
        lonDeg: 77.5228,
        scientificObjective: 'Quantify local rim-slope distribution and relief inside a verified live USGS COG strip.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_048842_1985_048908_1985_U01 (1.02 m/px live COG)', 'jez_hirise (0.25 m/px)'],
        provenanceNote: 'Directly sampled in live backend COG verification (Mars 2015 Equirectangular sphere).',
        sourceUrl: 'https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/DTEEC_048842_1985_048908_1985_U01',
      },
      {
        id: 'jez-three-forks',
        regionId: 'jezero',
        name: 'Three Forks Delta Front',
        featureType: 'Fluvio-deltaic fan margin',
        latDeg: 18.498,
        lonDeg: 77.402,
        scientificObjective: 'Examine depositional foresets, grain-size transitions, and slope stability onto delta top.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_002387_1985_003798_1985_A01 (1.02 m/px live COG)', 'jez_hirise (0.25 m/px)', 'jez_ctx (6 m/px)'],
        provenanceNote: 'Observed in Jezero HiRISE & CTX mosaics and directly sampled inside DTEEC_002387 (4.08 m overview).',
        sourceUrl: 'https://mars.nasa.gov/mars2020/',
      },
      {
        id: 'jez-neretva-bright-angel',
        regionId: 'jezero',
        name: 'Bright Angel / Neretva Vallis Margin',
        featureType: 'Inlet valley paleochannel margin',
        latDeg: 18.514,
        lonDeg: 77.362,
        scientificObjective: 'Evaluate channel-cut relief and exposed light-toned sedimentary beds along Neretva Vallis.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_002387_1985_003798_1985_A01 (1.02 m/px live COG)', 'jez_hirise (0.25 m/px)', 'J10_048842 CTX DTM (~20 m/px)'],
        provenanceNote: 'Covered by Jezero HiRISE optical mosaic and DTEEC_002387 elevation strip (plus broader CTX context).',
        sourceUrl: 'https://mars.nasa.gov/mars2020/',
      },
      {
        id: 'jez-rim-carbonate',
        regionId: 'jezero',
        name: 'Western Rim Carbonate Margin (Candidate)',
        featureType: 'Candidate lacustrine carbonate shoreline target',
        latDeg: 18.545,
        lonDeg: 77.315,
        scientificObjective: 'Investigate possible Mg-carbonate orbital signature and pre-delta bedrock elevation.',
        observationStatus: 'candidate_target',
        supportingProducts: ['jez_ctx (6 m/px)', 'mro_ctx_controlled_usgs_dtms'],
        provenanceNote: 'Candidate location outside high-res Jezero HiRISE mosaic eastern core; no CRISM cube ingested here.',
        sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/ctxdtms/',
      },
    ],
    routeAlternatives: [
      {
        id: 'jez-alt-delta-climb',
        regionId: 'jezero',
        name: 'Route A · Butler to Bright Angel (Delta Corridor)',
        summary:
          'Primary demonstration traverse (6.61 km): Octavia E. Butler -> Three Forks -> Bright Angel. Fits completely inside HiRISE DTEEC_002387 (100% sampled @ 120 m, 4.08 m overview; Elevated terrain concern at 15.6° peak slope).',
        waypoints: [
          { label: 'Octavia E. Butler Site', latDeg: 18.4446, lonDeg: 77.4509, targetId: 'jez-butler-site' },
          { label: 'Three Forks Delta', latDeg: 18.498, lonDeg: 77.402, targetId: 'jez-three-forks' },
          { label: 'Bright Angel Margin', latDeg: 18.514, lonDeg: 77.362, targetId: 'jez-neretva-bright-angel' },
        ],
      },
      {
        id: 'jez-alt-rim-ascent',
        regionId: 'jezero',
        name: 'Route B · Three Forks to Western Rim',
        summary:
          'Extends west toward the Western Rim Candidate (5.65 km): partial coverage on explicit HiRISE DTEEC_002387 (58% sampled; 17 OOB / 4 NoData). Manual CTX reference alternative is J10_048842 (~20 m/px); automatic STAC discovery ranks intersecting HiRISE/CTX products dynamically per leg and does not guarantee selecting J10_048842 (e.g., DTEEC_002387 + CTX P18_007925 observed in live STAC evaluation).',
        waypoints: [
          { label: 'Three Forks Delta', latDeg: 18.498, lonDeg: 77.402, targetId: 'jez-three-forks' },
          { label: 'Bright Angel Margin', latDeg: 18.514, lonDeg: 77.362, targetId: 'jez-neretva-bright-angel' },
          { label: 'Western Rim Candidate', latDeg: 18.545, lonDeg: 77.315, targetId: 'jez-rim-carbonate' },
        ],
      },
    ],
    environmentProfile: {
      regionId: 'jezero',
      climateSummary:
        'Low-latitude northern hemisphere crater floor (~-2,570 m below datum): warmer equatorial maxima relative to polar regions (~190 K to ~295 K diurnal range), ~6.5–9 mbar seasonal CO2 surface pressure.',
      seasonAndSolarNote:
        'Solar irradiance reaches ~590 W/m² mean top-of-atmosphere (1.524 AU), modulated locally by solar longitude (Ls), slope aspect, and dust tau.',
      dustContext:
        'Moderate seasonal dust loading; equatorial basins experience dust lifting especially during southern spring/summer perihelion.',
      commGeometryNote:
        'One-way Earth–Mars light time 3.0–22.4 minutes; UHF orbital relay passes (MRO, Odyssey, MAVEN, TGO) govern tactical upload windows.',
      factors: [
        {
          parameter: 'Surface gravity',
          value: '3.72076 m/s² (~0.379 g)',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'NASA Mars Fact Sheet',
          implication: 'Reduces normal traction force relative to Earth, increasing sensitivity to loose slope regolith.',
        },
        {
          parameter: 'Basin elevation & pressure',
          value: '≈ 650–900 Pa seasonal range (higher than datum mean ~610 Pa)',
          classification: 'CLIMATOLOGICAL RANGE',
          source: 'MOLA basin elevation + REMS/MEDA equatorial climatology reference',
          implication: 'Requires full pressurized EVA systems; convective heat rejection remains low (~1% Earth air pressure).',
        },
        {
          parameter: 'Equatorial diurnal thermal swing',
          value: '≈ 185 K predawn to ~295 K midday peak (season dependent)',
          classification: 'CLIMATOLOGICAL RANGE',
          source: 'Mars Odyssey THEMIS / Mars 2020 MEDA published climatology range',
          implication: 'Extreme ~90–110 K daily thermal cycling stresses rover actuators, batteries, and suit seals.',
        },
        {
          parameter: 'Surface GCR / SEP radiation baseline',
          value: '~0.67 mSv/day quiet-Sun baseline (Gale RAD reference)',
          classification: 'HISTORICAL MEASUREMENT',
          source: 'MSL Curiosity RAD (Hassler et al., Science 2014)',
          implication: 'No global magnetosphere; solar energetic particle events require operational storm shelter alerts.',
        },
        {
          parameter: 'Earth–Mars one-way light time',
          value: '3.0 to 22.4 minutes',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'Planetary orbital geometry (0.36–2.68 AU)',
          implication: 'Precludes real-time Earth teleoperation; autonomous hazard detection is required.',
        },
        {
          parameter: 'EVA mobility planning baseline',
          value: '1.8 km/h nominal · slope threshold >15° concern',
          classification: 'ENGINEERING ASSUMPTION',
          source: 'MARSIGHT illustrative model parameter (not mission-certified)',
          implication: 'Used solely to compare candidate route effort; not a human safety specification.',
        },
      ],
    },
  },

  gale: {
    id: 'gale',
    name: 'Gale Crater / Aeolis Mons',
    shortName: 'Gale Crater',
    role: 'SECONDARY EXPLORATION REGION',
    subtitle: '154 km impact basin hosting Mount Sharp (Aeolis Mons) layered stratigraphy',
    center: { latDeg: -4.8846, lonDeg: 137.3755 },
    defaultHeightMeters: 185_000,
    bbox: [137.0, -5.5, 137.9, -4.3],
    extentLabel: '137.00°–137.90° E, 5.50°S–4.30°S',
    crsReference:
      'STAC DTMs use Mars (2015) Sphere / Ocentric Equirectangular; Gale CTX mosaic uses Mars 2000 Equirectangular.',
    primaryDtm: {
      itemId: 'DTEEC_019698_1750_019988_1750_U01',
      collection: 'mro_hirise_socet_dtms',
      label: 'Gale Crater / Vera Rubin–Gediz Foothills · HiRISE DTM (~1.01 m/px)',
      resolutionLabel: '1.01 m/px',
      centerCoord: { latDeg: -4.8846, lonDeg: 137.3755 },
      verticalReference: 'Controlled to MOLA Mars 2000 equipotential datum (~100 m MOLA horizontal control accuracy)',
    },
    categories: {
      optical: [
        {
          id: 'gale-ctx-mosaic',
          category: 'optical',
          title: 'Gale Crater CTX Block-Adjusted Mosaic',
          instrument: 'MRO CTX',
          resolutionLabel: '~6 m/px',
          status: 'bounded',
          coverageNote: 'Covers 135.18°–139.24° E, 6.57°S–2.81°S across Gale floor and Mount Sharp.',
          limitation: 'No Mars Trek sub-metre HiRISE base mosaic tile service is bundled for Gale.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
        },
        {
          id: 'gale-global-optical',
          category: 'optical',
          title: 'Viking VIS + Murray Lab Global CTX',
          instrument: 'Viking VIS / MRO CTX',
          resolutionLabel: '232 m/px & ~5–6 m/px',
          status: 'available',
          coverageNote: 'Complete regional coverage plus 333 STAC HiRISE optical observation footprints.',
          limitation: 'Optical strips in STAC require external browser/browse inspection and contain no elevation pixels.',
          sourceUrl: 'https://astro.arcgis.com/arcgis/rest/services/OnMars/CTX/MapServer',
          basemapId: 'viking_vis',
        },
      ],
      topographic: [
        {
          id: 'gale-stac-hirise-dtm',
          category: 'topographic',
          title: 'USGS STAC HiRISE SOCET DTMs',
          instrument: 'MRO HiRISE Stereo',
          resolutionLabel: '~1.01 m/px',
          status: 'bounded',
          coverageNote: '19 catalogued STAC HiRISE DTMs intersect Gale wide box (e.g., DTEEC_019698 covering Mount Sharp foothills).',
          limitation: 'Bradbury Landing lies outside the DTEEC_019698 foothills strip — partial coverage only across floor-to-ridge routes.',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/hirise_dtms/',
          stacCollection: 'mro_hirise_socet_dtms',
        },
        {
          id: 'gale-stac-ctx-dtm',
          category: 'topographic',
          title: 'USGS STAC CTX Controlled DTMs',
          instrument: 'MRO CTX Stereo (ASP)',
          resolutionLabel: '~20 m/px',
          status: 'bounded',
          coverageNote: 'Broad STAC CTX coverage across Gale floor & Mount Sharp flanks.',
          limitation: '~20 m horizontal posting under-samples meter-scale yardangs, dunes, and scarp ledges.',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/ctxdtms/',
          stacCollection: 'mro_ctx_controlled_usgs_dtms',
        },
        {
          id: 'gale-mola-hrsc',
          category: 'topographic',
          title: 'MOLA & MOLA+HRSC Blended Hillshade',
          instrument: 'MGS MOLA / MEX HRSC',
          resolutionLabel: '463 m/px & 200 m/px',
          status: 'available',
          coverageNote: 'Full basin visualization showing ~5 km central Mount Sharp relief.',
          limitation: 'Visual shaded relief only — does not yield quantitative terrain derivatives.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'mola_hrsc_blend',
        },
      ],
      thermal: [
        {
          id: 'gale-themis-day',
          category: 'thermal',
          title: 'THEMIS Day IR Controlled Mosaic v2',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px',
          status: 'available',
          coverageNote: 'Gale (-4.9° N) sits inside the equatorial ±65° THEMIS band.',
          limitation: 'Daytime IR relative brightness only; not live temperature telemetry.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'themis_day_ir',
        },
        {
          id: 'gale-themis-night',
          category: 'thermal',
          title: 'THEMIS Night IR Controlled Mosaic v2',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px',
          status: 'available',
          coverageNote: 'Verified WMTS (EPSG:104905, ±65° band) covers Gale floor and Mount Sharp.',
          limitation: 'Composited nighttime IR brightness only; not live temperature telemetry or quantitative thermal inertia.',
          sourceUrl: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_NightIR_ControlledMosaics_100m_v2_oct2018/1.0.0/WMTSCapabilities.xml',
          basemapId: 'themis_night_ir',
        },
      ],
      geological: [
        {
          id: 'gale-sim3292',
          category: 'geological',
          title: 'USGS Global Geologic Map (SIM 3292)',
          instrument: 'Tanaka et al. (2014) Synthesis',
          resolutionLabel: '1:20,000,000',
          status: 'bounded',
          coverageNote: 'Relayed via backend CORS proxy; coarse regional geological units.',
          limitation: 'Too coarse for Mount Sharp phyllosilicate/sulfate stratigraphic boundary mapping.',
          sourceUrl: 'https://pubs.usgs.gov/sim/3292/',
          isGeologyOverlay: true,
        },
      ],
    },
    missingDataSummary: [
      'No Mars Trek sub-metre HiRISE base mosaic tile layer exists for Gale (unlike Jezero and InSight).',
      'Curiosity rover live location/HAZCAM telemetry is not connected; only published NASA proposed-path references apply.',
      'Northern Aeolis Palus routes cross strip boundaries between individual HiRISE DTMs.',
    ],
    scienceTargets: [
      {
        id: 'gale-bradbury',
        regionId: 'gale',
        name: 'Bradbury Landing (Aeolis Palus)',
        featureType: 'Historical MSL landing point',
        latDeg: -4.5895,
        lonDeg: 137.4417,
        scientificObjective: 'Starting floor benchmark across Peace Vallis alluvial fan deposits.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['gale_ctx (~6 m/px)', 'mro_ctx_controlled_usgs_dtms'],
        provenanceNote: 'Observed in Gale CTX mosaic; lies northeast of the DTEEC_019698 HiRISE foothills strip.',
        sourceUrl: 'https://science.nasa.gov/mission/msl-curiosity/',
      },
      {
        id: 'gale-vera-rubin',
        regionId: 'gale',
        name: 'Vera Rubin Ridge',
        featureType: 'Hematite-bearing stratigraphic ridge',
        latDeg: -4.742,
        lonDeg: 137.386,
        scientificObjective: 'Inspect ridge scarp slopes & elevation transitions across lower Mount Sharp units.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_019698_1750_019988_1750_U01 (1.01 m/px live COG)', 'gale_ctx (~6 m/px)'],
        provenanceNote: 'Lies within DTEEC_019698_1750_019988_1750_U01 HiRISE DTM extent.',
        sourceUrl: 'https://science.nasa.gov/resource/curiositys-proposed-path-up-mount-sharp/',
      },
      {
        id: 'gale-gediz-vallis',
        regionId: 'gale',
        name: 'Gediz Vallis Approach Foothills',
        featureType: 'Slope-critical channel & debris apron',
        latDeg: -4.818,
        lonDeg: 137.352,
        scientificObjective: 'Quantify steepening ascent grade and roughness approaching upper Mount Sharp units.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEEC_019698_1750_019988_1750_U01 (1.01 m/px live COG)', 'gale_ctx (~6 m/px)'],
        provenanceNote: 'Covered by DTEEC_019698_1750_019988_1750_U01 and NASA proposed-path reference.',
        sourceUrl: 'https://science.nasa.gov/resource/curiositys-proposed-path-up-mount-sharp/',
      },
      {
        id: 'gale-mount-sharp-sulfate',
        regionId: 'gale',
        name: 'Mount Sharp Sulfate Unit (Candidate)',
        featureType: 'Candidate upper stratigraphic objective',
        latDeg: -4.96,
        lonDeg: 137.34,
        scientificObjective: 'Evaluate steepening topographic effort along Mount Sharp ascent tiers.',
        observationStatus: 'candidate_target',
        supportingProducts: ['DTEEC_019698_1750_019988_1750_U01 vicinity', 'gale_ctx (~6 m/px)'],
        provenanceNote: 'Candidate orbital target inside southern DTEEC_019698 extent; mineralogical verification external.',
        sourceUrl: 'https://science.nasa.gov/resource/curiositys-proposed-path-up-mount-sharp/',
      },
    ],
    routeAlternatives: [
      {
        id: 'gale-alt-foothills',
        regionId: 'gale',
        name: 'Route A · Vera Rubin Ridge -> Gediz Vallis -> Sulfate Unit',
        summary: 'Stays within DTEEC_019698_1750_019988_1750_U01 HiRISE DTM for high-coverage slope evaluation.',
        waypoints: [
          { label: 'Vera Rubin Ridge', latDeg: -4.742, lonDeg: 137.386, targetId: 'gale-vera-rubin' },
          { label: 'Gediz Vallis Approach', latDeg: -4.818, lonDeg: 137.352, targetId: 'gale-gediz-vallis' },
          { label: 'Sulfate Unit Candidate', latDeg: -4.96, lonDeg: 137.34, targetId: 'gale-mount-sharp-sulfate' },
        ],
      },
      {
        id: 'gale-alt-floor-to-ridge',
        regionId: 'gale',
        name: 'Route B · Bradbury Floor -> Vera Rubin (Partial HiRISE Coverage)',
        summary: 'Demonstrates honest Incomplete Terrain Evidence where floor segments exit the foothills HiRISE DTM.',
        waypoints: [
          { label: 'Bradbury Landing', latDeg: -4.5895, lonDeg: 137.4417, targetId: 'gale-bradbury' },
          { label: 'Vera Rubin Ridge', latDeg: -4.742, lonDeg: 137.386, targetId: 'gale-vera-rubin' },
          { label: 'Gediz Vallis Approach', latDeg: -4.818, lonDeg: 137.352, targetId: 'gale-gediz-vallis' },
        ],
      },
    ],
    environmentProfile: {
      regionId: 'gale',
      climateSummary:
        'Deep southern equatorial basin (~-4,500 m MOLA elevation at Bradbury): higher mean surface pressure (~730–980 Pa) and pronounced katabatic slope winds down Mount Sharp.',
      seasonAndSolarNote:
        'Equatorial 1.524 AU solar cycle; Mount Sharp topography casts diurnal shadows along north-facing scarps and channels.',
      dustContext: 'Gale experiences seasonal regional dust haze peaks (~tau > 1) and global dust storm darkening events.',
      commGeometryNote: 'One-way light time 3.0–22.4 minutes; canyon walls near Gediz Vallis can mask low-elevation UHF orbiter passes.',
      factors: [
        {
          parameter: 'Surface gravity',
          value: '3.72076 m/s² (~0.379 g)',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'NASA Mars Fact Sheet',
          implication: 'Reduces wheel normal force on loose eolian Bagnold sand ripples.',
        },
        {
          parameter: 'Gale floor air pressure',
          value: '≈ 700–1,000 Pa seasonal CO2 cycle',
          classification: 'HISTORICAL MEASUREMENT',
          source: 'MSL Curiosity REMS climatology (Martinez et al., 2017)',
          implication: 'Highest low-elevation pressure baseline of the three regions; still vacuum-rated suit required.',
        },
        {
          parameter: 'Surface air/ground temperature',
          value: '≈ 170 K overnight to ~295 K daytime',
          classification: 'HISTORICAL MEASUREMENT',
          source: 'MSL Curiosity REMS published surface range',
          implication: 'Slope-induced katabatic thermal wind shear across Mount Sharp flanks.',
        },
        {
          parameter: 'Surface cosmic radiation dose',
          value: '~0.67 mSv/day nominal (galactic cosmic ray baseline)',
          classification: 'HISTORICAL MEASUREMENT',
          source: 'MSL Curiosity RAD (Hassler et al., Science 2014)',
          implication: 'Topographic cliff shielding locally reduces ~2π sky exposure near tall scarps.',
        },
        {
          parameter: 'Earth–Mars one-way light time',
          value: '3.0 to 22.4 minutes',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'Planetary orbital geometry',
          implication: 'Tactical driving requires pre-planned autonomous hazard assessment.',
        },
        {
          parameter: 'Mount Sharp slope hazard threshold',
          value: '>15° elevated concern · >25° high traverse risk assumption',
          classification: 'ENGINEERING ASSUMPTION',
          source: 'MARSIGHT illustrative model parameter',
          implication: 'Actual wheel slip on Gale bedrock vs sand varies widely below DTM resolution.',
        },
      ],
    },
  },

  'south-polar': {
    id: 'south-polar',
    name: 'South Polar Residual Cap · Planum Australe',
    shortName: 'South Polar Cap',
    role: 'SECONDARY EXPLORATION REGION',
    subtitle: 'Perennial CO2/H2O polar layered terrain and live HiRISE COG validation region',
    center: { latDeg: -87.9, lonDeg: -114.5 },
    defaultHeightMeters: 220_000,
    bbox: [-116.8, -88.05, -112.1, -87.8],
    extentLabel: '116.80°W–112.10°W, 88.05°S–87.80°S',
    crsReference:
      'Polar Stereographic projection (Mars 2015 Sphere / Ocentric / South Polar, centred -90°); Mars Trek uses Equirectangular.',
    primaryDtm: {
      itemId: 'DTEPD_076532_0920_076203_0920_A01',
      collection: 'mro_hirise_socet_dtms',
      label: 'South Polar Validation DTM · DTEPD_076532_0920_076203_0920_A01 (~2.01 m/px)',
      resolutionLabel: '2.01 m/px',
      centerCoord: { latDeg: -87.9, lonDeg: -114.5 },
      verticalReference: 'PDS Mars 2000 equipotential surface / MOLA control (~100 m horizontal accuracy)',
    },
    categories: {
      optical: [
        {
          id: 'sp-viking-ctx',
          category: 'optical',
          title: 'Viking VIS + Murray Lab Global CTX',
          instrument: 'Viking VIS / MRO CTX',
          resolutionLabel: '232 m/px & ~5–6 m/px',
          status: 'bounded',
          coverageNote: '25 STAC HiRISE optical strips exist nearby; NO Mars Trek HiRISE/CTX site mosaic.',
          limitation: 'Equirectangular web tiles distort meridians near -88°S; inspect polar stereographic COG products for quantitative geometry.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'viking_vis',
        },
      ],
      topographic: [
        {
          id: 'sp-hirise-dtm',
          category: 'topographic',
          title: 'USGS STAC HiRISE Polar Stereographic DTMs',
          instrument: 'MRO HiRISE Stereo',
          resolutionLabel: '2.01 m/px',
          status: 'bounded',
          coverageNote: '2 HiRISE DTMs (DTEPD_076532 & DTEPD_032053); verified live via /vsicurl/ COG range requests.',
          limitation: 'Zero CTX controlled USGS DTMs intersect [-116.8..-112.1, -88.05..-87.8] (STAC matched: 0).',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/DTEPD_076532_0920_076203_0920_A01',
          stacCollection: 'mro_hirise_socet_dtms',
        },
        {
          id: 'sp-ctx-dtm-missing',
          category: 'topographic',
          title: 'USGS STAC CTX Controlled DTMs',
          instrument: 'MRO CTX',
          resolutionLabel: 'Unavailable here',
          status: 'unavailable',
          coverageNote: 'STAC returns 0 CTX DTMs at -87.9°S.',
          limitation: 'Regional topographic fallback relies solely on visual MOLA+HRSC (200 m/px) outside HiRISE strips.',
          sourceUrl: 'https://stac.astrogeology.usgs.gov/docs/data/mars/ctxdtms/',
        },
        {
          id: 'sp-mola-hrsc',
          category: 'topographic',
          title: 'MOLA & MOLA+HRSC Shaded Relief Tiles',
          instrument: 'MGS MOLA / MEX HRSC',
          resolutionLabel: '463 m/px & 200 m/px',
          status: 'available',
          coverageNote: 'Serves as the polar fallback backdrop beyond ±65° latitude.',
          limitation: 'Visual RGB relief only — raw elevations require live COG reads on DTEPD_076532.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
          basemapId: 'mola_hrsc_blend',
        },
      ],
      thermal: [
        {
          id: 'sp-themis-unavailable',
          category: 'thermal',
          title: 'THEMIS Day IR Mosaic (Coverage Gap)',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px (Unavailable)',
          status: 'unavailable',
          coverageNote: 'THEMIS Day IR stops strictly at ±65° latitude.',
          limitation: 'South Polar Cap (-87.9°S) is outside THEMIS mosaic bounds; globe displays MOLA+HRSC polar fallback automatically.',
          sourceUrl: 'https://trek.nasa.gov/mars/',
        },
        {
          id: 'sp-themis-night-unavailable',
          category: 'thermal',
          title: 'THEMIS Night IR Mosaic (Coverage Gap)',
          instrument: 'Mars Odyssey THEMIS',
          resolutionLabel: '100 m/px (Unavailable)',
          status: 'unavailable',
          coverageNote: 'THEMIS Night IR stops strictly at ±65° latitude.',
          limitation: 'South Polar Cap (-87.9°S) is outside THEMIS Night IR bounds; polar fallback uses MOLA+HRSC.',
          sourceUrl: 'https://trek.nasa.gov/tiles/Mars/EQ/THEMIS_NightIR_ControlledMosaics_100m_v2_oct2018/1.0.0/WMTSCapabilities.xml',
        },
      ],
      geological: [
        {
          id: 'sp-sim3292',
          category: 'geological',
          title: 'USGS Global Geologic Map (SIM 3292)',
          instrument: 'Tanaka et al. (2014) Synthesis',
          resolutionLabel: '1:20,000,000',
          status: 'bounded',
          coverageNote: 'Polar layered deposits & residual ice units generalized at 1:20M global scale.',
          limitation: 'Does not resolve localized sublimation pits ("Swiss cheese" terrain) or seasonal CO2 frost aprons.',
          sourceUrl: 'https://pubs.usgs.gov/sim/3292/',
          isGeologyOverlay: true,
        },
      ],
    },
    missingDataSummary: [
      'THEMIS Day IR thermal mosaic covers ±65° only and is completely absent at -87.9°S.',
      'Zero USGS CTX controlled DTMs exist for this South Polar bounding box.',
      'Equirectangular web basemap tiles exhibit strong polar projection stretching at -88°S; Polar Stereographic HiRISE COG geometry must be used for metric derivatives.',
    ],
    scienceTargets: [
      {
        id: 'sp-dtepd-center',
        regionId: 'south-polar',
        name: 'Australe Residual Cap Center (DTEPD Live COG)',
        featureType: 'Verified HiRISE COG validation target',
        latDeg: -87.9,
        lonDeg: -114.5,
        scientificObjective: 'Validate Horn 3x3 slope (~17.8° local window mean) & NoData mask handling in Polar Stereographic CRS.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEPD_076532_0920_076203_0920_A01 (2.01 m/px live COG)'],
        provenanceNote: 'Mapped inside DTEPD_076532_0920_076203_0920_A01 (`2287x4969`, PDS MISSING_CONSTANT -3.40282e38).',
        sourceUrl: 'https://www.uahirise.org/dtm/dtm.php?ID=ESP_076532_0920',
      },
      {
        id: 'sp-scarp-margin',
        regionId: 'south-polar',
        name: 'Polar Layered Scarp Ridge',
        featureType: 'Mapped polar scarp relief target',
        latDeg: -87.875,
        lonDeg: -113.85,
        scientificObjective: 'Measure steep sublimation-trough relief (~3,000+ m above datum) inside the HiRISE footprint.',
        observationStatus: 'observed_in_dtm_or_mosaic',
        supportingProducts: ['DTEPD_076532_0920_076203_0920_A01 (2.01 m/px live COG)'],
        provenanceNote: 'Within DTEPD_076532_0920_076203_0920_A01 bounds ([-116.72..-112.21, -87.97..-87.84]).',
        sourceUrl: 'https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms/items/DTEPD_076532_0920_076203_0920_A01',
      },
      {
        id: 'sp-perimeter-candidate',
        regionId: 'south-polar',
        name: 'Australe Sub-Polar Edge (Candidate)',
        featureType: 'Candidate perimeter boundary location',
        latDeg: -87.82,
        lonDeg: -112.1,
        scientificObjective: 'Inspect coverage boundary where HiRISE DTM stereo strip ends and terrain transitions to Not Evaluated.',
        observationStatus: 'candidate_target',
        supportingProducts: ['USGS STAC boundary check'],
        provenanceNote: 'Intentional candidate coordinate just east/north of DTEPD_076532 footprint to verify gap honesty.',
        sourceUrl: 'https://www.uahirise.org/dtm/dtm.php?ID=ESP_076532_0920',
      },
    ],
    routeAlternatives: [
      {
        id: 'sp-alt-inside-dtm',
        regionId: 'south-polar',
        name: 'Route A · Polar Cap Core Traverse (Inside DTEPD DTM)',
        summary: 'Samples 2.01 m/px Polar Stereographic elevation & steep polar scarp relief across DTEPD_076532.',
        waypoints: [
          { label: 'Cap Center (DTEPD)', latDeg: -87.9, lonDeg: -114.5, targetId: 'sp-dtepd-center' },
          { label: 'Layered Scarp Ridge', latDeg: -87.875, lonDeg: -113.85, targetId: 'sp-scarp-margin' },
        ],
      },
      {
        id: 'sp-alt-boundary-exit',
        regionId: 'south-polar',
        name: 'Route B · DTM Core -> Out-of-Coverage Candidate Perimeter',
        summary: 'Tests explicit Incomplete / Not Evaluated reporting once route exits DTEPD_076532 without CTX fallback.',
        waypoints: [
          { label: 'Cap Center (DTEPD)', latDeg: -87.9, lonDeg: -114.5, targetId: 'sp-dtepd-center' },
          { label: 'Layered Scarp Ridge', latDeg: -87.875, lonDeg: -113.85, targetId: 'sp-scarp-margin' },
          { label: 'Australe Perimeter Candidate', latDeg: -87.82, lonDeg: -112.1, targetId: 'sp-perimeter-candidate' },
        ],
      },
    ],
    environmentProfile: {
      regionId: 'south-polar',
      climateSummary:
        'High-altitude (~+3,100 m above datum) perennial CO2/water-ice plateau (-87.9°S): extreme cryogenic cold (~130–190 K), low air pressure (~350–500 Pa), and seasonal polar night.',
      seasonAndSolarNote:
        'Severe polar solar constraint: continuous polar darkness for roughly half a Martian year prevents photovoltaic surface operations without radioisotope/nuclear power.',
      dustContext: 'High-albedo frost cycle traps winter CO2 snowfall mixed with fine dust layers.',
      commGeometryNote: 'Polar-orbiting satellites (MRO, Odyssey) pass overhead frequently every ~2 hours, improving relay cadence vs equatorial latitudes.',
      factors: [
        {
          parameter: 'Surface gravity',
          value: '3.72076 m/s² (~0.379 g)',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'NASA Mars Fact Sheet',
          implication: 'Cryogenic ice crusts create unpredictable traction & fragile sublimation overhangs.',
        },
        {
          parameter: 'High-plateau pressure (~3.1 km elev)',
          value: '≈ 350–550 Pa seasonal minimum during CO2 freeze-out',
          classification: 'CLIMATOLOGICAL RANGE',
          source: 'Viking / MGS atmospheric condensation models',
          implication: 'Nearly half global mean datum pressure; heightened thermal conduction loss mitigation required.',
        },
        {
          parameter: 'Polar seasonal temperature',
          value: '≈ 130 K winter CO2 frost cap to ~200 K southern summer',
          classification: 'CLIMATOLOGICAL RANGE',
          source: 'MGS TES / Odyssey THEMIS polar climatology range',
          implication: 'Severe cryogenic brittleness limits elastomer seals, cables, and unheated mobility joints.',
        },
        {
          parameter: 'Polar solar insolation',
          value: 'Continuous polar winter darkness (~6+ Earth months)',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'Mars axial obliquity (25.19°)',
          implication: 'Solar-only EVA/rover architecture is non-viable outside polar spring/summer.',
        },
        {
          parameter: 'THEMIS IR thermal data gap',
          value: 'Unavailable beyond 65°S latitude',
          classification: 'PUBLISHED SCIENTIFIC REFERENCE',
          source: 'Mars Trek THEMIS Day IR v2 mosaic coverage bounds',
          implication: 'Thermal inertia screening relies on regional MGS TES references outside this platform.',
        },
        {
          parameter: 'Polar scarp slope planning threshold',
          value: '>15° elevated concern (local ~17.8° mean measured in DTEPD COG)',
          classification: 'ENGINEERING ASSUMPTION',
          source: 'Live DTEPD COG sample + illustrative MARSIGHT threshold',
          implication: 'Steep ice-sublimation scarps produce significant traverse effort & stability uncertainty.',
        },
      ],
    },
  },
}

export const ORDERED_MARS_REGIONS: MarsRegionConfig[] = [
  MARS_REGIONS.jezero,
  MARS_REGIONS.gale,
  MARS_REGIONS['south-polar'],
]

export function getMarsRegionById(id: string | null | undefined): MarsRegionConfig {
  if (id && id in MARS_REGIONS) {
    return MARS_REGIONS[id as MarsRegionId]
  }
  return MARS_REGIONS.jezero
}
