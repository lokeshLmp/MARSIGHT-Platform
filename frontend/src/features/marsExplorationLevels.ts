import type { MarsCoordinate } from '../shared/planetaryMath'
import {
  GEOLOGY_OVERLAY_LAYER,
  MARS_BASEMAP_LAYERS,
  SITE_HIGHRES_MOSAICS,
  getMarsLayerById,
  type AnyMarsLayerId,
  type MarsBasemapLayerId,
  type MarsLayerDefinition,
  type MarsSiteMosaicId,
} from './marsBasemaps.ts'

export type ExplorationLevelId = 'L1' | 'L2' | 'L3' | 'L4'
export type ExplorationMode = 'auto' | 'manual'
export type RegionalStyleId = 'optical' | 'topography' | 'thermal'

export type ExplorationThresholdsKm = {
  l1ToL2: number
  l2ToL1: number
  l2ToL3: number
  l3ToL2: number
  l3ToL4: number
  l4ToL3: number
}

export const DEFAULT_EXPLORATION_THRESHOLDS: ExplorationThresholdsKm = {
  l1ToL2: 1350,
  l2ToL1: 1550,
  l2ToL3: 240,
  l3ToL2: 285,
  l3ToL4: 18,
  l4ToL3: 24,
}

export const EXPLORATION_LEVEL_META: Record<
  ExplorationLevelId,
  { id: ExplorationLevelId; label: string; shortLabel: string; summary: string }
> = {
  L1: {
    id: 'L1',
    label: 'L1 · Global Mars',
    shortLabel: 'L1 GLOBAL',
    summary: 'Planetary overview using global Viking optical or MOLA shaded relief.',
  },
  L2: {
    id: 'L2',
    label: 'L2 · Regional Exploration',
    shortLabel: 'L2 REGIONAL',
    summary: 'Regional MOLA+HRSC shaded relief (200 m/px) and THEMIS Day IR (100 m/px, ±65°).',
  },
  L3: {
    id: 'L3',
    label: 'L3 · High-Resolution Surface',
    shortLabel: 'L3 HIGH-RES',
    summary: 'Global ~5 m/px CTX orbital imagery plus bounded sub-metre site HiRISE mosaics.',
  },
  L4: {
    id: 'L4',
    label: 'L4 · Scientific Inspection',
    shortLabel: 'L4 SCIENTIFIC',
    summary: 'DTM discovery, COG hillshade overlays, coordinate sampling, and metric terrain profiles.',
  },
}

const LEVEL_RANK: Record<ExplorationLevelId, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
}

export function resolveExplorationLevel(
  altitudeKm: number,
  currentLevel: ExplorationLevelId,
  thresholds: ExplorationThresholdsKm = DEFAULT_EXPLORATION_THRESHOLDS,
): ExplorationLevelId {
  if (!Number.isFinite(altitudeKm) || altitudeKm < 0) return currentLevel
  const rank = LEVEL_RANK[currentLevel]

  if (altitudeKm <= thresholds.l3ToL4) return 'L4'
  if (rank >= 4 && altitudeKm <= thresholds.l4ToL3) return 'L4'

  if (altitudeKm <= thresholds.l2ToL3) return 'L3'
  if (rank >= 3 && altitudeKm <= thresholds.l3ToL2) return 'L3'

  if (altitudeKm <= thresholds.l1ToL2) return 'L2'
  if (rank >= 2 && altitudeKm <= thresholds.l2ToL1) return 'L2'

  return 'L1'
}

export function normalizeLongitudeDeg(lonDeg: number): number {
  if (!Number.isFinite(lonDeg)) return 0
  let wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180
  if (wrapped === -180 && lonDeg > 0) wrapped = 180
  return wrapped
}

export function boundsIntersect(
  a: [number, number, number, number],
  b: [number, number, number, number],
): boolean {
  const [aMinLon, aMinLat, aMaxLon, aMaxLat] = a
  const [bMinLon, bMinLat, bMaxLon, bMaxLat] = b
  if (aMaxLat < bMinLat || aMinLat > bMaxLat) return false
  if (aMaxLon < bMinLon || aMinLon > bMaxLon) return false
  return true
}

export function pointInBounds(coord: MarsCoordinate, bounds: [number, number, number, number]): boolean {
  const lon = normalizeLongitudeDeg(coord.lonDeg)
  const [minLon, minLat, maxLon, maxLat] = bounds
  return lon >= minLon && lon <= maxLon && coord.latDeg >= minLat && coord.latDeg <= maxLat
}

