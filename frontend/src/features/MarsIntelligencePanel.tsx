import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import {
  CATEGORY_META,
  getMarsRegionById,
  ORDERED_MARS_REGIONS,
  type CoverageStatus,
  type MarsRegionId,
  type ScienceTarget,
  type ScientificCategoryId,
  type TargetCategory,
} from '../shared/marsRegions'
import { EVIDENCE_CATEGORY_LABELS, type EvidenceCategory } from '../shared/scientificEvidence'
import {
  classifyStacProductKind,
  computeTargetDistanceOutcome,
  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
  DEFAULT_TARGET_FILTERS,
  filterScienceTargets,
  formatTargetDistance,
  TARGET_CATEGORY_LABELS,
  toGlobeFootprintClassification,
  type ObservationFilter,
  type TargetWaypointLike,
} from './scienceTargetIntelligence'
import type { MarsCoordinate } from '../shared/planetaryMath'
import {
  GEOLOGY_OVERLAY_LAYER,
  MARS_BASEMAP_LAYERS,
  type GlobeFocusTarget,
  type GlobeFootprint,
  type MarsBasemapLayerId,
  type MarsLayerDefinition,
} from './marsBasemaps'
import {
  EXPLORATION_LEVEL_META,
  type ExplorationLevelId,
  type ExplorationMode,
  type RegionalStyleId,
} from './marsExplorationLevels'
import type { ActiveCogOverlaySpec, ViewportExploreEvent } from './MarsGlobe'
import { discoverDatasets, getDtmMetadata, type DatasetItem, type DtmMetadata } from './resourceCatalogueApi'
import { identifyGeologyUnit, type GeologyIdentifyResult } from './terrainApi'
import { formatGeologyIdentifyState } from './missionState'

export type MarsRegionPreset = {
  id: string
  name: string
  category: 'Rover Site' | 'Registered DTM' | 'Geologic Feature'
  detail: string
  latDeg: number
  lonDeg: number
  heightMeters: number
  referenceUrl?: string
  referenceLabel?: string
}

const COVERAGE_STATUS_LABEL: Record<CoverageStatus, string> = {
  available: 'AVAILABLE',
  bounded: 'BOUNDED',
  metadata_only: 'METADATA ONLY',
  unavailable: 'UNAVAILABLE',
}

export const MARS_REGION_PRESETS: MarsRegionPreset[] = [
  {
    id: 'jezero-crater',
    name: 'Jezero Crater · Perseverance',
    category: 'Rover Site',
    detail: 'Noachian–Hesperian lake-delta basin · Mars 2020 landing region',
    latDeg: 18.38,
    lonDeg: 77.58,
    heightMeters: 165_000,
    referenceUrl: 'https://mars.nasa.gov/mars2020/multimedia/raw-images/',
    referenceLabel: 'NASA Mars 2020 Raw Images',
  },
  {
    id: 'gale-crater',
    name: 'Gale Crater · Curiosity / Aeolis Mons',
    category: 'Rover Site',
    detail: 'Layered central mound stratigraphy · MSL exploration region',
    latDeg: -5.4,
    lonDeg: 137.8,
    heightMeters: 185_000,
    referenceUrl: 'https://science.nasa.gov/resource/curiositys-proposed-path-up-mount-sharp/',
    referenceLabel: 'Curiosity Mount Sharp Path Ref',
  },
  {
    id: 'south-polar-cap',
    name: 'South Polar Residual Cap',
    category: 'Registered DTM',
    detail: 'Registered HiRISE product DTEPD_076532_0920_076203_0920_A01',
    latDeg: -87.9,
    lonDeg: -114.5,
    heightMeters: 220_000,
    referenceUrl: 'https://www.uahirise.org/dtm/dtm.php?ID=ESP_076532_0920',
    referenceLabel: 'HiRISE Product Page',
  },
  {
    id: 'elysium-insight',
    name: 'Elysium Planitia · InSight',
    category: 'Rover Site',
    detail: 'Equatorial volcanic plains · seismic & geophysical reference site',
    latDeg: 4.5,
    lonDeg: 135.6,
    heightMeters: 185_000,
  },
  {
    id: 'valles-marineris',
    name: 'Valles Marineris · Melas Chasma',
    category: 'Geologic Feature',
    detail: 'Tectonic canyon system · ~4,000 km rift valley',
    latDeg: -9.8,
    lonDeg: -76.5,
    heightMeters: 1_200_000,
  },
  {
    id: 'olympus-mons',
    name: 'Olympus Mons',
    category: 'Geologic Feature',
    detail: 'Largest known planetary shield volcano',
    latDeg: 18.65,
    lonDeg: -133.8,
    heightMeters: 1_200_000,
  },
]

function isDtmProduct(item: DatasetItem): boolean {
  return classifyStacProductKind(item) === 'dtm'
}

function itemKey(item: Pick<DatasetItem, 'collection' | 'item_id'>): string {
  return `${item.collection}:${item.item_id}`
}

function clampViewportBox(bounds: [number, number, number, number]): {
  bboxString: string
  wrapAntimeridian: boolean
  spanLon: number
  spanLat: number
} {
  let [w, s, e, n] = bounds
  const spanLat = Math.max(0.05, Math.min(20, n - s))
  const cLat = (s + n) / 2
  // Keep query tight around center if wide oblique view
  if (n - s > 8) {
    s = Math.max(-90, cLat - 4)
    n = Math.min(90, cLat + 4)
  }
  const wrapAntimeridian = w > e
  if (!wrapAntimeridian && e - w > 8) {
    const cLon = (w + e) / 2
    w = Math.max(-180, cLon - 4)
    e = Math.min(180, cLon + 4)
  }
  const spanLon = wrapAntimeridian ? 360 - w + e : Math.max(0.05, e - w)
  return {
    bboxString: [w.toFixed(4), s.toFixed(4), e.toFixed(4), n.toFixed(4)].join(','),
    wrapAntimeridian,
    spanLon,
    spanLat,
  }
}

