import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { BackendHealth } from '../shared/apiClient'
import { hiriseDtmReference } from './hiriseDtmReference'
import {
  getElevationProfile,
  getProductProvenance,
  getTerrainStatistics,
  getTerrainWindow,
  listRegisteredProducts,
  REGISTERED_PRODUCT_ID,
  type ElevationProfile,
  type ProductProvenance,
  type RegisteredProductSummary,
  type TerrainStatistics,
  type TerrainWindowAnalysis,
} from './terrainApi'
import { requestTerrainExplanation, type TerrainAssistantResponse } from './terrainAssistantApi'
import './terrain-explorer.css'

type WindowLayerKey =
  | 'elevation'
  | 'slope_degrees'
  | 'aspect_degrees_clockwise_from_north'
  | 'hillshade_0_255'

const LAYER_LABELS: Record<WindowLayerKey, { label: string; unit: string }> = {
  elevation: { label: 'Elevation', unit: 'm' },
  slope_degrees: { label: 'Slope (Horn 3×3)', unit: '°' },
  aspect_degrees_clockwise_from_north: { label: 'Aspect (CW from N)', unit: '°' },
  hillshade_0_255: { label: 'Analytical Hillshade', unit: '/ 255' },
}

function colorForLayer(layer: WindowLayerKey, norm: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, norm))
  if (layer === 'hillshade_0_255') {
    const v = Math.round(28 + t * 218)
    return [v, Math.round(v * 0.96), Math.round(v * 0.92)]
  }
  if (layer === 'slope_degrees') {
    // Low slope: cool slate-teal -> medium amber -> steep coral-red
    if (t < 0.5) {
      const k = t * 2
      return [Math.round(38 + k * 190), Math.round(92 + k * 76), Math.round(118 - k * 34)]
    }
    const k = (t - 0.5) * 2
    return [Math.round(228 + k * 18), Math.round(168 - k * 84), Math.round(84 - k * 24)]
  }
  if (layer === 'aspect_degrees_clockwise_from_north') {
    const hue = t * 360
    const s = 0.58
    const l = 0.52
    const c = (1 - Math.abs(2 * l - 1)) * s
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
    const m = l - c / 2
    let r = 0, g = 0, b = 0
    if (hue < 60) [r, g, b] = [c, x, 0]
    else if (hue < 120) [r, g, b] = [x, c, 0]
    else if (hue < 180) [r, g, b] = [0, c, x]
    else if (hue < 240) [r, g, b] = [0, x, c]
    else if (hue < 300) [r, g, b] = [x, 0, c]
    else [r, g, b] = [c, 0, x]
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
  }
  // Elevation: deep charcoal-rust -> terracotta -> sunlit ochre-sand
  if (t < 0.5) {
    const k = t * 2
    return [Math.round(52 + k * 130), Math.round(35 + k * 55), Math.round(36 + k * 32)]
  }
  const k = (t - 0.5) * 2
  return [Math.round(182 + k * 64), Math.round(90 + k * 108), Math.round(68 + k * 96)]
}