/**
 * Split a geographic bounding box across the ±180° antimeridian when west > east,
 * keeping each box strictly valid (`minLon < maxLon`).
 */
export function splitAntimeridianBbox(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
): [number, number, number, number][] {
  const w = normalizeLongitudeDeg(minLon)
  const e = normalizeLongitudeDeg(maxLon)
  const s = Math.max(-90, Math.min(90, minLat))
  const n = Math.max(-90, Math.min(90, maxLat))
  if (s >= n) return []
  if (w < e) {
    return [[Number(w.toFixed(5)), Number(s.toFixed(5)), Number(e.toFixed(5)), Number(n.toFixed(5))]]
  }
  const boxes: [number, number, number, number][] = []
  if (w < 180) {
    boxes.push([Number(w.toFixed(5)), Number(s.toFixed(5)), 180, Number(n.toFixed(5))])
  }
  if (e > -180) {
    boxes.push([-180, Number(s.toFixed(5)), Number(e.toFixed(5)), Number(n.toFixed(5))])
  }
  return boxes
}

export function findMatchingSiteMosaics(params: {
  viewportBounds?: [number, number, number, number] | null
  focusCoord?: MarsCoordinate | null
}): MarsLayerDefinition[] {
  const { viewportBounds, focusCoord } = params
  return SITE_HIGHRES_MOSAICS.filter((mosaic) => {
    if (!mosaic.bounds) return false
    if (viewportBounds && boundsIntersect(viewportBounds, mosaic.bounds)) return true
    if (focusCoord && pointInBounds(focusCoord, mosaic.bounds)) return true
    return false
  })
}

export type ProgressiveLayerStack = {
  orderedLayerIds: AnyMarsLayerId[]
  visibleSiteIds: MarsSiteMosaicId[]
  primaryLayer: MarsLayerDefinition
  activeBasemapId: MarsBasemapLayerId
  polarFallbackActive: boolean
  notice: string | null
}

