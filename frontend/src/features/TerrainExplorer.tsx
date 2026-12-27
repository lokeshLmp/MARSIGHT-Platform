import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { hiriseDtmReference } from './hiriseDtmReference'
import {
  getElevationProfile,
  getProductProvenance,
  getRemoteCogProfile,
  getRemoteCogProfileBetween,
  getRemoteCogWindow,
  getRemoteCogWindowAt,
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
import { buildTerrainExplanationProfileInput, type PixelProfileCoords } from './missionState'
import './terrain-explorer.css'

type WindowLayerKey =
  | 'elevation'
  | 'slope_degrees'
  | 'aspect_degrees_clockwise_from_north'
  | 'hillshade_0_255'

export type CogAnalysisTarget = {
  itemId: string
  collection: string
  label?: string
  centerCoord?: MarsCoordinate
}

const PRESET_COG_TARGETS: CogAnalysisTarget[] = [
  {
    itemId: 'DTEEC_002387_1985_003798_1985_A01',
    collection: 'mro_hirise_socet_dtms',
    label: 'Jezero Three Forks / Neretva · HiRISE (1.02 m/px)',
    centerCoord: { latDeg: 18.498, lonDeg: 77.402 },
  },
  {
    itemId: 'J10_048842_1986_XN_18N282W__J11_048908_1986_XN_18N282W',
    collection: 'mro_ctx_controlled_usgs_dtms',
    label: 'Jezero Basin Wide · CTX Alt (~20.12 m/px, coarser than HiRISE)',
    centerCoord: { latDeg: 18.498, lonDeg: 77.402 },
  },
  {
    itemId: 'DTEEC_048842_1985_048908_1985_U01',
    collection: 'mro_hirise_socet_dtms',
    label: 'Jezero Crater East / Belva · HiRISE (1.02 m/px)',
    centerCoord: { latDeg: 18.4627, lonDeg: 77.5228 },
  },
  {
    itemId: 'DTEEC_019698_1750_019988_1750_U01',
    collection: 'mro_hirise_socet_dtms',
    label: 'Gale Crater / Gediz Foothills · HiRISE (1.01 m/px)',
    centerCoord: { latDeg: -4.8846, lonDeg: 137.3755 },
  },
  {
    itemId: REGISTERED_PRODUCT_ID,
    collection: 'mro_hirise_socet_dtms',
    label: 'South Polar Residual Cap · HiRISE (2.01 m/px)',
    centerCoord: { latDeg: -87.9, lonDeg: -114.5 },
  },
]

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
            const c = Math.min(
              windowData.width - 1,
              Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * windowData.width)),
            )
            const r = Math.min(
              windowData.height - 1,
              Math.max(0, Math.floor(((event.clientY - rect.top) / rect.height) * windowData.height)),
            )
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
              : 'All cells NoData / masked (try shifting window toward raster center)'}
          </strong>
        </span>
        <span>
          Valid pixels: <strong>{windowData.valid_pixels.toLocaleString()}</strong> · NoData:{' '}
          <strong>{windowData.nodata_pixels.toLocaleString()}</strong>
        </span>
        <span>
          Raster: <strong>{windowData.raster.width} × {windowData.raster.height}</strong> · Spacing:{' '}
          <strong>
            {typeof (windowData.spacing_m_used ?? windowData.raster.resolution[0]) === 'number' &&
            Number.isFinite(windowData.spacing_m_used ?? windowData.raster.resolution[0])
              ? `${(windowData.spacing_m_used ?? windowData.raster.resolution[0]).toFixed(2)} m`
              : 'Unavailable'}
          </strong>
          {windowData.processing_ms != null ? ` · Processed in ${windowData.processing_ms.toFixed(0)} ms` : ''}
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
    return (
      <p className="dataset-help">
        All {profile.samples.length} sampled pixels along this transect are NoData. Shift coordinates toward the center
        of the DTM footprint.
      </p>
    )
  }

  const validMetrics = profile.samples.some((s) => s.distance_m != null)
  const metricValues = profile.samples.map((s) => s.distance_m ?? s.distance_crs_units)
  const minE = Math.min(...validValues)
  const maxE = Math.max(...validValues)
  const maxD = Math.max(...metricValues, 1)
  const unitTag = validMetrics ? 'm' : 'CRS'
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
    const dist = sample.distance_m ?? sample.distance_crs_units
    const x = 44 + (dist / maxD) * 536
    const y = 148 - ((sample.elevation - minE) / spanE) * 124
    current.push(`${x.toFixed(1)},${y.toFixed(1)}`)
  })
  if (current.length > 0) segments.push(current.join(' '))

  return (
    <div className="profile-chart-box">
      <svg viewBox="0 0 600 176" className="profile-svg" role="img" aria-label="Elevation profile transect chart">
        <line x1="44" y1="24" x2="580" y2="24" stroke="var(--line)" strokeDasharray="3 3" />
        <line x1="44" y1="86" x2="580" y2="86" stroke="var(--line)" strokeDasharray="3 3" />
        <line x1="44" y1="148" x2="580" y2="148" stroke="var(--line-strong)" />
        <line x1="44" y1="24" x2="44" y2="148" stroke="var(--line-strong)" />
        <text x="6" y="28" fill="var(--faint)" fontSize="10">{maxE.toFixed(1)}m</text>
        <text x="6" y="90" fill="var(--faint)" fontSize="10">{((minE + maxE) / 2).toFixed(1)}m</text>
        <text x="6" y="150" fill="var(--faint)" fontSize="10">{minE.toFixed(1)}m</text>
        <text x="44" y="166" fill="var(--faint)" fontSize="10">0 {unitTag}</text>
        <text x="515" y="166" fill="var(--faint)" fontSize="10">{maxD.toFixed(1)} {unitTag}</text>
        {segments.map((pts, idx) => (
          <polyline
            key={idx}
            points={pts}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
      <p className="live-profile-meta">
        LIVE · {validValues.length}/{profile.samples.length} valid samples · {minE.toFixed(2)} m to {maxE.toFixed(2)} m
        · {validMetrics ? 'projected metric CRS distance' : 'distances in raw raster CRS units'} (breaks indicate NoData gaps)
        {profile.processing_ms != null ? ` · ${profile.processing_ms.toFixed(0)} ms` : ''} ·{' '}
        {new Date(profile.provenance.processed_at).toLocaleString()}
      </p>
    </div>
  )
}

function centeredProfileCoords(coord: MarsCoordinate) {
  const clampLon = (v: number) => Math.max(-180, Math.min(180, v))
  const clampLat = (v: number) => Math.max(-90, Math.min(90, v))
  return {
    startLonDeg: clampLon(coord.lonDeg - 0.008).toFixed(4),
    startLatDeg: clampLat(coord.latDeg - 0.008).toFixed(4),
    endLonDeg: clampLon(coord.lonDeg + 0.008).toFixed(4),
    endLatDeg: clampLat(coord.latDeg + 0.008).toFixed(4),
  }
}

export function TerrainExplorer({
  onBack,
  connectivity,
  selectedCogTarget,
  selectedCoord,
  routeWaypoints,
  onWindowComputed,
  onProfileComputed,
}: {
  onBack: () => void
  connectivity: ConnectivitySnapshot & { retry: () => void }
  selectedCogTarget?: CogAnalysisTarget | null
  selectedCoord?: MarsCoordinate | null
  routeWaypoints?: Array<MarsCoordinate & { label?: string }>
  onWindowComputed?: (windowData: TerrainWindowAnalysis) => void
  onProfileComputed?: (profileData: ElevationProfile) => void
}) {
  const [activeTarget, setActiveTarget] = useState<CogAnalysisTarget>(
    () => selectedCogTarget ?? PRESET_COG_TARGETS[0],
  )
  const initialGeoCenter = selectedCogTarget?.centerCoord ?? selectedCoord ?? { lonDeg: -114.5, latDeg: -87.9 }
  const [windowMode, setWindowMode] = useState<'pixel' | 'geo'>(() =>
    selectedCogTarget?.centerCoord ? 'geo' : 'pixel',
  )
  const [geoInput, setGeoInput] = useState(() => ({
    lonDeg: initialGeoCenter.lonDeg.toFixed(4),
    latDeg: initialGeoCenter.latDeg.toFixed(4),
  }))
  const [profileMode, setProfileMode] = useState<'pixel' | 'geo'>(() =>
    selectedCogTarget?.centerCoord ? 'geo' : 'pixel',
  )
  const [profileGeo, setProfileGeo] = useState(() => centeredProfileCoords(initialGeoCenter))

  useEffect(() => {
    if (selectedCogTarget) {
      setActiveTarget(selectedCogTarget)
      setWindowData(null)
      setProfile(null)
      const nextCenter = selectedCogTarget.centerCoord ?? selectedCoord
      if (nextCenter) {
        setGeoInput({ lonDeg: nextCenter.lonDeg.toFixed(4), latDeg: nextCenter.latDeg.toFixed(4) })
        setProfileGeo(centeredProfileCoords(nextCenter))
      }
      if (selectedCogTarget.centerCoord) {
        setWindowMode('geo')
        setProfileMode('geo')
      }
    }
  }, [selectedCogTarget, selectedCoord])

  useEffect(() => {
    if (selectedCoord && !selectedCogTarget?.centerCoord) {
      setGeoInput({ lonDeg: selectedCoord.lonDeg.toFixed(4), latDeg: selectedCoord.latDeg.toFixed(4) })
      setProfileGeo(centeredProfileCoords(selectedCoord))
    }
  }, [selectedCoord, selectedCogTarget])

  const [liveStatistics, setLiveStatistics] = useState<TerrainStatistics | null>(null)
  const [statisticsError, setStatisticsError] = useState<string | null>(null)
  const [statisticsLoading, setStatisticsLoading] = useState(true)

  const [registeredProducts, setRegisteredProducts] = useState<RegisteredProductSummary[]>([])
  const [provenance, setProvenance] = useState<ProductProvenance | null>(null)
  const [provenanceError, setProvenanceError] = useState<string | null>(null)

  const [windowInput, setWindowInput] = useState({
    colOff: '960',
    rowOff: '960',
    width: '64',
    height: '64',
    azimuth: '315',
    altitude: '45',
  })
  const [windowData, setWindowData] = useState<TerrainWindowAnalysis | null>(null)
  const [windowLayer, setWindowLayer] = useState<WindowLayerKey>('slope_degrees')
  const [windowLoading, setWindowLoading] = useState(false)
  const [windowError, setWindowError] = useState<string | null>(null)

  const [profile, setProfile] = useState<ElevationProfile | null>(null)
  const [profileSource, setProfileSource] = useState<'geo' | 'pixel' | null>(null)
  const [lastPixelProfileCoords, setLastPixelProfileCoords] = useState<PixelProfileCoords | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profilePixels, setProfilePixels] = useState({
    startCol: '960',
    startRow: '960',
    endCol: '1080',
    endRow: '1040',
  })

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
        /* Handled cleanly by connectivity & provenance checks. */
      })

    getTerrainStatistics(signal)
      .then((result) => setLiveStatistics(result))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setLiveStatistics(null)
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

  const useLocalHostRaster =
    Boolean(liveStatistics) && activeTarget.itemId === REGISTERED_PRODUCT_ID

  async function requestWindow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWindowLoading(true)
    setWindowError(null)
    try {
      const width = Number(windowInput.width)
      const height = Number(windowInput.height)
      const azimuth = Number(windowInput.azimuth)
      const altitude = Number(windowInput.altitude)
      if (![width, height].every(Number.isInteger) || width < 3 || height < 3 || width > 128 || height > 128) {
        throw new Error('Window dimensions must be integers between 3 and 128 pixels.')
      }
      if (
        !Number.isFinite(azimuth) ||
        azimuth < 0 ||
        azimuth >= 360 ||
        !Number.isFinite(altitude) ||
        altitude <= 0 ||
        altitude > 90
      ) {
        throw new Error('Sun azimuth must be in [0, 360) and altitude in (0, 90] degrees.')
      }
      let result: TerrainWindowAnalysis
      if (windowMode === 'geo') {
        const lonDeg = Number(geoInput.lonDeg)
        const latDeg = Number(geoInput.latDeg)
        if (!Number.isFinite(lonDeg) || lonDeg < -180 || lonDeg > 180) {
          throw new Error('Longitude must be between -180° and +180° (east-positive).')
        }
        if (!Number.isFinite(latDeg) || latDeg < -90 || latDeg > 90) {
          throw new Error('Latitude must be between -90° and +90°.')
        }
        result = await getRemoteCogWindowAt({
          itemId: activeTarget.itemId,
          collection: activeTarget.collection,
          lonDeg,
          latDeg,
          width,
          height,
          sunAzimuthDeg: azimuth,
          sunAltitudeDeg: altitude,
        })
        setWindowInput((curr) => ({
          ...curr,
          colOff: String(result.col_off),
          rowOff: String(result.row_off),
        }))
      } else {
        const colOff = Number(windowInput.colOff)
        const rowOff = Number(windowInput.rowOff)
        if (!Number.isInteger(colOff) || !Number.isInteger(rowOff) || colOff < 0 || rowOff < 0) {
          throw new Error('Pixel offsets col_off and row_off must be non-negative integers.')
        }
        result = useLocalHostRaster
          ? await getTerrainWindow({ colOff, rowOff, width, height, sunAzimuthDeg: azimuth, sunAltitudeDeg: altitude })
          : await getRemoteCogWindow({
              itemId: activeTarget.itemId,
              collection: activeTarget.collection,
              colOff,
              rowOff,
              width,
              height,
              sunAzimuthDeg: azimuth,
              sunAltitudeDeg: altitude,
            })
      }
      setWindowData(result)
      onWindowComputed?.(result)
    } catch (error) {
      setWindowError(error instanceof Error ? error.message : 'Terrain processing failed.')
    } finally {
      setWindowLoading(false)
    }
  }

  async function requestProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProfileLoading(true)
    setProfileError(null)
    setProfile(null)
    setProfileSource(null)
    setLastPixelProfileCoords(null)
    try {
      let result: ElevationProfile
      if (profileMode === 'geo') {
        const sLon = Number(profileGeo.startLonDeg)
        const sLat = Number(profileGeo.startLatDeg)
        const eLon = Number(profileGeo.endLonDeg)
        const eLat = Number(profileGeo.endLatDeg)
        if (![sLon, eLon].every((v) => Number.isFinite(v) && v >= -180 && v <= 180)) {
          throw new Error('Start and end longitudes must be within [-180°, +180°].')
        }
        if (![sLat, eLat].every((v) => Number.isFinite(v) && v >= -90 && v <= 90)) {
          throw new Error('Start and end latitudes must be within [-90°, +90°].')
        }
        result = await getRemoteCogProfileBetween({
          itemId: activeTarget.itemId,
          collection: activeTarget.collection,
          startLonDeg: sLon,
          startLatDeg: sLat,
          endLonDeg: eLon,
          endLatDeg: eLat,
        })
        setProfile(result)
        setProfileSource('geo')
        setLastPixelProfileCoords(null)
      } else {
        const coordinates = [
          Number(profilePixels.startCol),
          Number(profilePixels.startRow),
          Number(profilePixels.endCol),
          Number(profilePixels.endRow),
        ]
        if (coordinates.some((value) => !Number.isInteger(value) || value < 0)) {
          throw new Error('Enter non-negative integer pixel coordinates.')
        }
        result = useLocalHostRaster
          ? await getElevationProfile(coordinates[0], coordinates[1], coordinates[2], coordinates[3])
          : await getRemoteCogProfile({
              itemId: activeTarget.itemId,
              collection: activeTarget.collection,
              startCol: coordinates[0],
              startRow: coordinates[1],
              endCol: coordinates[2],
              endRow: coordinates[3],
            })
        setProfile(result)
        setProfileSource('pixel')
        setLastPixelProfileCoords({
          startCol: coordinates[0],
          startRow: coordinates[1],
          endCol: coordinates[2],
          endRow: coordinates[3],
        })
      }
      onProfileComputed?.(result)
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'The profile request failed.')
    } finally {
      setProfileLoading(false)
    }
  }

  async function explainTerrain() {
    if (!connectivity.health?.ai?.enabled) {
      setAssistantError('AI interpretation is disabled by current project configuration (MARSIGHT_CLAUDE_ENABLED=false).')
      return
    }
    setAssistantLoading(true)
    setAssistantError(null)
    setAssistantResult(null)
    try {
      const profilePayload = buildTerrainExplanationProfileInput({
        hasProfile: Boolean(profile),
        profileSource,
        pixelCoords: lastPixelProfileCoords,
      })
      const winCol = Number(windowInput.colOff)
      const winRow = Number(windowInput.rowOff)
      const winW = Math.min(64, Math.max(3, Number(windowInput.width) || 32))
      const winH = Math.min(64, Math.max(3, Number(windowInput.height) || 32))
      setAssistantResult(
        await requestTerrainExplanation({
          item_id: activeTarget.itemId,
          window: {
            colOff: Number.isInteger(winCol) && winCol >= 0 ? winCol : 0,
            rowOff: Number.isInteger(winRow) && winRow >= 0 ? winRow : 0,
            width: winW,
            height: winH,
          },
          profile: profilePayload,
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
  const aiConfigured = Boolean(connectivity.health?.ai?.enabled)
  const apiOffline = connectivity.phase === 'offline'

  const targetChoices = useMemo(() => {
    const exists = PRESET_COG_TARGETS.some((t) => t.itemId === activeTarget.itemId)
    return exists ? PRESET_COG_TARGETS : [activeTarget, ...PRESET_COG_TARGETS]
  }, [activeTarget])

  return (
    <div className="explorer-page">
      <div className="explorer-titlebar">
        <button type="button" className="back-link" onClick={onBack}>
          ← <span>Mission overview</span>
        </button>
        <span className={apiOffline ? 'status-pill-warn' : 'live-pill'}>
          {apiOffline
            ? 'API OFFLINE'
            : liveStatistics
              ? 'LOCAL RASTER + REMOTE COG READY'
              : 'API ONLINE · REMOTE COG RANGE MODE'}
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
            NoData-aware HiRISE &amp; CTX terrain analysis combining registered local DTM statistics (when configured on
            the host) with live bounded USGS Cloud Optimized GeoTIFF range requests.
          </p>
        </div>
        <button
          type="button"
          className="reset-route"
          onClick={() => {
            connectivity.retry()
            loadBaseline()
          }}
        >
          Refresh backend status
        </button>
      </div>

      {/* Live Backend Processing & Provenance */}
      <section className="live-processing" aria-live="polite" aria-labelledby="live-processing-title">
        <div className="control-head">
          <span className="eyebrow" id="live-processing-title">
            BACKEND REGISTRY &amp; HOST RASTER · {REGISTERED_PRODUCT_ID}
          </span>
          <span className={liveStatistics ? 'live-pill' : 'mock-label'}>
            {apiOffline
              ? 'API OFFLINE'
              : liveStatistics
                ? 'LIVE · HOST RASTER'
                : statisticsLoading
                  ? 'CHECKING'
                  : 'HOST RASTER UNCONFIGURED'}
          </span>
        </div>
        {statisticsLoading && <p>Checking backend registry and approved raster availability…</p>}
        {!statisticsLoading && apiOffline && (
          <p className="assistant-error" role="alert">
            The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.
          </p>
        )}
        {!statisticsLoading && !apiOffline && statisticsError && (
          <p className="dataset-help" role="status">
            {statisticsError} {provenance ? `(${provenance.raster_status_detail})` : ''} Full-raster scans await{' '}
            <code>MARSIGHT_DTM_PATH</code> on the host; bounded terrain windows and profiles below execute live via
            Remote USGS COG Range Requests.
          </p>
        )}
        {provenanceError && !provenance && !apiOffline && <p className="dataset-help">{provenanceError}</p>}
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
              Registered products: <strong>{registeredProducts.length || 1}</strong> (
              {registeredProducts[0]?.product.item_id ?? REGISTERED_PRODUCT_ID})
            </span>
            <span>
              Host raster status: <strong>{provenance.raster_status}</strong>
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

      {/* Active Dataset Target Selector */}
      <section className="live-processing" aria-labelledby="cog-target-title">
        <div className="control-head">
          <div>
            <span className="eyebrow" id="cog-target-title">
              ACTIVE TERRAIN PRODUCT TARGET
            </span>
            <h2 className="panel-subtitle">{activeTarget.label || activeTarget.itemId}</h2>
          </div>
          <span className="live-pill">
            {useLocalHostRaster ? 'MODE: LOCAL RASTER' : 'MODE: REMOTE USGS COG (/vsicurl/)'}
          </span>
        </div>
        <div className="target-selector-row">
          <label className="target-select-label">
            Select HiRISE / CTX product
            <select
              value={activeTarget.itemId}
              onChange={(e) => {
                const picked = targetChoices.find((t) => t.itemId === e.target.value)
                if (picked) {
                  setActiveTarget(picked)
                  if (picked.centerCoord) {
                    setGeoInput({
                      lonDeg: picked.centerCoord.lonDeg.toFixed(4),
                      latDeg: picked.centerCoord.latDeg.toFixed(4),
                    })
                    setProfileGeo(centeredProfileCoords(picked.centerCoord))
                  }
                  setWindowData(null)
                  setProfile(null)
                  setWindowError(null)
                  setProfileError(null)
                }
              }}
            >
              {targetChoices.map((t) => (
                <option key={t.itemId} value={t.itemId}>
                  {t.label || `${t.itemId} (${t.collection})`}
                </option>
              ))}
            </select>
          </label>
          {windowData?.raster && (
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                const cx = Math.max(0, Math.floor(windowData.raster.width / 2) - 32)
                const cy = Math.max(0, Math.floor(windowData.raster.height / 2) - 32)
                setWindowInput((curr) => ({ ...curr, colOff: String(cx), rowOff: String(cy) }))
                setProfilePixels({
                  startCol: String(cx),
                  startRow: String(cy),
                  endCol: String(Math.min(windowData.raster.width - 1, cx + 100)),
                  endRow: String(Math.min(windowData.raster.height - 1, cy + 80)),
                })
                if (windowData.lonlat_bounds && windowData.lonlat_bounds.length === 4) {
                  const [w, s, e, n] = windowData.lonlat_bounds
                  const center = { lonDeg: (w + e) / 2, latDeg: (s + n) / 2 }
                  setGeoInput({ lonDeg: center.lonDeg.toFixed(4), latDeg: center.latDeg.toFixed(4) })
                  const dx = Math.min(0.015, Math.max(0.002, (e - w) * 0.2))
                  const dy = Math.min(0.015, Math.max(0.002, (n - s) * 0.2))
                  setProfileGeo({
                    startLonDeg: (center.lonDeg - dx).toFixed(4),
                    startLatDeg: (center.latDeg - dy).toFixed(4),
                    endLonDeg: (center.lonDeg + dx).toFixed(4),
                    endLatDeg: (center.latDeg + dy).toFixed(4),
                  })
                }
              }}
            >
              Center coordinates on raster
            </button>
          )}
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
          <span className="live-pill">
            {windowMode === 'geo'
              ? 'GET /api/v1/dtm/…/cog-window-at'
              : useLocalHostRaster
                ? 'GET /api/v1/dtm/…/window'
                : 'GET /api/v1/dtm/…/cog-window'}
          </span>
        </div>
        <div className="target-selector-row" style={{ marginBottom: 10 }}>
          <div className="layer-switch" role="group" aria-label="Terrain window coordinate mode">
            <button
              type="button"
              className={windowMode === 'pixel' ? 'selected' : ''}
              aria-pressed={windowMode === 'pixel'}
              onClick={() => setWindowMode('pixel')}
            >
              By pixel offset
            </button>
            <button
              type="button"
              className={windowMode === 'geo' ? 'selected' : ''}
              aria-pressed={windowMode === 'geo'}
              onClick={() => setWindowMode('geo')}
            >
              By Mars lat/lon
            </button>
          </div>
          {selectedCoord && (
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                setWindowMode('geo')
                setGeoInput({ lonDeg: selectedCoord.lonDeg.toFixed(4), latDeg: selectedCoord.latDeg.toFixed(4) })
              }}
            >
              Use clicked Mars coord ({selectedCoord.latDeg.toFixed(2)}°, {selectedCoord.lonDeg.toFixed(2)}°)
            </button>
          )}
        </div>
        <p>
          Samples up to 128 × 128 real DTM pixels with a 1-pixel halo for Horn 3×3 derivatives.{' '}
          {windowMode === 'geo'
            ? 'Projects planetocentric Mars 2000 coordinates into the raster CRS to center the window on your point.'
            : 'Edge cells and neighborhoods containing NoData are masked explicitly.'}
        </p>
        <form onSubmit={requestWindow} className="profile-form">
          {windowMode === 'geo' ? (
            <>
              <label>
                lon (°E)
                <input
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  value={geoInput.lonDeg}
                  onChange={(e) => setGeoInput((c) => ({ ...c, lonDeg: e.target.value }))}
                />
              </label>
              <label>
                lat (°N)
                <input
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  value={geoInput.latDeg}
                  onChange={(e) => setGeoInput((c) => ({ ...c, latDeg: e.target.value }))}
                />
              </label>
            </>
          ) : (
            <>
              <label>
                col off
                <input
                  type="number"
                  min="0"
                  value={windowInput.colOff}
                  onChange={(e) => setWindowInput((c) => ({ ...c, colOff: e.target.value }))}
                />
              </label>
              <label>
                row off
                <input
                  type="number"
                  min="0"
                  value={windowInput.rowOff}
                  onChange={(e) => setWindowInput((c) => ({ ...c, rowOff: e.target.value }))}
                />
              </label>
            </>
          )}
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
            {windowLoading ? 'Fetching & computing…' : 'Compute terrain window'}
          </button>
        </form>
        {windowError && (
          <p className="assistant-error" role="alert">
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
            {windowData.sampled_col != null && windowData.sampled_row != null && (
              <p className="dataset-help">
                <strong>Projected sample center:</strong> ({windowData.sampled_lat_deg?.toFixed(4)}° N,{' '}
                {windowData.sampled_lon_deg?.toFixed(4)}° E) → pixel ({windowData.sampled_col}, {windowData.sampled_row}
                ) · window offset ({windowData.col_off}, {windowData.row_off})
              </p>
            )}
            {windowData.stac_statistics && (
              <p className="dataset-help">
                <strong>STAC-published product summary (metadata only):</strong> min{' '}
                {windowData.stac_statistics.minimum?.toFixed(2) ?? '—'} m · max{' '}
                {windowData.stac_statistics.maximum?.toFixed(2) ?? '—'} m · mean{' '}
                {windowData.stac_statistics.mean?.toFixed(2) ?? '—'} m · valid{' '}
                {windowData.stac_statistics.valid_percent?.toFixed(1) ?? '—'}%
              </p>
            )}
            <small>
              Status: <strong>{windowData.processing_status ?? 'live_cog'}</strong> · Spacing:{' '}
              <strong>
                {typeof (windowData.spacing_m_used ?? windowData.raster.resolution[0]) === 'number' &&
                Number.isFinite(windowData.spacing_m_used ?? windowData.raster.resolution[0])
                  ? `${(windowData.spacing_m_used ?? windowData.raster.resolution[0]).toFixed(3)} m`
                  : 'Unavailable'}
              </strong>{' '}
              · Vertical:{' '}
              <strong>{windowData.vertical_reference ?? 'Mars 2000 / MOLA datum convention'}</strong>
              {windowData.acquisition_datetime_status === 'unverified_collection_placeholder'
                ? ' · Acquisition date: Unverified (STAC collection placeholder)'
                : windowData.acquisition_datetime
                  ? ` · STAC timestamp (${windowData.acquisition_datetime_verified ? 'verified' : 'unverified'}): ${windowData.acquisition_datetime}`
                  : ' · Acquisition date: Unavailable in STAC'}
              {windowData.software_versions
                ? ` · Engine: rasterio ${windowData.software_versions.rasterio ?? ''}, numpy ${windowData.software_versions.numpy ?? ''}`
                : ''}
            </small>
            <small>
              Method: {windowData.provenance.method} · Source: {windowData.provenance.sources[0]}
            </small>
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
            Click <strong>Compute terrain window</strong> above to derive live Horn 3×3 slope-class morphology
            histograms from real USGS DTM pixels. No mineral composition or rock classification is fabricated.
          </p>
        )}
        <div className="geology-ref-grid">
          <article>
            <strong>South Polar Residual Cap (DTEPD_076532_0920)</strong>
            <span>PUBLISHED USGS / HiRISE REFERENCE</span>
            <p>
              Planum Australe CO₂/H₂O ice-layered residual cap morphology (polar layered deposits in USGS geologic maps);
              steep scarps and sublimation pits occur locally.
            </p>
          </article>
          <article>
            <strong>Jezero Crater Delta &amp; Rim (DTEED_042328_1985)</strong>
            <span>PUBLISHED USGS / MARS 2020 REFERENCE</span>
            <p>
              Noachian–Hesperian lacustrine delta fan and crater floor units; regional HiRISE &amp; CTX DTMs can be
              sampled directly via Remote COG Range Mode above.
            </p>
          </article>
          <article>
            <strong>USGS Planetary Geologic Maps</strong>
            <span>EXTERNAL SOURCE · NOT PIXEL-INGESTED</span>
            <p>
              Standardized global and regional Mars geologic units are published by{' '}
              <a
                href="https://astrogeology-usgs.hub.arcgis.com/pages/interactive-maps-mars"
                target="_blank"
                rel="noreferrer"
              >
                USGS Astrogeology Mars Geologic Maps ↗
              </a>
              .
            </p>
          </article>
        </div>
      </section>

      {/* Elevation Profile */}
      <section className="profile-request" aria-labelledby="profile-request-title">
        <div className="control-head">
          <span className="eyebrow" id="profile-request-title">
            ELEVATION PROFILE · NEAREST-PIXEL TRANSECT
          </span>
          <span className="live-pill">
            {profileMode === 'geo'
              ? 'GET /api/v1/dtm/…/cog-profile-between'
              : useLocalHostRaster
                ? 'GET /api/v1/dtm/…/profile'
                : 'GET /api/v1/dtm/…/cog-profile'}
          </span>
        </div>
        <div className="target-selector-row" style={{ marginBottom: 10 }}>
          <div className="layer-switch" role="group" aria-label="Elevation profile coordinate mode">
            <button
              type="button"
              className={profileMode === 'pixel' ? 'selected' : ''}
              aria-pressed={profileMode === 'pixel'}
              onClick={() => setProfileMode('pixel')}
            >
              By pixel coordinates
            </button>
            <button
              type="button"
              className={profileMode === 'geo' ? 'selected' : ''}
              aria-pressed={profileMode === 'geo'}
              onClick={() => setProfileMode('geo')}
            >
              By Mars lat/lon
            </button>
          </div>
          {routeWaypoints && routeWaypoints.length >= 2 && (
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                setProfileMode('geo')
                setProfileGeo({
                  startLonDeg: routeWaypoints[0].lonDeg.toFixed(4),
                  startLatDeg: routeWaypoints[0].latDeg.toFixed(4),
                  endLonDeg: routeWaypoints[routeWaypoints.length - 1].lonDeg.toFixed(4),
                  endLatDeg: routeWaypoints[routeWaypoints.length - 1].latDeg.toFixed(4),
                })
              }}
            >
              Use route start→end waypoints
            </button>
          )}
        </div>
        <p>Sample real elevation values between two coordinates. NoData cells remain explicit gaps.</p>
        <form onSubmit={requestProfile} className="profile-form">
          {profileMode === 'geo' ? (
            <>
              {(
                [
                  ['startLonDeg', 'start lon (°E)'],
                  ['startLatDeg', 'start lat (°N)'],
                  ['endLonDeg', 'end lon (°E)'],
                  ['endLatDeg', 'end lat (°N)'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    step="any"
                    value={profileGeo[key]}
                    onChange={(event) => setProfileGeo((current) => ({ ...current, [key]: event.target.value }))}
                  />
                </label>
              ))}
            </>
          ) : (
            (['startCol', 'startRow', 'endCol', 'endRow'] as const).map((key) => (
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
            ))
          )}
          <button type="submit" disabled={profileLoading}>
            {profileLoading ? 'Sampling…' : 'Load live profile'}
          </button>
        </form>
        {profileError && (
          <p className="assistant-error" role="alert">
            {profileError}
          </p>
        )}
        {profile && (
          <>
            <ElevationProfileChart profile={profile} />
            <div className="provenance-strip" style={{ marginTop: 10 }}>
              <span>
                Status: <strong>{profile.processing_status ?? 'live_cog'}</strong>
              </span>
              <span>
                Valid / NoData:{' '}
                <strong>
                  {profile.valid_samples ?? profile.samples.filter((s) => s.elevation !== null).length} /{' '}
                  {profile.nodata_samples ?? profile.samples.filter((s) => s.elevation === null).length}
                </strong>
              </span>
              {profile.sample_spacing_m != null && (
                <span>
                  Sample spacing: <strong>~{profile.sample_spacing_m.toFixed(2)} m</strong>
                </span>
              )}
              <span>
                Sampling: <strong>{profile.interpolation_method ?? 'Nearest-pixel raster center'}</strong>
              </span>
              <span>
                Vertical ref: <strong>{profile.vertical_reference ?? 'Mars 2000 / MOLA convention'}</strong>
              </span>
            </div>
          </>
        )}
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
              ? `BACKEND ENABLED · ${connectivity.health?.ai?.model}`
              : 'DISABLED BY PROJECT CONFIGURATION'}
          </span>
        </div>
        {!aiConfigured ? (
          <div className="ai-disabled-notice" role="status">
            <strong>AI interpretation is disabled by current project configuration.</strong>
            <p>
              <code>MARSIGHT_CLAUDE_ENABLED</code> is <code>false</code> on the backend so no Anthropic API calls or
              charges occur. When explicitly enabled with an approved backend key and local raster, this assistant
              interprets server-measured terrain statistics, derivative windows, and profiles without fabricating values.
            </p>
          </div>
        ) : (
          <>
            <p className="assistant-intro">
              Submits only verified backend statistics, your selected analysis window (capped at 64×64 for summary
              context), and optional active profile to Claude on the server.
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
                className={liveStatistics ? 'assistant-button' : 'secondary-action'}
                onClick={explainTerrain}
                disabled={assistantLoading}
              >
                {assistantLoading ? 'Preparing scientific context…' : 'Explain measured terrain'}
              </button>
            </div>
          </>
        )}
        <p className="assistant-verification">
          AI-generated interpretations require independent scientific verification and never constitute a route-safety or
          landing-site certification.
        </p>
        {assistantError && (
          <p className="assistant-error" role="alert">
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
            <span className="eyebrow">STATIC FULL-RASTER BENCHMARK (LOCAL FILE REF) · SEPARATE FROM LIVE COG</span>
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