function TerrainWindowCanvas({
  windowData,
  layer,
}: {
  windowData: TerrainWindowAnalysis
  layer: WindowLayerKey
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [hoveredCell, setHoveredCell] = useState<{
    col: number
    row: number
    elev: number | null
    slope: number | null
    aspect: number | null
    shade: number | null
  } | null>(null)

  const matrix = windowData[layer]
  const stats = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    let valid = 0
    for (const row of matrix) {
      for (const value of row) {
        if (value === null || !Number.isFinite(value)) continue
        valid += 1
        if (value < min) min = value
        if (value > max) max = value
      }
    }
    return { valid, min: valid ? min : null, max: valid ? max : null }
  }, [matrix])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const { width, height } = windowData
    canvas.width = width
    canvas.height = height
    const img = ctx.createImageData(width, height)
    const min = layer === 'hillshade_0_255' ? 0 : layer === 'aspect_degrees_clockwise_from_north' ? 0 : (stats.min ?? 0)
    const max = layer === 'hillshade_0_255' ? 255 : layer === 'aspect_degrees_clockwise_from_north' ? 360 : (stats.max ?? 1)
    const span = max - min || 1

    for (let r = 0; r < height; r += 1) {
      for (let c = 0; c < width; c += 1) {
        const idx = (r * width + c) * 4
        const val = matrix[r]?.[c] ?? null
        if (val === null || !Number.isFinite(val)) {
          // Checkerboard dark slate for NoData / masked edge cells
          const checker = (r + c) % 2 === 0 ? 22 : 30
          img.data[idx] = checker
          img.data[idx + 1] = checker + 3
          img.data[idx + 2] = checker + 8
          img.data[idx + 3] = 255
        } else {
          const [cr, cg, cb] = colorForLayer(layer, (val - min) / span)
          img.data[idx] = cr
          img.data[idx + 1] = cg
          img.data[idx + 2] = cb
          img.data[idx + 3] = 255
        }
      }
    }
    ctx.putImageData(img, 0, 0)
  }, [windowData, layer, matrix, stats.min, stats.max])

  return (
    <div className="window-canvas-wrap">
      <div className="window-canvas-frame">
        <canvas
          ref={canvasRef}
          className="window-canvas"
          aria-label={`${LAYER_LABELS[layer].label} preview for ${windowData.width} by ${windowData.height} pixel window`}
          onMouseMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            const c = Math.min(windowData.width - 1, Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * windowData.width)))
            const r = Math.min(windowData.height - 1, Math.max(0, Math.floor(((event.clientY - rect.top) / rect.height) * windowData.height)))
            setHoveredCell({
              col: windowData.col_off + c,
              row: windowData.row_off + r,
              elev: windowData.elevation[r]?.[c] ?? null,
              slope: windowData.slope_degrees[r]?.[c] ?? null,
              aspect: windowData.aspect_degrees_clockwise_from_north[r]?.[c] ?? null,
              shade: windowData.hillshade_0_255[r]?.[c] ?? null,
            })
          }}
          onMouseLeave={() => setHoveredCell(null)}
        />
      </div>
      <div className="window-canvas-meta">
        <span>
          Range:{' '}
          <strong>
            {stats.min !== null && stats.max !== null
              ? `${stats.min.toFixed(2)} to ${stats.max.toFixed(2)} ${LAYER_LABELS[layer].unit}`
              : 'All cells NoData / masked'}
          </strong>
        </span>
        <span>
          Valid pixels: <strong>{windowData.valid_pixels.toLocaleString()}</strong> · NoData:{' '}
          <strong>{windowData.nodata_pixels.toLocaleString()}</strong>
        </span>
        {hoveredCell ? (
          <span className="window-pixel-readout">
            Pixel ({hoveredCell.col}, {hoveredCell.row}) · Elev:{' '}
            {hoveredCell.elev !== null ? `${hoveredCell.elev.toFixed(2)} m` : 'NoData'} · Slope:{' '}
            {hoveredCell.slope !== null ? `${hoveredCell.slope.toFixed(2)}°` : 'N/A'} · Aspect:{' '}
            {hoveredCell.aspect !== null ? `${hoveredCell.aspect.toFixed(1)}°` : 'N/A'}
          </span>
        ) : (
          <span className="window-pixel-readout">Hover cells to inspect measured pixel values</span>
        )}
      </div>
    </div>
  )
}