export function MarsIntelligencePanel({
  activeRegionId,
  onSelectRegion,
  selectedCoord,
  basemapLayer,
  onBasemapLayerChange,
  explorationMode,
  onExplorationModeChange,
  regionalStyle,
  onRegionalStyleChange,
  showGeologyOverlay,
  onShowGeologyOverlayChange,
  geologyAvailable,
  geologyAlpha,
  onGeologyAlphaChange,
  explorationLevel,
  cameraAltitudeKm,
  activePrimaryLayer,
  viewportEvent,
  selectedFootprintId,
  activeCogOverlay,
  cogOverlayAlpha,
  onCogOverlayAlphaChange,
  onToggleCogOverlay,
  selectedScienceTarget,
  onSelectScienceTarget,
  onInspectScienceTarget,
  onClearScienceTarget,
  routeWaypoints = [],
  connectivity,
  onSelectPreset,
  onAddWaypointFromMap,
  onFootprintsDiscovered,
  onSelectFootprintItem,
  onInspectInCatalogue,
  onAnalyzeCogInTerrain,
  geologyResult: externalGeologyResult,
  geologyError: externalGeologyError,
  onGeologyResultChange,
  onGeologyErrorChange,
}: {
  activeRegionId: MarsRegionId
  onSelectRegion: (regionId: MarsRegionId) => void
  selectedCoord: MarsCoordinate | null
  basemapLayer: MarsBasemapLayerId
  onBasemapLayerChange: (layer: MarsBasemapLayerId) => void
  explorationMode: ExplorationMode
  onExplorationModeChange: (mode: ExplorationMode) => void
  regionalStyle: RegionalStyleId
  onRegionalStyleChange: (style: RegionalStyleId) => void
  showGeologyOverlay: boolean
  onShowGeologyOverlayChange: (show: boolean) => void
  geologyAvailable: boolean
  geologyAlpha: number
  onGeologyAlphaChange: (alpha: number) => void
  explorationLevel: ExplorationLevelId
  cameraAltitudeKm: number
  activePrimaryLayer: MarsLayerDefinition
  viewportEvent: ViewportExploreEvent | null
  selectedFootprintId: string | null
  activeCogOverlay: ActiveCogOverlaySpec | null
  cogOverlayAlpha: number
  onCogOverlayAlphaChange: (alpha: number) => void
  onToggleCogOverlay?: (item: DatasetItem, mode: 'hillshade' | 'elevation_relief') => void
  selectedScienceTarget?: ScienceTarget | null
  onSelectScienceTarget?: (target: ScienceTarget) => void
  onInspectScienceTarget?: (target: ScienceTarget) => void
  onClearScienceTarget?: () => void
  routeWaypoints?: ReadonlyArray<TargetWaypointLike>
  connectivity: ConnectivitySnapshot & { retry: () => void }
  onSelectPreset: (target: GlobeFocusTarget) => void
  onAddWaypointFromMap: (coord: MarsCoordinate, label?: string, targetId?: string) => void
  onFootprintsDiscovered: (footprints: GlobeFootprint[]) => void
  onSelectFootprintItem: (key: string | null) => void
  onInspectInCatalogue: (bbox: string) => void
  onAnalyzeCogInTerrain: (item: { itemId: string; collection: string; bbox?: number[] | null }) => void
  geologyResult?: GeologyIdentifyResult | null
  geologyError?: string | null
  onGeologyResultChange?: (result: GeologyIdentifyResult | null) => void
  onGeologyErrorChange?: (error: string | null) => void
}) {
  const [activePresetId, setActivePresetId] = useState<string | null>('jezero-crater')
  const [activeCategory, setActiveCategory] = useState<ScientificCategoryId>('optical')
  const [autoDiscoverViewport, setAutoDiscoverViewport] = useState(true)
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState<string | null>(null)
  const [items, setItems] = useState<DatasetItem[]>([])
  const [coverageNote, setCoverageNote] = useState<string | null>(null)
  const [discoverySourceLabel, setDiscoverySourceLabel] = useState<string>('Point search')
  const [headerLoadingId, setHeaderLoadingId] = useState<string | null>(null)
  const [inlineHeader, setInlineHeader] = useState<DtmMetadata | null>(null)
  const [headerError, setHeaderError] = useState<string | null>(null)
  const [geologyBusy, setGeologyBusy] = useState(false)
  const [targetQuery, setTargetQuery] = useState(DEFAULT_TARGET_FILTERS.query)
  const [targetCategoryFilter, setTargetCategoryFilter] = useState<TargetCategory | 'all'>(DEFAULT_TARGET_FILTERS.targetCategory)
  const [targetEvidenceFilter, setTargetEvidenceFilter] = useState<EvidenceCategory | 'all'>(DEFAULT_TARGET_FILTERS.evidenceCategory)
  const [targetObsFilter, setTargetObsFilter] = useState<ObservationFilter>(DEFAULT_TARGET_FILTERS.observationFilter)
  const prevTargetRegionRef = useRef<MarsRegionId>(activeRegionId)
  useEffect(() => {
    if (prevTargetRegionRef.current === activeRegionId) return
    prevTargetRegionRef.current = activeRegionId
    setTargetQuery(DEFAULT_TARGET_FILTERS.query)
    setTargetCategoryFilter(DEFAULT_TARGET_FILTERS.targetCategory)
    setTargetEvidenceFilter(DEFAULT_TARGET_FILTERS.evidenceCategory)
    setTargetObsFilter(DEFAULT_TARGET_FILTERS.observationFilter)
  }, [activeRegionId])
  const [localGeologyError, setLocalGeologyError] = useState<string | null>(null)
  const [localGeologyResult, setLocalGeologyResult] = useState<GeologyIdentifyResult | null>(null)
  const geologyResult = externalGeologyResult !== undefined ? externalGeologyResult : localGeologyResult
  const geologyError = externalGeologyError !== undefined ? externalGeologyError : localGeologyError
  const setGeologyResult = useCallback(
    (next: GeologyIdentifyResult | null) => {
      if (onGeologyResultChange) onGeologyResultChange(next)
      else setLocalGeologyResult(next)
    },
    [onGeologyResultChange],
  )
  const setGeologyError = useCallback(
    (next: string | null) => {
      if (onGeologyErrorChange) onGeologyErrorChange(next)
      else setLocalGeologyError(next)
    },
    [onGeologyErrorChange],
  )
  const geologyAbortRef = useRef<AbortController | null>(null)
  const prevCoordKeyRef = useRef<string | null>(
    selectedCoord ? `${selectedCoord.latDeg.toFixed(4)},${selectedCoord.lonDeg.toFixed(4)}` : null,
  )

  useEffect(() => {
    const nextKey = selectedCoord ? `${selectedCoord.latDeg.toFixed(4)},${selectedCoord.lonDeg.toFixed(4)}` : null
    if (prevCoordKeyRef.current === nextKey) return
    prevCoordKeyRef.current = nextKey
    geologyAbortRef.current?.abort()
    geologyAbortRef.current = null
    setGeologyBusy(false)
    setGeologyError(null)
    setGeologyResult(null)
  }, [selectedCoord, setGeologyError, setGeologyResult])

  useEffect(() => {
    return () => geologyAbortRef.current?.abort()
  }, [])

  async function runGeologyIdentify(target: MarsCoordinate) {
    geologyAbortRef.current?.abort()
    const controller = new AbortController()
    geologyAbortRef.current = controller
    setGeologyBusy(true)
    setGeologyError(null)
    try {
      const res = await identifyGeologyUnit(target.lonDeg, target.latDeg, controller.signal)
      if (!controller.signal.aborted) setGeologyResult(res)
    } catch (error) {
      if (controller.signal.aborted) return
      setGeologyError(error instanceof Error ? error.message : 'SIM 3292 geology identify unavailable.')
    } finally {
      if (!controller.signal.aborted) setGeologyBusy(false)
    }
  }

  const geologyDisplay = formatGeologyIdentifyState({
    loading: geologyBusy,
    error: geologyError,
    result: geologyResult,
  })

  const abortRef = useRef<AbortController | null>(null)
  const lastAutoQueryRef = useRef<{ centerLon: number; centerLat: number; spanLon: number; spanLat: number } | null>(null)

  const coord = selectedCoord ?? { latDeg: 18.38, lonDeg: 77.58 }
  const bboxString = [
    Math.max(-180, coord.lonDeg - 1.5).toFixed(3),
    Math.max(-90, coord.latDeg - 1.5).toFixed(3),
    Math.min(180, coord.lonDeg + 1.5).toFixed(3),
    Math.min(90, coord.latDeg + 1.5).toFixed(3),
  ].join(',')

  const activeRegion = getMarsRegionById(activeRegionId)
  useEffect(() => {
    const mapped =
      activeRegionId === 'jezero'
        ? 'jezero-crater'
        : activeRegionId === 'gale'
          ? 'gale-crater'
          : 'south-polar-cap'
    setActivePresetId(mapped)
  }, [activeRegionId])
  const activePreset = MARS_REGION_PRESETS.find((p) => p.id === activePresetId) ?? null
  const levelMeta = EXPLORATION_LEVEL_META[explorationLevel]
  const apiOnline = connectivity.phase === 'online' || connectivity.phase === 'degraded'
  const inspectedItem = items.find((item) => itemKey(item) === selectedFootprintId) ?? null

  const publishFootprints = useCallback(
    (discovered: DatasetItem[], selectedKey: string | null) => {
      // Prioritize DTM products over optical observations; cap total displayed polygons at 15
      const sorted = [...discovered].sort((a, b) => Number(isDtmProduct(b)) - Number(isDtmProduct(a))).slice(0, 15)
      const fps: GlobeFootprint[] = sorted
        .filter((item): item is DatasetItem & { bbox: [number, number, number, number] } =>
          Array.isArray(item.bbox) && item.bbox.length === 4,
        )
        .map((item) => {
          const key = itemKey(item)
          return {
            id: key,
            label: item.item_id,
            collection: item.collection,
            bbox: [item.bbox[0], item.bbox[1], item.bbox[2], item.bbox[3]],
            footprint: item.footprint,
            instrument: item.instrument,
            mission: item.mission,
            resolutionM: item.resolution_m,
            ...toGlobeFootprintClassification(item),
            stacItemUrl: item.stac_item_url,
            selected: key === selectedKey,
          }
        })
      onFootprintsDiscovered(fps)
    },
    [onFootprintsDiscovered],
  )

  useEffect(() => {
    if (items.length > 0) {
      publishFootprints(items, selectedFootprintId)
    }
  }, [items, selectedFootprintId, publishFootprints])

  const executeDiscovery = useCallback(
    async (params: {
      queryBbox: string
      collection: string
      limit: number
      wrapAntimeridian: boolean
      sourceLabel: string
    }) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      setDiscovering(true)
      setDiscoveryError(null)
      setInlineHeader(null)
      setHeaderError(null)
      setDiscoverySourceLabel(params.sourceLabel)
      try {
        const response = await discoverDatasets(
          params.queryBbox,
          params.collection,
          params.limit,
          controller.signal,
          1,
          params.wrapAntimeridian,
        )
        if (controller.signal.aborted) return
        const prioritized = [...response.items]
          .sort((a, b) => Number(isDtmProduct(b)) - Number(isDtmProduct(a)))
          .slice(0, 15)
        setItems(prioritized)
        setCoverageNote(response.coverage_note)
        const nextSelected =
          prioritized.find((it) => itemKey(it) === selectedFootprintId)
            ? selectedFootprintId
            : prioritized[0]
              ? itemKey(prioritized[0])
              : null
        onSelectFootprintItem(nextSelected)
        publishFootprints(prioritized, nextSelected)
      } catch (error) {
        if (controller.signal.aborted) return
        setDiscoveryError(error instanceof Error ? error.message : 'STAC discovery failed.')
      } finally {
        if (!controller.signal.aborted) setDiscovering(false)
      }
    },
    [onSelectFootprintItem, publishFootprints, selectedFootprintId],
  )

  // Cleanup in-flight STAC request on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  // Viewport-driven automatic STAC discovery in L3 & L4
  useEffect(() => {
    if (!autoDiscoverViewport || !apiOnline || !viewportEvent) return
    if (viewportEvent.level !== 'L3' && viewportEvent.level !== 'L4') return

    const { bboxString: vpBox, wrapAntimeridian, spanLon, spanLat } = clampViewportBox(viewportEvent.bounds)
    const prev = lastAutoQueryRef.current
    if (prev) {
      const movedLon = Math.abs(viewportEvent.center.lonDeg - prev.centerLon)
      const movedLat = Math.abs(viewportEvent.center.latDeg - prev.centerLat)
      const zoomRatio = Math.max(spanLon / prev.spanLon, prev.spanLon / spanLon)
      if (movedLon < prev.spanLon * 0.22 && movedLat < prev.spanLat * 0.22 && zoomRatio < 1.65) {
        return
      }
    }

    lastAutoQueryRef.current = {
      centerLon: viewportEvent.center.lonDeg,
      centerLat: viewportEvent.center.latDeg,
      spanLon,
      spanLat,
    }

    void executeDiscovery({
      queryBbox: vpBox,
      collection: 'all_with_obs',
      limit: 6,
      wrapAntimeridian,
      sourceLabel: `Auto viewport (${viewportEvent.level})`,
    })
  }, [autoDiscoverViewport, apiOnline, viewportEvent, executeDiscovery])

  async function inspectHeaderInline(item: DatasetItem) {
    if (!isDtmProduct(item)) return
    setHeaderLoadingId(item.item_id)
    setHeaderError(null)
    try {
      setInlineHeader(await getDtmMetadata(item))
    } catch (error) {
      setHeaderError(error instanceof Error ? error.message : 'Header metadata unavailable.')
    } finally {
      setHeaderLoadingId(null)
    }
  }

  return (
    <aside className="intel-panel" aria-label="Mars regional intelligence">
      <div>
        <span className="eyebrow warm">
          <span className="eyebrow-line" />
          MARS INTELLIGENCE MAP
        </span>
        <h2>Layered surface explorer</h2>
      </div>
      <p>
        Explore progressive NASA/USGS imagery from global mosaics to sub-metre site orthomosaics, inspect viewport STAC
        footprints, and jump into quantitative COG terrain analysis.
      </p>

      {/* Multi-Region Exploration Switcher & 4-Category Scientific Matrix (P0.1) */}
      <div className="intel-coord-box" aria-label="Mission region and scientific layers">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span className="eyebrow warm">EXPLORATION REGION MATRIX</span>
          <span style={{ fontSize: 9.5, color: 'var(--green)', fontWeight: 700 }}>{activeRegion.role}</span>
        </div>

        <div className="layer-switch" style={{ marginTop: 8 }} role="group" aria-label="Select mission region">
          {ORDERED_MARS_REGIONS.map((region) => (
            <button
              key={region.id}
              type="button"
              className={activeRegionId === region.id ? 'selected' : ''}
              aria-pressed={activeRegionId === region.id}
              onClick={() => {
                onSelectRegion(region.id)
                void executeDiscovery({
                  queryBbox: region.bbox.join(','),
                  collection: 'all_with_obs',
                  limit: 6,
                  wrapAntimeridian: false,
                  sourceLabel: `${region.shortName} extent`,
                })
              }}
            >
              {region.shortName}
            </button>
          ))}
        </div>

        <div style={{ marginTop: 8, fontSize: 11, lineHeight: 1.45, color: 'var(--muted)' }}>
          <strong style={{ display: 'block', color: 'var(--text)', fontSize: 12 }}>{activeRegion.name}</strong>
          <span>{activeRegion.extentLabel} · </span>
          <span style={{ color: 'var(--cool)' }}>{activeRegion.primaryDtm.itemId}</span>
        </div>

        <div className="layer-switch" style={{ marginTop: 8 }} role="tablist" aria-label="Scientific data categories">
          {(Object.keys(CATEGORY_META) as ScientificCategoryId[]).map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat}
              className={activeCategory === cat ? 'selected' : ''}
              onClick={() => setActiveCategory(cat)}
            >
              {cat[0].toUpperCase() + cat.slice(1)}
            </button>
          ))}
        </div>

        <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
          <small style={{ color: 'var(--faint)', fontSize: 10.5 }}>{CATEGORY_META[activeCategory].description}</small>
          {activeRegion.categories[activeCategory].map((layerItem) => (
            <div
              key={layerItem.id}
              style={{
                padding: '7px 9px',
                border: '1px solid var(--line)',
                borderRadius: 6,
                background: 'var(--panel-raised)',
                fontSize: 11,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
                <strong style={{ color: 'var(--text)', fontSize: 11.5 }}>{layerItem.title}</strong>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    color:
                      layerItem.status === 'available'
                        ? 'var(--green)'
                        : layerItem.status === 'unavailable'
                          ? 'var(--accent)'
                          : 'var(--amber)',
                  }}
                >
                  {COVERAGE_STATUS_LABEL[layerItem.status]}
                </span>
              </div>
              <small style={{ display: 'block', color: 'var(--cool)', marginTop: 2 }}>
                {layerItem.instrument} · {layerItem.resolutionLabel}
              </small>
              <small style={{ display: 'block', color: 'var(--muted)', marginTop: 2 }}>{layerItem.coverageNote}</small>
              <small style={{ display: 'block', color: 'var(--faint)', marginTop: 2 }}>{layerItem.limitation}</small>
              {layerItem.status !== 'unavailable' && (layerItem.basemapId || layerItem.siteMosaicId || layerItem.isGeologyOverlay || layerItem.stacCollection) && (
                <div style={{ marginTop: 5, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(layerItem.basemapId || layerItem.siteMosaicId) && (
                    <button
                      type="button"
                      className="secondary-action"
                      style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() => {
                        if (layerItem.basemapId === 'themis_day_ir') {
                          onExplorationModeChange('auto')
                          onRegionalStyleChange('thermal')
                        } else if (layerItem.basemapId === 'themis_night_ir') {
                          onExplorationModeChange('manual')
                          onBasemapLayerChange('themis_night_ir')
                        } else if (layerItem.basemapId === 'mola_hrsc_blend') {
                          onExplorationModeChange('auto')
                          onRegionalStyleChange('topography')
                        } else if (layerItem.basemapId) {
                          onExplorationModeChange('manual')
                          onBasemapLayerChange(layerItem.basemapId)
                        } else if (layerItem.siteMosaicId) {
                          onExplorationModeChange('auto')
                          onRegionalStyleChange('optical')
                        }
                      }}
                    >
                      Activate perspective
                    </button>
                  )}
                  {layerItem.isGeologyOverlay && (
                    <button
                      type="button"
                      className="secondary-action"
                      disabled={!geologyAvailable}
                      style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() => onShowGeologyOverlayChange(!showGeologyOverlay)}
                    >
                      {showGeologyOverlay ? 'Hide geology' : 'Overlay SIM 3292'}
                    </button>
                  )}
                  {layerItem.stacCollection && (
                    <button
                      type="button"
                      className="secondary-action"
                      disabled={discovering}
                      style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() =>
                        void executeDiscovery({
                          queryBbox: activeRegion.bbox.join(','),
                          collection: layerItem.stacCollection!,
                          limit: 8,
                          wrapAntimeridian: false,
                          sourceLabel: `${activeRegion.shortName} · ${layerItem.instrument}`,
                        })
                      }
                    >
                      Discover in STAC
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <details style={{ marginTop: 8, fontSize: 11, color: 'var(--muted)' }}>
          <summary style={{ cursor: 'pointer', color: 'var(--amber)' }}>
            Region coverage gaps &amp; CRS ({activeRegion.missingDataSummary.length})
          </summary>
          <p style={{ margin: '6px 0 4px', color: 'var(--cool)' }}>{activeRegion.crsReference}</p>
          <ul style={{ margin: 0, paddingLeft: 16, display: 'grid', gap: 3 }}>
            {activeRegion.missingDataSummary.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </details>
      </div>

      {/* Progressive L1-L4 Exploration Control */}
      <div className="intel-coord-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span className="eyebrow">PROGRESSIVE IMAGERY · {levelMeta.shortLabel}</span>
          <span style={{ fontSize: 10.5, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums' }}>
            {cameraAltitudeKm.toLocaleString()} km orbit
          </span>
        </div>

        <div className="layer-switch" style={{ marginTop: 8 }} role="group" aria-label="Exploration layer mode">
          <button
            type="button"
            className={explorationMode === 'auto' ? 'selected' : ''}
            aria-pressed={explorationMode === 'auto'}
            onClick={() => onExplorationModeChange('auto')}
          >
            Auto L1–L4
          </button>
          <button
            type="button"
            className={explorationMode === 'manual' ? 'selected' : ''}
            aria-pressed={explorationMode === 'manual'}
            onClick={() => onExplorationModeChange('manual')}
          >
            Manual layer
          </button>
        </div>

        {explorationMode === 'auto' ? (
          <>
            <div className="layer-switch" style={{ marginTop: 7 }} role="group" aria-label="Level 2 regional style">
              {(
                [
                  ['optical', 'Optical'],
                  ['topography', 'MOLA+HRSC'],
                  ['thermal', 'THEMIS IR'],
                ] as const
              ).map(([styleId, label]) => (
                <button
                  key={styleId}
                  type="button"
                  className={regionalStyle === styleId ? 'selected' : ''}
                  aria-pressed={regionalStyle === styleId}
                  onClick={() => onRegionalStyleChange(styleId)}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                title="Controlled 100 m/px nighttime IR brightness mosaic (±65° only; NOT live temperature telemetry)"
                onClick={() => {
                  onExplorationModeChange('manual')
                  onBasemapLayerChange('themis_night_ir')
                }}
              >
                Night IR
              </button>
            </div>
            <div className="layer-switch" style={{ marginTop: 7 }} role="group" aria-label="Jump to exploration altitude level">
              {(
                [
                  ['L1', 4_800_000],
                  ['L2', 650_000],
                  ['L3', 90_000],
                  ['L4', 12_000],
                ] as const
              ).map(([lvl, meters]) => (
                <button
                  key={lvl}
                  type="button"
                  className={explorationLevel === lvl ? 'selected' : ''}
                  onClick={() =>
                    onSelectPreset({
                      latDeg: coord.latDeg,
                      lonDeg: coord.lonDeg,
                      heightMeters: meters,
                      seq: Date.now(),
                    })
                  }
                  title={`Fly to ${EXPLORATION_LEVEL_META[lvl].label}`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="layer-switch" style={{ marginTop: 8, flexWrap: 'wrap' }} role="group" aria-label="Manual basemap layer">
            {(Object.keys(MARS_BASEMAP_LAYERS) as MarsBasemapLayerId[]).map((id) => (
              <button
                key={id}
                type="button"
                className={basemapLayer === id ? 'selected' : ''}
                aria-pressed={basemapLayer === id}
                onClick={() => onBasemapLayerChange(id)}
              >
                {MARS_BASEMAP_LAYERS[id].shortLabel}
              </button>
            ))}
          </div>
        )}

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            marginTop: 8,
            fontSize: 11,
            color: geologyAvailable ? 'var(--muted)' : 'var(--faint)',
            cursor: geologyAvailable ? 'pointer' : 'not-allowed',
          }}
          title={GEOLOGY_OVERLAY_LAYER.description}
        >
          <input
            type="checkbox"
            checked={showGeologyOverlay && geologyAvailable}
            disabled={!geologyAvailable}
            onChange={(e) => onShowGeologyOverlayChange(e.target.checked)}
          />
          <span>
            Overlay USGS SIM 3292 Global Geology {!geologyAvailable ? '(API relay unavailable)' : '(1:20M)'}
          </span>
        </label>

        {showGeologyOverlay && geologyAvailable && (
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 11, color: 'var(--muted)' }}>
            <span>Geology opacity ({Math.round(geologyAlpha * 100)}%)</span>
            <input
              type="range"
              min="0.1"
              max="0.95"
              step="0.05"
              value={geologyAlpha}
              onChange={(e) => onGeologyAlphaChange(Number(e.target.value))}
              aria-label="Geology overlay opacity"
            />
          </label>
        )}

        {activeCogOverlay && (
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 6, fontSize: 11, color: 'var(--muted)' }}>
            <span>COG overlay opacity ({Math.round(cogOverlayAlpha * 100)}%)</span>
            <input
              type="range"
              min="0.15"
              max="1"
              step="0.05"
              value={cogOverlayAlpha}
              onChange={(e) => onCogOverlayAlphaChange(Number(e.target.value))}
              aria-label="COG terrain overlay opacity"
            />
          </label>
        )}

        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)', fontSize: 11, lineHeight: 1.45 }}>
          <strong style={{ display: 'block', fontSize: 12 }}>
            {activePrimaryLayer.label} ({activePrimaryLayer.resolutionLabel})
          </strong>
          <span style={{ display: 'block', color: 'var(--cool)', marginTop: 2 }}>
            {activePrimaryLayer.dataTypeLabel} · {activePrimaryLayer.coverageLabel}
          </span>
          <span style={{ display: 'block', color: 'var(--muted)', marginTop: 2 }}>
            {activePrimaryLayer.provider} · {activePrimaryLayer.description}
          </span>
        </div>
      </div>

      {/* Active Coordinate + Viewport STAC Discovery */}
      <div className="intel-coord-box">
        <span className="eyebrow">ACTIVE COORDINATE · MARS 2000</span>
        <strong>
          {coord.latDeg.toFixed(3)}° N · {coord.lonDeg.toFixed(3)}° E
        </strong>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            marginTop: 7,
            fontSize: 11,
            color: 'var(--muted)',
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={autoDiscoverViewport}
            onChange={(e) => setAutoDiscoverViewport(e.target.checked)}
          />
          <span>Auto-discover STAC DTMs &amp; HiRISE obs at L3/L4</span>
        </label>
        {connectivity.phase === 'offline' && (
          <small style={{ display: 'block', marginTop: 6, color: 'var(--amber)', fontSize: 11 }}>
            API offline —{' '}
            <button type="button" className="inline-retry-link" onClick={connectivity.retry}>
              Reconnect
            </button>
          </small>
        )}
        <div className="intel-actions" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="primary-action"
            disabled={discovering}
            onClick={() =>
              void executeDiscovery({
                queryBbox: bboxString,
                collection: 'all_with_obs',
                limit: 6,
                wrapAntimeridian: false,
                sourceLabel: 'Point search (±1.5°)',
              })
            }
          >
            {discovering ? 'Searching STAC…' : 'Find STAC products here'}
          </button>
          <button type="button" className="secondary-action" onClick={() => onAddWaypointFromMap(coord)}>
            + Add to route
          </button>
          <button
            type="button"
            className="secondary-action"
            disabled={geologyBusy || !geologyAvailable}
            onClick={() => void runGeologyIdentify(coord)}
            title="Query generalized USGS SIM 3292 (1:20M) geologic unit at active coordinate"
          >
            {geologyBusy ? 'Identifying…' : 'Identify SIM 3292 unit'}
          </button>
        </div>
        {(geologyBusy || geologyError || geologyResult) && (
          <div
            style={{
              marginTop: 8,
              padding: '8px 9px',
              borderRadius: 6,
              border: '1px solid var(--line)',
              background: 'var(--bg-elevated)',
              fontSize: 11,
              lineHeight: 1.45,
            }}
            aria-live="polite"
          >
            <strong
              style={{
                display: 'block',
                color:
                  geologyDisplay.status === 'error'
                    ? 'var(--accent)'
                    : geologyDisplay.status === 'unavailable'
                      ? 'var(--amber)'
                      : 'var(--text)',
              }}
            >
              {geologyDisplay.headline}
            </strong>
            <span style={{ display: 'block', color: 'var(--muted)', marginTop: 2 }}>
              {geologyDisplay.detail}
            </span>
          </div>
        )}
        <div
          aria-label="Map symbology legend"
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid var(--line)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '5px 10px',
            fontSize: 10.5,
            color: 'var(--muted)',
          }}
        >
          <span><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 2, background: '#f27554', marginRight: 4 }} />HiRISE DTM</span>
          <span><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 2, background: '#74a9c8', marginRight: 4 }} />CTX DTM</span>
          <span><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 2, background: '#a58fd8', marginRight: 4 }} />Optical Strip</span>
          <span><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#73c6a3', marginRight: 4 }} />Observed Target</span>
          <span><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#e2a45b', marginRight: 4 }} />Candidate Target</span>
        </div>
      </div>

      {discoveryError && (
        <p className="assistant-error" role="alert">
          {discoveryError}
        </p>
      )}

      {/* Selected Footprint Contextual Inspection Card */}
      {inspectedItem && (() => {
        const inspectedKind = classifyStacProductKind(inspectedItem)
        return (
        <div className="intel-coord-box" aria-label={`Inspecting ${inspectedItem.item_id}`}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span className="eyebrow warm">
              {inspectedKind === 'dtm'
                ? 'QUANTITATIVE DTM FOOTPRINT'
                : inspectedKind === 'optical_observation'
                  ? 'OPTICAL OBSERVATION FOOTPRINT'
                  : inspectedKind === 'thermal_mosaic'
                    ? 'THERMAL MOSAIC FOOTPRINT (NO DTM)'
                    : 'UNCLASSIFIED STAC FOOTPRINT'}
            </span>
            <span style={{ fontSize: 10, color: 'var(--faint)' }}>{discoverySourceLabel}</span>
          </div>
          <strong style={{ marginTop: 4 }}>{inspectedItem.item_id}</strong>
          <small style={{ display: 'block', marginTop: 3, color: 'var(--muted)', fontSize: 11, lineHeight: 1.45 }}>
            {inspectedItem.collection} · {[inspectedItem.mission, inspectedItem.instrument].filter(Boolean).join(' · ') || 'Instrument undeclared'}
            {inspectedItem.resolution_m != null ? ` · ${Number(inspectedItem.resolution_m.toFixed(2))} m/px native GSD` : ''}
          </small>
          {inspectedItem.bbox && inspectedItem.bbox.length === 4 && (
            <small style={{ display: 'block', marginTop: 2, color: 'var(--faint)', fontSize: 10.5 }}>
              Extent: {inspectedItem.bbox[0].toFixed(2)}°..{inspectedItem.bbox[2].toFixed(2)}° E,{' '}
              {inspectedItem.bbox[1].toFixed(2)}°..{inspectedItem.bbox[3].toFixed(2)}° N
            </small>
          )}
          {inspectedItem.assets && inspectedItem.assets.length > 0 && (
            <small style={{ display: 'block', marginTop: 2, color: 'var(--faint)', fontSize: 10.5 }}>
              Assets: {inspectedItem.assets.map((a) => a.key).join(', ')}
            </small>
          )}

          {inspectedKind === 'dtm' ? (
            <div className="intel-actions" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="secondary-action"
                disabled={headerLoadingId === inspectedItem.item_id}
                onClick={() => inspectHeaderInline(inspectedItem)}
              >
                {headerLoadingId === inspectedItem.item_id ? 'Reading header…' : 'Header'}
              </button>
              <button
                type="button"
                className="primary-action"
                onClick={() =>
                  onAnalyzeCogInTerrain({
                    itemId: inspectedItem.item_id,
                    collection: inspectedItem.collection,
                    bbox: inspectedItem.bbox,
                  })
                }
              >
                Inspect terrain
              </button>
              {onToggleCogOverlay && (
                <>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => onToggleCogOverlay(inspectedItem, 'hillshade')}
                  >
                    {activeCogOverlay?.itemId === inspectedItem.item_id && activeCogOverlay.mode === 'hillshade'
                      ? 'Hide hillshade'
                      : 'Drape hillshade'}
                  </button>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => onToggleCogOverlay(inspectedItem, 'elevation_relief')}
                  >
                    {activeCogOverlay?.itemId === inspectedItem.item_id && activeCogOverlay.mode === 'elevation_relief'
                      ? 'Hide relief'
                      : 'Drape relief'}
                  </button>
                </>
              )}
            </div>
          ) : (
            <div style={{ marginTop: 8 }}>
              <small style={{ display: 'block', color: 'var(--amber)', fontSize: 10.5, marginBottom: 6 }}>
                {inspectedKind === 'optical_observation'
                  ? 'Optical observation strip only — does not contain elevation data.'
                  : 'Product classification metadata is missing or conflicting — elevation availability unconfirmed.'}
              </small>
              <div className="intel-actions">
                {inspectedItem.bbox && inspectedItem.bbox.length === 4 && (
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() =>
                      onSelectPreset({
                        lonDeg: (inspectedItem.bbox![0] + inspectedItem.bbox![2]) / 2,
                        latDeg: (inspectedItem.bbox![1] + inspectedItem.bbox![3]) / 2,
                        heightMeters: 70_000,
                        seq: Date.now(),
                      })
                    }
                  >
                    Center view
                  </button>
                )}
                <a
                  href={inspectedItem.stac_item_url}
                  target="_blank"
                  rel="noreferrer"
                  className="secondary-action"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                >
                  USGS STAC ↗
                </a>
              </div>
            </div>
          )}

          {headerError && (
            <p className="assistant-error" style={{ marginTop: 8 }} role="alert">
              {headerError}
            </p>
          )}
          {inlineHeader && inlineHeader.item_id === inspectedItem.item_id && (
            <div style={{ marginTop: 9, paddingTop: 8, borderTop: '1px solid var(--line)', fontSize: 11 }}>
              <span style={{ display: 'block', color: 'var(--muted)' }}>
                {inlineHeader.raster.width} × {inlineHeader.raster.height} · {inlineHeader.raster.dtype} ·{' '}
                {Number(inlineHeader.raster.pixel_size.x.toFixed(2))} {inlineHeader.raster.pixel_size.unit || 'CRS units'}
              </span>
              <span style={{ display: 'block', color: 'var(--faint)', marginTop: 2 }}>
                CRS: {inlineHeader.raster.crs.name || 'Not declared'} · Elev units:{' '}
                {inlineHeader.elevation_units.confirmed ? inlineHeader.elevation_units.value : 'Unconfirmed'}
              </span>
            </div>
          )}
        </div>
        )
      })()}

      {coverageNote && (
        <div className="intel-coord-box">
          <span className="eyebrow">
            STAC FOOTPRINTS ({items.length}) · {discoverySourceLabel}
          </span>
          <p style={{ margin: '6px 0 8px', fontSize: 12, color: 'var(--muted)' }}>{coverageNote}</p>
          {items.length > 0 && (
            <div className="intel-footprint-list">
              {items.map((item) => {
                const key = itemKey(item)
                const productKind = classifyStacProductKind(item)
                const isDtm = productKind === 'dtm'
                return (
                  <div
                    className="intel-footprint-item"
                    key={key}
                    style={key === selectedFootprintId ? { borderColor: 'var(--accent)' } : undefined}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectFootprintItem(key)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onSelectFootprintItem(key)
                        }
                      }}
                    >
                      <strong>{item.item_id}</strong>
                      <span>
                        {productKind === 'dtm'
                          ? 'DTM'
                          : productKind === 'optical_observation'
                            ? 'Optical'
                            : productKind === 'thermal_mosaic'
                              ? 'Thermal mosaic'
                              : 'Unknown'} · {item.instrument || item.collection}
                        {item.resolution_m != null ? ` · ${Number(item.resolution_m.toFixed(2))} m` : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 5, flex: 'none' }}>
                      {isDtm && (
                        <button
                          type="button"
                          onClick={() =>
                            onAnalyzeCogInTerrain({
                              itemId: item.item_id,
                              collection: item.collection,
                              bbox: item.bbox,
                            })
                          }
                        >
                          Terrain
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onInspectInCatalogue(bboxString)}
                        title="Open in Data Catalogue"
                        aria-label="Open in Data Catalogue"
                      >
                        ↗
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Science Targets in Active Region (P1.1 + P3-P0.3) */}
      <div className="intel-coord-box" aria-label={`Science targets for ${activeRegion.shortName}`}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="eyebrow">SCIENCE TARGETS · {activeRegion.shortName.toUpperCase()}</span>
          {selectedScienceTarget && onClearScienceTarget && (
            <button
              type="button"
              className="secondary-action"
              style={{ minHeight: 22, padding: '1px 7px', fontSize: 10 }}
              onClick={onClearScienceTarget}
            >
              Clear selection
            </button>
          )}
        </div>
        <div className="target-filter-bar" role="search" aria-label="Filter regional science targets">
          <input
            type="search"
            className="target-filter-input"
            placeholder="Search targets, products, landforms…"
            value={targetQuery}
            onChange={(e) => setTargetQuery(e.target.value)}
            aria-label="Search science targets"
          />
          <div className="target-filter-row">
            <select
              className="target-filter-select"
              value={targetObsFilter}
              onChange={(e) => setTargetObsFilter(e.target.value as ObservationFilter)}
              aria-label="Filter by observation status"
            >
              <option value="all">All status</option>
              <option value="observed">Observed in DTM/mosaic</option>
              <option value="candidate">Candidate only</option>
              <option value="in_route">In active route</option>
            </select>
            <select
              className="target-filter-select"
              value={targetCategoryFilter}
              onChange={(e) => setTargetCategoryFilter(e.target.value as TargetCategory | 'all')}
              aria-label="Filter by target category"
            >
              <option value="all">All categories</option>
              {(Object.keys(TARGET_CATEGORY_LABELS) as TargetCategory[]).map((key) => (
                <option key={key} value={key}>
                  {TARGET_CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
            <select
              className="target-filter-select"
              value={targetEvidenceFilter}
              onChange={(e) => setTargetEvidenceFilter(e.target.value as EvidenceCategory | 'all')}
              aria-label="Filter by evidence category"
            >
              <option value="all">All evidence types</option>
              {(Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map((key) => (
                <option key={key} value={key}>
                  {EVIDENCE_CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="site-preset-list" style={{ marginTop: 8 }}>
          {(() => {
            const filtered = filterScienceTargets(
              activeRegion.scienceTargets,
              {
                query: targetQuery,
                targetCategory: targetCategoryFilter,
                evidenceCategory: targetEvidenceFilter,
                observationFilter: targetObsFilter,
              },
              routeWaypoints,
            )
            if (filtered.length === 0) {
              return (
                <small style={{ color: 'var(--muted)', padding: '4px 0' }}>
                  No science targets match the active filter criteria.
                </small>
              )
            }
            return filtered.map((target) => {
              const isSelectedTarget = selectedScienceTarget?.id === target.id
              const isObserved = target.observationStatus === 'observed_in_dtm_or_mosaic'
              const routeOutcome = computeTargetDistanceOutcome(target, routeWaypoints)
              const routeRel = routeOutcome.status === 'ok' ? routeOutcome.result : null
              return (
                <div
                  key={target.id}
                  className={`site-preset-btn ${isSelectedTarget ? 'active' : ''}`}
                  style={{ flexDirection: 'column', alignItems: 'stretch', gap: 5 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div>
                      <strong>{target.name}</strong>
                      <small>
                        <span style={{ color: isObserved ? 'var(--green)' : 'var(--amber)' }}>
                          {isObserved ? '● OBSERVED' : '◇ CANDIDATE'}
                        </span>{' '}
                        · {TARGET_CATEGORY_LABELS[target.evidence.targetCategory]}
                      </small>
                    </div>
                    <span>
                      {target.latDeg.toFixed(3)}°, {target.lonDeg.toFixed(3)}°
                    </span>
                  </div>
                  <div className="target-meta-row">
                    <span className="target-pill">{EVIDENCE_CATEGORY_LABELS[target.evidence.evidenceCategory]}</span>
                    {routeOutcome.status === 'unavailable_unverified_convention' ? (
                      <span className="target-pill">{DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}</span>
                    ) : routeRel?.inActiveRoute ? (
                      <span className="target-pill in-route">In active route</span>
                    ) : routeRel ? (
                      <span className="target-pill">
                        Nearby · {formatTargetDistance(routeRel.nearestWaypoint.distanceMeters)} to WP
                        {routeRel.nearestWaypoint.waypointIndex + 1}
                      </span>
                    ) : null}
                  </div>
                  <small style={{ color: 'var(--muted)' }}>{target.scientificObjective}</small>
                  <small style={{ color: 'var(--faint)' }}>{target.provenanceNote}</small>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    <button
                      type="button"
                      className="secondary-action"
                      style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() => {
                        onSelectScienceTarget?.(target)
                        onSelectPreset({
                          latDeg: target.latDeg,
                          lonDeg: target.lonDeg,
                          heightMeters: 45_000,
                          label: target.name,
                          seq: Date.now(),
                        })
                      }}
                    >
                      Fly to target
                    </button>
                    {onInspectScienceTarget && (
                      <button
                        type="button"
                        className="secondary-action"
                        style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                        onClick={() => onInspectScienceTarget(target)}
                      >
                        Inspect evidence
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary-action"
                      style={{ minHeight: 24, padding: '2px 8px', fontSize: 10.5 }}
                      onClick={() =>
                        onAddWaypointFromMap({ latDeg: target.latDeg, lonDeg: target.lonDeg }, target.name, target.id)
                      }
                    >
                      + Marswalk waypoint
                    </button>
                  </div>
                </div>
              )
            })
          })()}
        </div>
      </div>

      {/* Exploration & Rover Reference Sites */}
      <div>
        <span className="eyebrow">ROVER &amp; EXPLORATION SITES</span>
        <div className="site-preset-list" style={{ marginTop: 8 }}>
          {MARS_REGION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`site-preset-btn ${activePresetId === preset.id ? 'active' : ''}`}
              onClick={() => {
                setActivePresetId(preset.id)
                onSelectPreset({
                  latDeg: preset.latDeg,
                  lonDeg: preset.lonDeg,
                  heightMeters: preset.heightMeters,
                  label: preset.name,
                  seq: Date.now(),
                })
              }}
            >
              <div>
                <strong>{preset.name}</strong>
                <small>
                  [{preset.category}] {preset.detail}
                </small>
              </div>
              <span>
                {preset.latDeg.toFixed(1)}°, {preset.lonDeg.toFixed(1)}°
              </span>
            </button>
          ))}
        </div>
        {activePreset?.referenceUrl && (
          <p style={{ margin: '8px 0 0', fontSize: 11, color: 'var(--faint)' }}>
            Official source:{' '}
            <a href={activePreset.referenceUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--cool)' }}>
              {activePreset.referenceLabel} ↗
            </a>
          </p>
        )}
      </div>
    </aside>
  )
}