export function resolveProgressiveLayerStack(params: {
  mode: 'overview' | 'map'
  explorationMode: ExplorationMode
  level: ExplorationLevelId
  manualBasemap: MarsBasemapLayerId
  regionalStyle: RegionalStyleId
  showGeologyOverlay: boolean
  geologyAvailable: boolean
  viewportBounds?: [number, number, number, number] | null
  focusCoord?: MarsCoordinate | null
}): ProgressiveLayerStack {
  const {
    mode,
    explorationMode,
    level,
    manualBasemap,
    regionalStyle,
    showGeologyOverlay,
    geologyAvailable,
    viewportBounds,
    focusCoord,
  } = params

  // Overview hero stays crisp and fast on Viking Optical or user-selected MOLA Relief
  if (mode === 'overview') {
    const id: MarsBasemapLayerId = manualBasemap === 'mola_shade' ? 'mola_shade' : 'viking_vis'
    const orderedLayerIds: AnyMarsLayerId[] = id === 'viking_vis' ? ['viking_vis'] : ['viking_vis', 'mola_shade']
    return {
      orderedLayerIds,
      visibleSiteIds: [],
      primaryLayer: MARS_BASEMAP_LAYERS[id],
      activeBasemapId: id,
      polarFallbackActive: false,
      notice: null,
    }
  }

  const orderedLayerIds: AnyMarsLayerId[] = ['viking_vis']
  let activeBasemapId: MarsBasemapLayerId = 'viking_vis'
  let primaryLayer: MarsLayerDefinition = MARS_BASEMAP_LAYERS.viking_vis
  let polarFallbackActive = false
  let notice: string | null = null

  if (explorationMode === 'manual') {
    if (manualBasemap !== 'viking_vis') {
      orderedLayerIds.push(manualBasemap)
    }
    activeBasemapId = manualBasemap
    primaryLayer = getMarsLayerById(manualBasemap)
  } else {
    if (level === 'L1') {
      if (manualBasemap === 'mola_shade') {
        orderedLayerIds.push('mola_shade')
        activeBasemapId = 'mola_shade'
        primaryLayer = MARS_BASEMAP_LAYERS.mola_shade
      } else {
        activeBasemapId = 'viking_vis'
        primaryLayer = MARS_BASEMAP_LAYERS.viking_vis
      }
    } else if (level === 'L2') {
      if (regionalStyle === 'topography') {
        orderedLayerIds.push('mola_hrsc_blend')
        activeBasemapId = 'mola_hrsc_blend'
        primaryLayer = MARS_BASEMAP_LAYERS.mola_hrsc_blend
      } else if (regionalStyle === 'thermal') {
        orderedLayerIds.push('mola_hrsc_blend', 'themis_day_ir')
        activeBasemapId = 'themis_day_ir'
        primaryLayer = MARS_BASEMAP_LAYERS.themis_day_ir
      } else {
        // Optical regional blend starts surfacing THEMIS within ±65° beneath L3 CTX
        orderedLayerIds.push('themis_day_ir')
        activeBasemapId = 'themis_day_ir'
        primaryLayer = MARS_BASEMAP_LAYERS.themis_day_ir
      }
    } else {
      // L3 & L4: maintain regional fallback underneath global CTX ~5 m/px
      if (regionalStyle === 'topography') {
        orderedLayerIds.push('mola_hrsc_blend', 'ctx_global_caltech')
        activeBasemapId = 'ctx_global_caltech'
        primaryLayer = MARS_BASEMAP_LAYERS.ctx_global_caltech
      } else {
        orderedLayerIds.push('themis_day_ir', 'ctx_global_caltech')
        activeBasemapId = 'ctx_global_caltech'
        primaryLayer = MARS_BASEMAP_LAYERS.ctx_global_caltech
      }
    }
  }

  // Check polar latitude fallback whenever THEMIS (±65°) is the top base layer
  const centerLat = focusCoord?.latDeg
  const latOutsideThemis =
    (typeof centerLat === 'number' && Math.abs(centerLat) > 65) ||
    (viewportBounds != null && (viewportBounds[1] > 65 || viewportBounds[3] < -65))
  if ((activeBasemapId === 'themis_day_ir' || activeBasemapId === 'themis_night_ir') && latOutsideThemis) {
    polarFallbackActive = true
    primaryLayer =
      orderedLayerIds.includes('mola_hrsc_blend')
        ? MARS_BASEMAP_LAYERS.mola_hrsc_blend
        : MARS_BASEMAP_LAYERS.viking_vis
    const themisLabel = activeBasemapId === 'themis_night_ir' ? 'THEMIS Night IR' : 'THEMIS Day IR'
    notice = `Polar latitude (>65°): outside ${themisLabel} coverage; displaying global MOLA/Viking underneath.`
  }

  // Attach bounded site mosaics ONLY when in L3/L4 (or manual CTX) and intersecting current region
  let visibleSiteIds: MarsSiteMosaicId[] = []
  const allowSiteMosaics =
    (explorationMode === 'auto' && (level === 'L3' || level === 'L4')) ||
    (explorationMode === 'manual' && manualBasemap === 'ctx_global_caltech')

  if (allowSiteMosaics) {
    const matchingSites = findMatchingSiteMosaics({ viewportBounds, focusCoord })
    // Order CTX site mosaics before HiRISE site mosaics so 25 cm HiRISE overlays 6 m CTX
    const sorted = [...matchingSites].sort((a, b) => b.nativeResolutionM - a.nativeResolutionM)
    visibleSiteIds = sorted.map((s) => s.id as MarsSiteMosaicId)
    for (const site of sorted) {
      orderedLayerIds.push(site.id)
    }
    if (sorted.length > 0) {
      primaryLayer = sorted[sorted.length - 1]
    }
  }

  // Optional USGS SIM 3292 Global Geology overlay (only when backend relay is available)
  if (showGeologyOverlay && geologyAvailable) {
    orderedLayerIds.push(GEOLOGY_OVERLAY_LAYER.id)
  }

  return {
    orderedLayerIds,
    visibleSiteIds,
    primaryLayer,
    activeBasemapId,
    polarFallbackActive,
    notice,
  }
}

export type ResolvedFootprintRing = {
  flatDegreesHeights: number[]
  centerLon: number
  centerLat: number
}