function ElevationProfileChart({ profile }: { profile: ElevationProfile }) {
  const validValues = profile.samples
    .map((s) => s.elevation)
    .filter((v): v is number => v !== null && Number.isFinite(v))

  if (validValues.length === 0) {
    return <p className="dataset-help">All sampled pixels along this transect are NoData.</p>
  }

  const minE = Math.min(...validValues)
  const maxE = Math.max(...validValues)
  const maxD = Math.max(...profile.samples.map((s) => s.distance_crs_units), 1)
  const spanE = maxE - minE || 1

  const segments: string[] = []
  let current: string[] = []
  profile.samples.forEach((sample) => {
    if (sample.elevation === null || !Number.isFinite(sample.elevation)) {
      if (current.length > 0) {
        segments.push(current.join(' '))
        current = []
      }
      return
    }
    const x = 44 + (sample.distance_crs_units / maxD) * 536
    const y = 148 - ((sample.elevation - minE) / spanE) * 124
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`)
  })
  if (current.length > 0) segments.push(current.join(' '))

  return (
    <div className="profile-chart-box">
      <svg viewBox="0 0 600 176" className="profile-svg" role="img" aria-label="Elevation profile transect chart">
        <line x1="44" y1="24" x2="580" y2="24" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
        <line x1="44" y1="86" x2="580" y2="86" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
        <line x1="44" y1="148" x2="580" y2="148" stroke="rgba(255,255,255,0.14)" />
        <line x1="44" y1="24" x2="44" y2="148" stroke="rgba(255,255,255,0.14)" />
        <text x="6" y="28" fill="var(--faint)" fontSize="10">{maxE.toFixed(1)}m</text>
        <text x="6" y="90" fill="var(--faint)" fontSize="10">{((minE + maxE) / 2).toFixed(1)}m</text>
        <text x="6" y="150" fill="var(--faint)" fontSize="10">{minE.toFixed(1)}m</text>
        <text x="44" y="166" fill="var(--faint)" fontSize="10">0 CRS</text>
        <text x="515" y="166" fill="var(--faint)" fontSize="10">{maxD.toFixed(1)} CRS</text>
        {segments.map((pts, idx) => (
          <polyline key={idx} points={pts} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </svg>
      <p className="live-profile-meta">
        LIVE · {validValues.length}/{profile.samples.length} valid samples · {minE.toFixed(2)} m to {maxE.toFixed(2)} m · distances in raw raster CRS units (breaks indicate NoData gaps) · {new Date(profile.provenance.processed_at).toLocaleString()}
      </p>
    </div>
  )
}

export function TerrainExplorer({
  onBack,
  backendHealth,
}: {
  onBack: () => void
  backendHealth: BackendHealth | null
}) {
  const [liveStatistics, setLiveStatistics] = useState<TerrainStatistics | null>(null)
  const [statisticsError, setStatisticsError] = useState<string | null>(null)
  const [statisticsLoading, setStatisticsLoading] = useState(true)

  const [registeredProducts, setRegisteredProducts] = useState<RegisteredProductSummary[]>([])
  const [provenance, setProvenance] = useState<ProductProvenance | null>(null)
  const [provenanceError, setProvenanceError] = useState<string | null>(null)

  const [windowInput, setWindowInput] = useState({ colOff: '960', rowOff: '960', width: '64', height: '64', azimuth: '315', altitude: '45' })
  const [windowData, setWindowData] = useState<TerrainWindowAnalysis | null>(null)
  const [windowLayer, setWindowLayer] = useState<WindowLayerKey>('slope_degrees')
  const [windowLoading, setWindowLoading] = useState(false)
  const [windowError, setWindowError] = useState<string | null>(null)

  const [profile, setProfile] = useState<ElevationProfile | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profilePixels, setProfilePixels] = useState({ startCol: '960', startRow: '960', endCol: '1080', endRow: '1040' })

  const [focusQuestion, setFocusQuestion] = useState('')
  const [assistantResult, setAssistantResult] = useState<TerrainAssistantResponse | null>(null)
  const [assistantError, setAssistantError] = useState<string | null>(null)
  const [assistantLoading, setAssistantLoading] = useState(false)

  const loadBaseline = useCallback((signal?: AbortSignal) => {
    setStatisticsLoading(true)
    setStatisticsError(null)
    setProvenanceError(null)

    listRegisteredProducts(signal)
      .then((products) => setRegisteredProducts(products))
      .catch(() => {
        /* Fallback gracefully to known registered ID if registry list call fails. */
      })

    getTerrainStatistics(signal)
      .then((result) => setLiveStatistics(result))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setStatisticsError(error instanceof Error ? error.message : 'Live statistics are unavailable.')
      })
      .finally(() => setStatisticsLoading(false))

    getProductProvenance(signal)
      .then((result) => setProvenance(result))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setProvenanceError(error instanceof Error ? error.message : 'Product provenance unavailable.')
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadBaseline(controller.signal)
    return () => controller.abort()
  }, [loadBaseline])

  async function requestWindow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWindowLoading(true)
    setWindowError(null)
    try {
      const colOff = Number(windowInput.colOff)
      const rowOff = Number(windowInput.rowOff)
      const width = Number(windowInput.width)
      const height = Number(windowInput.height)
      const azimuth = Number(windowInput.azimuth)
      const altitude = Number(windowInput.altitude)
      if (![colOff, rowOff, width, height].every(Number.isInteger) || colOff < 0 || rowOff < 0 || width < 3 || height < 3 || width > 128 || height > 128) {
        throw new Error('Window offset must be >= 0 and dimensions must be integers between 3 and 128 pixels.')
      }
      if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth >= 360 || !Number.isFinite(altitude) || altitude <= 0 || altitude > 90) {
        throw new Error('Sun azimuth must be in [0, 360) and altitude in (0, 90] degrees.')
      }
      setWindowData(await getTerrainWindow({ colOff, rowOff, width, height, sunAzimuthDeg: azimuth, sunAltitudeDeg: altitude }))
    } catch (error) {
      setWindowError(error instanceof Error ? error.message : 'Terrain window request failed.')
    } finally {
      setWindowLoading(false)
    }
  }

  async function requestProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProfileLoading(true)
    setProfileError(null)
    setProfile(null)
    try {
      const coordinates = Object.values(profilePixels).map((value) => Number(value))
      if (coordinates.some((value) => !Number.isInteger(value) || value < 0)) {
        throw new Error('Enter non-negative integer pixel coordinates.')
      }
      setProfile(await getElevationProfile(coordinates[0], coordinates[1], coordinates[2], coordinates[3]))
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'The profile request failed.')
    } finally {
      setProfileLoading(false)
    }
  }

  async function explainTerrain() {
    setAssistantLoading(true)
    setAssistantError(null)
    setAssistantResult(null)
    try {
      const coordinates = profile ? Object.values(profilePixels).map(Number) : null
      const winCol = Number(windowInput.colOff)
      const winRow = Number(windowInput.rowOff)
      const winW = Math.min(64, Math.max(3, Number(windowInput.width) || 32))
      const winH = Math.min(64, Math.max(3, Number(windowInput.height) || 32))
      setAssistantResult(
        await requestTerrainExplanation({
          item_id: REGISTERED_PRODUCT_ID,
          window: {
            colOff: Number.isInteger(winCol) && winCol >= 0 ? winCol : 0,
            rowOff: Number.isInteger(winRow) && winRow >= 0 ? winRow : 0,
            width: winW,
            height: winH,
          },
          profile: coordinates
            ? { startCol: coordinates[0], startRow: coordinates[1], endCol: coordinates[2], endRow: coordinates[3] }
            : undefined,
          focusQuestion: focusQuestion.trim() || undefined,
        }),
      )
    } catch (error) {
      setAssistantError(error instanceof Error ? error.message : 'The terrain explanation could not be generated.')
    } finally {
      setAssistantLoading(false)
    }
  }

  const reference = hiriseDtmReference
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
  const referencePercent = (count: number) => `${number.format((count / reference.raster.totalPixels) * 100)}%`
  const aiConfigured = Boolean(backendHealth?.ai?.enabled)

  return (
    <div className="explorer-page">
      <div className="explorer-titlebar">
        <button type="button" className="back-link" onClick={onBack}>
          ← <span>Mission overview</span>
        </button>
        <span className={liveStatistics ? 'live-pill' : 'status-pill-warn'}>
          {liveStatistics ? 'LIVE RASTER PROCESSING' : 'AWAITING HOST RASTER · PROVENANCE ACTIVE'}
        </span>
      </div>

      <div className="explorer-heading">
        <div>
          <span className="eyebrow warm">
            <span className="eyebrow-line" />
            TERRAIN &amp; GEOLOGY INTELLIGENCE
          </span>
          <h1>
            Analyze the measured surface<span className="title-period">.</span>
          </h1>
          <p>
            NoData-aware HiRISE DTM statistics, bounded Horn 3×3 terrain derivatives, nearest-pixel transects, and
            provenance-verified scientific context.
          </p>
        </div>
        <button type="button" className="reset-route" onClick={() => loadBaseline()}>
          Refresh backend status
        </button>
      </div>

      {/* Live Backend Processing & Provenance */}
      <section className="live-processing" aria-live="polite" aria-labelledby="live-processing-title">
        <div className="control-head">
          <span className="eyebrow" id="live-processing-title">
            BACKEND PROCESSING · {REGISTERED_PRODUCT_ID}
          </span>
          <span className={liveStatistics ? 'live-pill' : 'mock-label'}>
            {liveStatistics ? 'LIVE · RASTER VALIDATED' : statisticsLoading ? 'CHECKING' : 'RASTER UNCONFIGURED'}
          </span>
        </div>
        {statisticsLoading && <p>Checking approved HiRISE raster availability and reading statistics…</p>}
        {statisticsError && (
          <p className="dataset-help" role="status">
            {statisticsError} {provenance ? `(${provenance.raster_status_detail})` : ''} Supplied historical reference
            figures below are preserved separately and are not substituted for live calculations.
          </p>
        )}
        {provenanceError && !provenance && <p className="dataset-help">{provenanceError}</p>}
        {liveStatistics && (
          <>
            <p>
              {liveStatistics.product.item_id} · {liveStatistics.product.instrument} ·{' '}
              {liveStatistics.product.resolution_m_per_pixel} m/pixel · {liveStatistics.product.vertical_datum}
            </p>
            <div className="live-stats-grid">
              <span>
                Minimum <strong>{liveStatistics.minimum.toFixed(3)} {liveStatistics.product.elevation_units}</strong>
              </span>
              <span>
                Maximum <strong>{liveStatistics.maximum.toFixed(3)} {liveStatistics.product.elevation_units}</strong>
              </span>
              <span>
                Mean <strong>{liveStatistics.mean.toFixed(3)} {liveStatistics.product.elevation_units}</strong>
              </span>
              <span>
                Population σ{' '}
                <strong>
                  {liveStatistics.population_standard_deviation.toFixed(3)} {liveStatistics.product.elevation_units}
                </strong>
              </span>
              <span>
                Valid pixels <strong>{liveStatistics.valid_pixels.toLocaleString()}</strong>
              </span>
              <span>
                NoData pixels <strong>{liveStatistics.nodata_pixels.toLocaleString()}</strong>
              </span>
            </div>
            <small>
              Processed {new Date(liveStatistics.provenance.processed_at).toLocaleString()} ·{' '}
              {liveStatistics.provenance.method}
            </small>
          </>
        )}
        {provenance && (
          <div className="provenance-strip">
            <span>
              Registered products: <strong>{registeredProducts.length || 1}</strong> ({registeredProducts[0]?.product.item_id ?? REGISTERED_PRODUCT_ID})
            </span>
            <span>
              Registry status: <strong>{provenance.raster_status}</strong>
            </span>
            <span>
              Expected raster:{' '}
              <strong>
                {provenance.expected_dimensions.width} × {provenance.expected_dimensions.height} ·{' '}
                {provenance.expected_dimensions.dtype}
              </strong>
            </span>
            <span>
              CRS linear unit: <strong>{provenance.raster?.crs_linear_unit ?? 'unknown (raw CRS)'}</strong>
            </span>
          </div>
        )}
      </section>

      {/* Geology & Surface Morphology Intelligence */}
      <section className="live-processing" aria-labelledby="geology-intel-title">
        <div className="control-head">
          <div>
            <span className="eyebrow" id="geology-intel-title">
              GEOLOGY &amp; SURFACE MORPHOLOGY INTELLIGENCE
            </span>
            <h2 className="panel-subtitle">Slope-class morphology &amp; regional geologic provenance</h2>
          </div>
          <span className={windowData?.slope_distribution ? 'live-pill' : 'mock-label'}>
            {windowData?.slope_distribution ? 'LIVE · HORN SLOPE CLASSES' : 'REFERENCE CONTEXT ONLY'}
          </span>
        </div>
        {windowData?.slope_distribution ? (
          <div className="geology-bars">
            {[
              { label: 'Gentle (< 5°)', count: windowData.slope_distribution.gentle_lt_5_deg, tone: 'gentle' },
              { label: 'Moderate (5–15°)', count: windowData.slope_distribution.moderate_5_to_15_deg, tone: 'moderate' },
              { label: 'Steep (15–25°)', count: windowData.slope_distribution.steep_15_to_25_deg, tone: 'steep' },
              { label: 'Very steep (≥ 25°)', count: windowData.slope_distribution.very_steep_gte_25_deg, tone: 'extreme' },
            ].map((bucket) => {
              const total = Math.max(1, windowData.slope_distribution?.valid_cells ?? 1)
              const pct = (bucket.count / total) * 100
              return (
                <div className="geology-bar-row" key={bucket.label}>
                  <span>{bucket.label}</span>
                  <div className="geology-bar-track">
                    <i className={bucket.tone} style={{ width: `${pct.toFixed(1)}%` }} />
                  </div>
                  <strong>
                    {bucket.count.toLocaleString()} ({pct.toFixed(1)}%)
                  </strong>
                </div>
              )
            })}
            <small>
              Mean window slope: {windowData.slope_distribution.mean_slope_deg?.toFixed(2) ?? 'N/A'}° · Max:{' '}
              {windowData.slope_distribution.max_slope_deg?.toFixed(2) ?? 'N/A'}° (computed from{' '}
              {windowData.slope_distribution.valid_cells.toLocaleString()} valid 3×3 Horn cells; not mineralogical
              classification).
            </small>
          </div>
        ) : (
          <p>
            Compute a terrain window below to derive live Horn 3×3 slope-class morphology histograms when a host raster
            is active. No mineral composition or automated rock classification is fabricated from imagery alone.
          </p>
        )}
        <div className="geology-ref-grid">
          <article>
            <strong>South Polar Residual Cap (DTEPD_076532_0920)</strong>
            <span>DOCUMENTED REFERENCE · USGS / HiRISE</span>
            <p>
              Planum Australe CO₂/H₂O ice-layered residual cap morphology (`lAp` / polar layered deposits in USGS
              geologic maps); steep scarps and sublimation pits occur locally.
            </p>
          </article>
          <article>
            <strong>Jezero Crater Delta &amp; Rim</strong>
            <span>DOCUMENTED REFERENCE · USGS / MARS 2020</span>
            <p>
              Noachian–Hesperian lacustrine delta fan and crater floor units; regional HiRISE &amp; CTX DTMs are
              discoverable via the Mars Intelligence Map and Data Catalogue.
            </p>
          </article>
          <article>
            <strong>USGS Planetary Geologic Maps</strong>
            <span>EXTERNAL SOURCE · NOT PIXEL-INGESTED</span>
            <p>
              Standardized global and regional Mars geologic units are maintained by{' '}
              <a href="https://astrogeology-usgs.hub.arcgis.com/pages/interactive-maps-mars" target="_blank" rel="noreferrer">
                USGS Astrogeology Mars Geologic Maps ↗
              </a>
              .
            </p>
          </article>
        </div>
      </section>

      {/* Bounded Terrain Window Analyzer */}
      <section className="live-processing" aria-labelledby="window-analyzer-title">
        <div className="control-head">
          <div>
            <span className="eyebrow" id="window-analyzer-title">
              BOUNDED TERRAIN WINDOW · HORN 3×3 DERIVATIVES
            </span>
            <h2 className="panel-subtitle">Elevation, slope, aspect, and hillshade matrix</h2>
          </div>
          <span className="live-pill">GET /api/v1/dtm/…/window</span>
        </div>
        <p>
          Requests up to 128 × 128 pixels with a 1-pixel halo for Horn 3×3 derivatives. Edge cells and neighborhoods
          containing NoData are masked explicitly.
        </p>
        <form onSubmit={requestWindow} className="profile-form">
          <label>
            col off
            <input
              type="number"
              min="0"
              max={reference.raster.columns - 3}
              value={windowInput.colOff}
              onChange={(e) => setWindowInput((c) => ({ ...c, colOff: e.target.value }))}
            />
          </label>
          <label>
            row off
            <input
              type="number"
              min="0"
              max={reference.raster.rows - 3}
              value={windowInput.rowOff}
              onChange={(e) => setWindowInput((c) => ({ ...c, rowOff: e.target.value }))}
            />
          </label>
          <label>
            width
            <input
              type="number"
              min="3"
              max="128"
              value={windowInput.width}
              onChange={(e) => setWindowInput((c) => ({ ...c, width: e.target.value }))}
            />
          </label>
          <label>
            height
            <input
              type="number"
              min="3"
              max="128"
              value={windowInput.height}
              onChange={(e) => setWindowInput((c) => ({ ...c, height: e.target.value }))}
            />
          </label>
          <label>
            sun az (°)
            <input
              type="number"
              min="0"
              max="359"
              value={windowInput.azimuth}
              onChange={(e) => setWindowInput((c) => ({ ...c, azimuth: e.target.value }))}
            />
          </label>
          <label>
            sun alt (°)
            <input
              type="number"
              min="1"
              max="90"
              value={windowInput.altitude}
              onChange={(e) => setWindowInput((c) => ({ ...c, altitude: e.target.value }))}
            />
          </label>
          <button type="submit" disabled={windowLoading}>
            {windowLoading ? 'Computing…' : 'Compute terrain window'}
          </button>
        </form>
        {windowError && (
          <p className="assistant-error" role="status">
            {windowError}
          </p>
        )}
        {windowData && (
          <div className="window-results">
            <div className="layer-switch" role="group" aria-label="Terrain derivative layer">
              {(Object.keys(LAYER_LABELS) as WindowLayerKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={windowLayer === key ? 'selected' : ''}
                  aria-pressed={windowLayer === key}
                  onClick={() => setWindowLayer(key)}
                >
                  {LAYER_LABELS[key].label}
                </button>
              ))}
            </div>
            <TerrainWindowCanvas windowData={windowData} layer={windowLayer} />
          </div>
        )}
      </section>

      {/* Elevation Profile */}
      <section className="profile-request" aria-labelledby="profile-request-title">
        <div className="control-head">
          <span className="eyebrow" id="profile-request-title">
            ELEVATION PROFILE · NEAREST-PIXEL TRANSECT
          </span>
          <span className="live-pill">GET /api/v1/dtm/…/profile</span>
        </div>
        <p>Sample elevation values between two pixel coordinates. NoData cells remain explicit gaps.</p>
        <form onSubmit={requestProfile} className="profile-form">
          {(['startCol', 'startRow', 'endCol', 'endRow'] as const).map((key) => (
            <label key={key}>
              {key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}
              <input
                type="number"
                min="0"
                step="1"
                value={profilePixels[key]}
                onChange={(event) => setProfilePixels((current) => ({ ...current, [key]: event.target.value }))}
              />
            </label>
          ))}
          <button type="submit" disabled={profileLoading}>
            {profileLoading ? 'Sampling…' : 'Load live profile'}
          </button>
        </form>
        {profileError && (
          <p className="assistant-error" role="status">
            {profileError}
          </p>
        )}
        {profile && <ElevationProfileChart profile={profile} />}
      </section>

      {/* Optional Claude Science Assistant */}
      <section className="terrain-assistant" aria-labelledby="terrain-assistant-title" aria-live="polite">
        <div className="control-head">
          <div>
            <span className="eyebrow warm">
              <span className="eyebrow-line" />
              OPTIONAL AI SCIENCE ASSISTANT
            </span>
            <h2 id="terrain-assistant-title">Interpret measured terrain context</h2>
          </div>
          <span className="assistant-pill">
            {aiConfigured
              ? `BACKEND ENABLED · ${backendHealth?.ai?.model}`
              : 'BACKEND AI DISABLED / UNCONFIGURED'}
          </span>
        </div>
        <p className="assistant-intro">
          Submits only verified backend statistics, your selected analysis window (capped at 64×64 for summary context),
          and optional active profile to Claude on the server. Supplied static reference figures are never sent as live
          measurements.
        </p>
        <div className="assistant-controls">
          <label className="assistant-question-label">
            Optional research focus
            <input
              type="text"
              maxLength={280}
              value={focusQuestion}
              onChange={(e) => setFocusQuestion(e.target.value)}
              placeholder="e.g., Summarize slope distribution and NoData uncertainty in this window"
            />
          </label>
          <button
            type="button"
            className={aiConfigured && liveStatistics ? 'assistant-button' : 'secondary-action'}
            onClick={explainTerrain}
            disabled={assistantLoading}
          >
            {assistantLoading ? 'Preparing scientific context…' : 'Explain measured terrain'}
          </button>
        </div>
        <p className="assistant-verification">
          AI-generated interpretations require independent scientific verification and never constitute a route-safety or
          landing-site certification.
        </p>
        {assistantError && (
          <p className="assistant-error" role="status">
            {assistantError}
          </p>
        )}
        {assistantResult && (
          <div className="assistant-result">
            <section aria-labelledby="assistant-measured-title">
              <h3 id="assistant-measured-title">
                Measured inputs · {assistantResult.measured.product.instrument}
              </h3>
              <p>
                {assistantResult.item_id} · {assistantResult.measured.product.region} ·{' '}
                {assistantResult.measured.product.elevation_units} · {assistantResult.measured.product.vertical_datum}
              </p>
              <div className="assistant-metrics">
                <span>
                  Full raster mean{' '}
                  <strong>
                    {assistantResult.measured.statistics.mean.toFixed(2)}{' '}
                    {assistantResult.measured.product.elevation_units}
                  </strong>
                </span>
                <span>
                  Window slope range{' '}
                  <strong>
                    {assistantResult.measured.window.slope_degrees.minimum?.toFixed(2) ?? 'NoData'}–
                    {assistantResult.measured.window.slope_degrees.maximum?.toFixed(2) ?? 'NoData'}°
                  </strong>
                </span>
                <span>
                  Circular aspect mean{' '}
                  <strong>
                    {assistantResult.measured.window.aspect_degrees_clockwise_from_north.circular_mean?.toFixed(1) ??
                      'Undefined'}
                    °
                  </strong>
                </span>
                <span>
                  Hillshade range{' '}
                  <strong>
                    {assistantResult.measured.window.hillshade_0_255.minimum?.toFixed(0) ?? 'NoData'}–
                    {assistantResult.measured.window.hillshade_0_255.maximum?.toFixed(0) ?? 'NoData'} / 255
                  </strong>
                </span>
                <span>
                  NoData pixels <strong>{assistantResult.measured.statistics.nodata_pixels.toLocaleString()}</strong>
                </span>
                <span>
                  Analysis window{' '}
                  <strong>
                    {assistantResult.measured.window.pixel_bounds.width}×
                    {assistantResult.measured.window.pixel_bounds.height} · col{' '}
                    {assistantResult.measured.window.pixel_bounds.col_off}, row{' '}
                    {assistantResult.measured.window.pixel_bounds.row_off}
                  </strong>
                </span>
              </div>
              {assistantResult.measured.profile && (
                <p>
                  Profile · {assistantResult.measured.profile.valid_sample_count}/
                  {assistantResult.measured.profile.sample_count} valid samples · elevation range{' '}
                  {assistantResult.measured.profile.elevation_range
                    ?.map((value) => `${value.toFixed(2)} ${assistantResult.measured.product.elevation_units}`)
                    .join(' to ') ?? 'NoData'}{' '}
                  · distances are raw raster CRS units, not asserted metres.
                </p>
              )}
            </section>
            <section aria-labelledby="assistant-summary-title">
              <h3 id="assistant-summary-title">AI interpretation · {assistantResult.model}</h3>
              <p>{assistantResult.interpretation.summary}</p>
              <h4>Observations</h4>
              <ul>
                {assistantResult.interpretation.observations.map((item, index) => (
                  <li key={`observation-${index}`}>{item}</li>
                ))}
              </ul>
              <h4>Limitations</h4>
              <ul>
                {assistantResult.interpretation.limitations.map((item, index) => (
                  <li key={`limitation-${index}`}>{item}</li>
                ))}
              </ul>
              <p className="assistant-verification">{assistantResult.verification_notice}</p>
              <p className="assistant-sources">Sources: {assistantResult.measured.provenance.sources.join(' · ')}</p>
            </section>
          </div>
        )}
      </section>

      {/* Supplied Reference Provenance Record */}
      <section className="verified-dtm" aria-labelledby="verified-dtm-title">
        <div className="verified-dtm-heading">
          <div>
            <span className="eyebrow">SUPPLIED HISTORICAL REFERENCE · NOT LIVE</span>
            <h2 id="verified-dtm-title">{reference.product.region}</h2>
            <p>
              {reference.product.productId} · {reference.product.instrument} · {reference.product.mission} ·{' '}
              {reference.product.producer}
            </p>
            <p>
              {reference.product.stereoProductId} · {reference.product.collection} · {reference.product.productType}
            </p>
          </div>
          <span className="verified-pill">
            {reference.raster.columns} × {reference.raster.rows} · {reference.raster.bands} band ·{' '}
            {reference.raster.dataType}
          </span>
        </div>

        <div className="dtm-stats" aria-label="Supplied reference elevation statistics; not live calculations">
          <div>
            <span>Minimum · reference</span>
            <strong>{number.format(reference.statistics.minimumMeters)} m</strong>
          </div>
          <div>
            <span>Maximum · reference</span>
            <strong>{number.format(reference.statistics.maximumMeters)} m</strong>
          </div>
          <div>
            <span>Mean · approximate</span>
            <strong>{number.format(reference.statistics.meanMetersApprox)} m</strong>
          </div>
          <div>
            <span>Std. deviation · approx</span>
            <strong>{number.format(reference.statistics.standardDeviationMetersApprox)} m</strong>
          </div>
          <div>
            <span>Valid · {referencePercent(reference.raster.validPixels)}</span>
            <strong>{number.format(reference.raster.validPixels)}</strong>
          </div>
          <div>
            <span>NoData · {referencePercent(reference.raster.noDataPixels)}</span>
            <strong>{number.format(reference.raster.noDataPixels)}</strong>
          </div>
        </div>

        <div className="dtm-reference-details">
          <span>
            PDS map scale: <strong>{reference.raster.pdsMapScaleMetersPerPixel} m/pixel</strong> · Header pixel size:{' '}
            <strong>~{reference.raster.headerPixelSizeMetersApprox} m/pixel</strong>
          </span>
          <span>
            Projection: <strong>Mars {reference.projection.name}</strong> ({reference.projection.latitudeType},
            east-positive; centre {reference.projection.centerLatitudeDegrees}° lat,{' '}
            {reference.projection.centerLongitudeDegrees}° lon; radii A/B/C{' '}
            {reference.projection.marsRadiiKilometers.a}/{reference.projection.marsRadiiKilometers.b}/
            {reference.projection.marsRadiiKilometers.c} km).
          </span>
          <span>
            Vertical datum: <strong>{reference.elevation.verticalDatum}</strong> · {reference.elevation.verticalReference}
          </span>
          <span>
            NoData: PDS bits <strong>{reference.noData.pdsBitPattern}</strong> (float32 ≈{' '}
            {reference.noData.float32ValueApprox})
          </span>
          <span>
            Sources:{' '}
            <a href={reference.provenance.pdsProductDirectory} target="_blank" rel="noreferrer">
              PDS product directory ↗
            </a>{' '}
            ·{' '}
            <a href={reference.provenance.hiriseProductPage} target="_blank" rel="noreferrer">
              HiRISE product page ↗
            </a>
          </span>
        </div>

        <p className="dtm-limitations">
          <strong>Limitations:</strong> {reference.limitations.join(' ')}
        </p>
      </section>
    </div>
  )
}
