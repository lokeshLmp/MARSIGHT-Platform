import { useState } from 'react'
import type { MarsCoordinate } from '../shared/planetaryMath'
import type { GlobeFocusTarget, GlobeFootprint } from './MarsGlobe'
import { discoverDatasets, getDtmMetadata, type DatasetItem, type DtmMetadata } from './resourceCatalogueApi'

export type MarsRegionPreset = {
  id: string
  name: string
  detail: string
  latDeg: number
  lonDeg: number
  heightMeters: number
}

export const MARS_REGION_PRESETS: MarsRegionPreset[] = [
  {
    id: 'south-polar-cap',
    name: 'South Polar Residual Cap',
    detail: 'Registered HiRISE product DTEPD_076532_0920_076203_0920_A01',
    latDeg: -87.9,
    lonDeg: -114.5,
    heightMeters: 1_450_000,
  },
  {
    id: 'jezero-crater',
    name: 'Jezero Crater',
    detail: 'Ancient lake-delta basin · Perseverance region',
    latDeg: 18.38,
    lonDeg: 77.58,
    heightMeters: 1_550_000,
  },
  {
    id: 'gale-crater',
    name: 'Gale Crater · Aeolis Mons',
    detail: 'Central mound stratigraphy · Curiosity region',
    latDeg: -5.4,
    lonDeg: 137.8,
    heightMeters: 1_550_000,
  },
  {
    id: 'valles-marineris',
    name: 'Valles Marineris · Melas Chasma',
    detail: 'Tectonic canyon system · ~4,000 km rift',
    latDeg: -9.8,
    lonDeg: -76.5,
    heightMeters: 2_300_000,
  },
  {
    id: 'olympus-mons',
    name: 'Olympus Mons',
    detail: 'Largest known planetary shield volcano',
    latDeg: 18.65,
    lonDeg: -133.8,
    heightMeters: 2_300_000,
  },
]

export function MarsIntelligencePanel({
  selectedCoord,
  onSelectPreset,
  onAddWaypointFromMap,
  onFootprintsDiscovered,
  onInspectInCatalogue,
}: {
  selectedCoord: MarsCoordinate | null
  onSelectPreset: (target: GlobeFocusTarget) => void
  onAddWaypointFromMap: (coord: MarsCoordinate) => void
  onFootprintsDiscovered: (footprints: GlobeFootprint[]) => void
  onInspectInCatalogue: (bbox: string) => void
}) {
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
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
        <h2>Select &amp; discover</h2>
      </div>
      <p>
        Click directly on Mars to sample planetocentric coordinates, fly to key planetary sites, or query USGS STAC
        footprints over the selected region.
      </p>

      <div className="intel-coord-box">
        <span className="eyebrow">ACTIVE COORDINATE</span>
        <strong>
          {coord.latDeg.toFixed(3)}° N · {coord.lonDeg.toFixed(3)}° E
        </strong>
        <div className="intel-actions" style={{ marginTop: 10 }}>
          <button type="button" className="primary-action" disabled={discovering} onClick={queryRegionStac}>
            {discovering ? 'Searching STAC…' : 'Find STAC DTMs here'}
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => onAddWaypointFromMap(coord)}
          >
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
              {items.slice(0, 6).map((item) => (
                <div className="intel-footprint-item" key={`${item.collection}:${item.item_id}`}>
                  <div>
                    <strong>{item.item_id}</strong>
                    <span>
                      {item.instrument || item.collection}
                      {item.resolution_m != null ? ` · ${Number(item.resolution_m.toFixed(2))} m` : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flex: 'none' }}>
                    <button
                      type="button"
                      disabled={headerLoadingId === item.item_id}
                      onClick={() => inspectHeaderInline(item)}
                    >
                      {headerLoadingId === item.item_id ? '…' : 'Header'}
                    </button>
                    <button type="button" onClick={() => onInspectInCatalogue(bboxString)}>
                      Catalogue ↗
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

      <div>
        <span className="eyebrow">REFERENCE SITES</span>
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
                <small>{preset.detail}</small>
              </div>
              <span>
                {preset.latDeg.toFixed(1)}°, {preset.lonDeg.toFixed(1)}°
              </span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