function parseOuterRing(outer: unknown, heightMeters = 2200): ResolvedFootprintRing | null {
  if (!Array.isArray(outer) || outer.length < 4) return null
  const pts: Array<[number, number]> = []
  let prevLon: number | null = null
  for (const rawPt of outer) {
    if (!Array.isArray(rawPt) || rawPt.length < 2) continue
    let lon = Number(rawPt[0])
    const lat = Number(rawPt[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lat < -90 || lat > 90) continue
    // Keep sequential ring vertices continuous across the ±180° antimeridian
    if (prevLon !== null) {
      while (lon - prevLon > 180) lon -= 360
      while (lon - prevLon < -180) lon += 360
    }
    prevLon = lon
    pts.push([lon, lat])
  }
  if (pts.length < 4) return null
  const flatDegreesHeights: number[] = []
  let sumLon = 0
  let sumLat = 0
  const count = pts.length - 1 // exclude repeated closing vertex from centroid mean
  for (let i = 0; i < pts.length; i += 1) {
    const [lon, lat] = pts[i]
    flatDegreesHeights.push(lon, lat, heightMeters)
    if (i < count) {
      sumLon += lon
      sumLat += lat
    }
  }
  return {
    flatDegreesHeights,
    centerLon: normalizeLongitudeDeg(sumLon / Math.max(1, count)),
    centerLat: sumLat / Math.max(1, count),
  }
}

/**
 * Resolve GeoJSON Polygon, MultiPolygon, or antimeridian-crossing bbox fallback into valid Cesium rings.
 */
export function extractFootprintRings(
  footprint: { type: string; coordinates: unknown } | null | undefined,
  bbox: [number, number, number, number] | null | undefined,
  heightMeters = 2200,
): ResolvedFootprintRing[] {
  if (footprint && Array.isArray(footprint.coordinates)) {
    if (footprint.type === 'Polygon') {
      const ring = parseOuterRing(footprint.coordinates[0], heightMeters)
      if (ring) return [ring]
    } else if (footprint.type === 'MultiPolygon') {
      const rings: ResolvedFootprintRing[] = []
      for (const polyCoords of footprint.coordinates) {
        if (Array.isArray(polyCoords)) {
          const ring = parseOuterRing(polyCoords[0], heightMeters)
          if (ring) rings.push(ring)
        }
      }
      if (rings.length > 0) return rings
    }
  }

  if (!bbox || bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) return []
  const [minLon, minLat, maxLon, maxLat] = bbox
  if (minLat >= maxLat || minLat < -90 || maxLat > 90 || minLon === maxLon) return []
  const boxes = splitAntimeridianBbox(minLon, minLat, maxLon, maxLat)
  return boxes.map(([w, s, e, n]) => ({
    flatDegreesHeights: [
      w, s, heightMeters,
      e, s, heightMeters,
      e, n, heightMeters,
      w, n, heightMeters,
      w, s, heightMeters,
    ],
    centerLon: normalizeLongitudeDeg((w + e) / 2),
    centerLat: (s + n) / 2,
  }))
}

export type LayerErrorTracker = {
  attach: (id: AnyMarsLayerId, unsub: () => void) => void
  recordError: (id: AnyMarsLayerId) => boolean
  isSuppressed: (id: AnyMarsLayerId) => boolean
  disposeLayer: (id: AnyMarsLayerId) => void
  resetAll: () => void
  size: () => number
}

/**
 * Maintains one error subscription per mounted Cesium provider across L1-L4 transitions
 * until that layer is explicitly disposed or reset.
 */
export function createLayerErrorTracker(threshold = 4): LayerErrorTracker {
  const unsubs = new Map<AnyMarsLayerId, () => void>()
  const counts = new Map<AnyMarsLayerId, number>()
  const suppressed = new Set<AnyMarsLayerId>()

  return {
    attach(id, unsub) {
      unsubs.get(id)?.()
      unsubs.set(id, unsub)
    },
    recordError(id) {
      const next = (counts.get(id) ?? 0) + 1
      counts.set(id, next)
      if (next >= threshold && !suppressed.has(id)) {
        suppressed.add(id)
        return true
      }
      return false
    },
    isSuppressed(id) {
      return suppressed.has(id)
    },
    disposeLayer(id) {
      unsubs.get(id)?.()
      unsubs.delete(id)
      counts.delete(id)
      suppressed.delete(id)
    },
    resetAll() {
      for (const fn of unsubs.values()) fn()
      unsubs.clear()
      counts.clear()
      suppressed.clear()
    },
    size() {
      return unsubs.size
    },
  }
}
