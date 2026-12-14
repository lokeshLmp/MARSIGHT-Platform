import { useState } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import type { MarsCoordinate } from '../shared/planetaryMath'
import {
  MARS_BASEMAP_LAYERS,
  type GlobeFocusTarget,
  type GlobeFootprint,
  type MarsBasemapLayerId,
} from './marsBasemaps'
import { discoverDatasets, getDtmMetadata, type DatasetItem, type DtmMetadata } from './resourceCatalogueApi'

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

export const MARS_REGION_PRESETS: MarsRegionPreset[] = [
  {
    id: 'jezero-crater',
    name: 'Jezero Crater · Perseverance',
    category: 'Rover Site',
    detail: 'Noachian–Hesperian lake-delta basin · Mars 2020 landing region',
    latDeg: 18.38,
    lonDeg: 77.58,
    heightMeters: 1_550_000,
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
    heightMeters: 1_550_000,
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
    heightMeters: 1_450_000,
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
    heightMeters: 1_750_000,
  },
  {
    id: 'valles-marineris',
    name: 'Valles Marineris · Melas Chasma',
    category: 'Geologic Feature',
    detail: 'Tectonic canyon system · ~4,000 km rift valley',
    latDeg: -9.8,
    lonDeg: -76.5,
    heightMeters: 2_300_000,
  },
  {
    id: 'olympus-mons',
    name: 'Olympus Mons',
    category: 'Geologic Feature',
    detail: 'Largest known planetary shield volcano',
    latDeg: 18.65,
    lonDeg: -133.8,
    heightMeters: 2_300_000,
  },
]

export function MarsIntelligencePanel({
  selectedCoord,
  basemapLayer,
  onBasemapLayerChange,
  connectivity,
  onSelectPreset,
  onAddWaypointFromMap,
  onFootprintsDiscovered,
  onInspectInCatalogue,
  onAnalyzeCogInTerrain,
}: {
  selectedCoord: MarsCoordinate | null
  basemapLayer: MarsBasemapLayerId
  onBasemapLayerChange: (layer: MarsBasemapLayerId) => void
  connectivity: ConnectivitySnapshot & { retry: () => void }
  onSelectPreset: (target: GlobeFocusTarget) => void
  onAddWaypointFromMap: (coord: MarsCoordinate) => void
  onFootprintsDiscovered: (footprints: GlobeFootprint[]) => void
  onInspectInCatalogue: (bbox: string) => void
  onAnalyzeCogInTerrain: (item: { itemId: string; collection: string }) => void
}) {
  const [activePresetId, setActivePresetId] = useState<string | null>('jezero-crater')
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState<string | null>(null)
  const [items, setItems] = useState<DatasetItem[]>([])
  const [coverageNote, setCoverageNote] = useState<string | null>(null)
  const [headerLoadingId, setHeaderLoadingId] = useState<string | null>(null)
  const [inlineHeader, setInlineHeader] = useState<DtmMetadata | null>(null)
  const [headerError, setHeaderError] = useState<string | null>(null)

  const coord = selectedCoord ?? { latDeg: 18.38, lonDeg: 77.58 }
  const bboxString = [
    Math.max(-180, coord.lonDeg - 1.5).toFixed(3),
    Math.max(-90, coord.latDeg - 1.5).toFixed(3),
    Math.min(180, coord.lonDeg + 1.5).toFixed(3),
    Math.min(90, coord.latDeg + 1.5).toFixed(3),
  ].join(',')

  const activePreset = MARS_REGION_PRESETS.find((p) => p.id === activePresetId) ?? null
  const activeLayerMeta = MARS_BASEMAP_LAYERS[basemapLayer]

  async function queryRegionStac() {
    setDiscovering(true)
    setDiscoveryError(null)
    setInlineHeader(null)
    setHeaderError(null)
    try {
      const response = await discoverDatasets(bboxString, 'all', 10)
      setItems(response.items)
      setCoverageNote(response.coverage_note)
      const footprints: GlobeFootprint[] = response.items
        .filter((item): item is DatasetItem & { bbox: [number, number, number, number] } =>
          Array.isArray(item.bbox) && item.bbox.length === 4,
        )
        .map((item) => ({
          id: `${item.collection}:${item.item_id}`,
          label: item.item_id,
          collection: item.collection,
          bbox: [item.bbox[0], item.bbox[1], item.bbox[2], item.bbox[3]],
        }))
      onFootprintsDiscovered(footprints)
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : 'STAC discovery failed.')
    } finally {
      setDiscovering(false)
    }
  }

  async function inspectHeaderInline(item: DatasetItem) {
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
        Switch NASA Mars Trek global basemaps, click Mars to sample planetocentric coordinates, query USGS STAC DTM
        footprints, or send a discovered product directly into Terrain &amp; Geology analysis.
      </p>

      {/* Basemap Layer Control */}
      <div className="intel-coord-box">
        <span className="eyebrow">GLOBAL BASEMAP LAYER</span>
        <div className="layer-switch" style={{ marginTop: 8 }} role="group" aria-label="Global Mars Trek basemap">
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
        <small style={{ display: 'block', marginTop: 7, color: 'var(--muted)', fontSize: 11, lineHeight: 1.5 }}>
          {activeLayerMeta.label} ({activeLayerMeta.resolutionLabel}) — {activeLayerMeta.description}
        </small>
      </div>

      {/* Active Coordinate + STAC Discovery */}
      <div className="intel-coord-box">
        <span className="eyebrow">ACTIVE COORDINATE · MARS 2000</span>
        <strong>
          {coord.latDeg.toFixed(3)}° N · {coord.lonDeg.toFixed(3)}° E
        </strong>
        {connectivity.phase === 'offline' && (
          <small style={{ display: 'block', marginTop: 6, color: 'var(--amber)', fontSize: 11 }}>
            API offline —{' '}
            <button type="button" className="inline-retry-link" onClick={connectivity.retry}>
              Reconnect
            </button>
          </small>
        )}
        <div className="intel-actions" style={{ marginTop: 10 }}>
          <button type="button" className="primary-action" disabled={discovering} onClick={queryRegionStac}>
            {discovering ? 'Searching STAC…' : 'Find STAC DTMs here'}
          </button>
          <button type="button" className="secondary-action" onClick={() => onAddWaypointFromMap(coord)}>
            + Add to route
          </button>
        </div>
      </div>

      {discoveryError && (
        <p className="assistant-error" role="alert">
          {discoveryError}
        </p>
      )}

      {coverageNote && (
        <div className="intel-coord-box">
          <span className="eyebrow">STAC FOOTPRINTS ({items.length})</span>
          <p style={{ margin: '6px 0 8px', fontSize: 12, color: 'var(--muted)' }}>{coverageNote}</p>
          {items.length > 0 && (
            <div className="intel-footprint-list">
              {items.slice(0, 8).map((item) => (
                <div className="intel-footprint-item" key={`${item.collection}:${item.item_id}`}>
                  <div>
                    <strong>{item.item_id}</strong>
                    <span>
                      {item.instrument || item.collection}
                      {item.resolution_m != null ? ` · ${Number(item.resolution_m.toFixed(2))} m` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 5, flex: 'none' }}>
                    <button
                      type="button"
                      disabled={headerLoadingId === item.item_id}
                      onClick={() => inspectHeaderInline(item)}
                    >
                      {headerLoadingId === item.item_id ? '…' : 'Header'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onAnalyzeCogInTerrain({ itemId: item.item_id, collection: item.collection })}
                    >
                      Terrain
                    </button>
                    <button type="button" onClick={() => onInspectInCatalogue(bboxString)}>
                      ↗
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {headerError && (
            <p className="assistant-error" style={{ marginTop: 8 }} role="alert">
              {headerError}
            </p>
          )}
          {inlineHeader && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)', fontSize: 11 }}>
              <strong style={{ display: 'block', marginBottom: 4 }}>{inlineHeader.item_id} (COG header)</strong>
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
      )}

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
