/**
 * Pure, deterministic helpers for Science Target Intelligence (P3-P0.3).
 *
 * Uses Mars 2000 Vincenty geodesy from planetaryMath.ts and canonical
 * ScientificEvidenceRecord types from scientificEvidence.ts.
 * Never fabricates verification dates, mineral detections, coverage, or scores.
 */

import type { ScienceTarget, TargetCategory, TargetProductRef } from '../shared/marsRegions.ts'
import {
  isVerifiedGeographicCoord,
  marsGeodesicDistance,
  marsGeodesicSolveVerified,
  normalizeLonDeg,
  planetodeticToPlanetocentric,
  type AnyTypedMarsCoord,
  type MarsCoordinate,
} from '../shared/planetaryMath.ts'
import type { EvidenceCategory, ScientificEvidenceRecord } from '../shared/scientificEvidence.ts'

export const TARGET_CATEGORY_LABELS: Record<TargetCategory, string> = {
  landing_reference: 'Landing reference',
  dtm_validation: 'DTM validation point',
  landform_margin: 'Landform / channel margin',
  stratigraphic_ridge: 'Stratigraphic ridge',
  candidate_mineralogy: 'Candidate mineralogy',
  coverage_boundary: 'Coverage boundary test',
}

export const TARGET_OBSERVATION_LABELS = {
  observed_in_dtm_or_mosaic: 'Observed in DTM/mosaic',
  candidate_target: 'Candidate target',
} as const

export type ObservationFilter = 'all' | 'observed' | 'candidate' | 'in_route'

export interface ScienceTargetFilterOptions {
  query?: string
  targetCategory?: TargetCategory | 'all'
  evidenceCategory?: EvidenceCategory | 'all'
  observationFilter?: ObservationFilter
}

export interface TargetWaypointLike extends MarsCoordinate {
  label: string
  targetId?: string
}

export interface NearestWaypointMatch {
  waypointIndex: number
  label: string
  distanceMeters: number
  isExactTargetLink: boolean
}

export interface RouteDistanceResult {
  nearestWaypoint: NearestWaypointMatch
  distanceToRouteMeters: number
  nearestLegIndex: number | null
  inActiveRoute: boolean
}

export interface StacItemLike {
  item_id: string
  collection: string
  product_kind?: string
  has_dtm_asset?: boolean
  resolution_m?: number | null
  footprint?: { type: string; coordinates: unknown } | null
  bbox?: number[] | null
  acquisition_date?: string | null
  acquisition_date_note?: string
  stac_item_url?: string
  limitations?: string[]
}

export const DEFAULT_TARGET_STAC_HALF_SPAN_DEG = 0.08

export const DEFAULT_TARGET_FILTERS: Required<ScienceTargetFilterOptions> = {
  query: '',
  targetCategory: 'all',
  evidenceCategory: 'all',
  observationFilter: 'all',
}

export type RefMatchState = 'matched' | 'unmatched' | 'partial' | 'unavailable'

export interface ProductRefMatchResult {
  ref: TargetProductRef
  state: RefMatchState
  containmentState: FootprintContainmentState | 'not_applicable'
  matchedItem: StacItemLike | null
  note: string
}

export interface TargetProductMatchSummary {
  overallState: RefMatchState
  results: ProductRefMatchResult[]
  matchedCount: number
  unmatchedCount: number
  unavailableCount: number
  caveat: string
}

export type FootprintContainmentState = 'inside' | 'outside' | 'unknown'
export type StacProductKind = 'dtm' | 'optical_observation' | 'thermal_mosaic' | 'unknown'

export interface FootprintRelationResult {
  itemId: string
  collection: string
  productKind: StacProductKind
  state: FootprintContainmentState
  resolutionM: number | null
  note: string
}

export interface FootprintRelationCounts {
  inside: number
  outside: number
  unknown: number
  total: number
}

export interface FootprintRelationSummary {
  dtm: FootprintRelationCounts
  optical: FootprintRelationCounts
  thermal: FootprintRelationCounts
  unknown: FootprintRelationCounts
}

/**
 * Fail-closed STAC product classifier.
 * - Returns 'dtm' ONLY when both has_dtm_asset === true AND product_kind === 'dtm'.
 * - Returns 'optical_observation' ONLY when product_kind === 'optical_observation' AND has_dtm_asset !== true.
 * - Returns 'thermal_mosaic' ONLY when product_kind === 'thermal_mosaic' AND has_dtm_asset !== true.
 * - Returns 'unknown' for missing, unsupported, or conflicting product metadata.
 */
export function classifyStacProductKind(item: Pick<StacItemLike, 'product_kind' | 'has_dtm_asset'>): StacProductKind {
  if (item.has_dtm_asset === true && item.product_kind === 'dtm') return 'dtm'
  if (item.product_kind === 'optical_observation' && item.has_dtm_asset !== true) return 'optical_observation'
  if (item.product_kind === 'thermal_mosaic' && item.has_dtm_asset !== true) return 'thermal_mosaic'
  return 'unknown'
}

/**
 * Fail-closed mapping for GlobeFootprint: sets isDtm = true ONLY when the
 * canonical classifier confirms 'dtm', while preserving productKind so
 * 'unknown' metadata is neither styled as DTM nor mislabeled as optical.
 */
export function toGlobeFootprintClassification(
  item: Pick<StacItemLike, 'product_kind' | 'has_dtm_asset'>,
): { productKind: StacProductKind; isDtm: boolean } {
  const productKind = classifyStacProductKind(item)
  return { productKind, isDtm: productKind === 'dtm' }
}

export type AsyncSlotStatus = 'idle' | 'loading' | 'success' | 'partial' | 'unavailable' | 'error' | 'stale'

export interface CorrelatedSlot<T> {
  status: AsyncSlotStatus
  data: T | null
  error: string | null
  targetId: string | null
  regionId: string | null
  requestSeq: number
  fetchedAt: string | null
}

export function createEmptySlot<T>(): CorrelatedSlot<T> {
  return {
    status: 'idle',
    data: null,
    error: null,
    targetId: null,
    regionId: null,
    requestSeq: 0,
    fetchedAt: null,
  }
}

export function isSlotFreshFor<T>(
  slot: CorrelatedSlot<T>,
  targetId: string | null,
  regionId: string | null,
): boolean {
  if (!targetId || !regionId) return false
  return slot.targetId === targetId && slot.regionId === regionId && slot.status !== 'stale'
}

export function isValidMarsCoord(coord: Partial<MarsCoordinate> | null | undefined): coord is MarsCoordinate {
  if (!coord) return false
  return (
    typeof coord.latDeg === 'number' &&
    typeof coord.lonDeg === 'number' &&
    Number.isFinite(coord.latDeg) &&
    Number.isFinite(coord.lonDeg) &&
    Math.abs(coord.latDeg) <= 90
  )
}

export function formatTargetDistance(meters: number | null | undefined): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return 'Unavailable'
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`
  return `${meters.toFixed(0)} m`
}

/**
 * Derive a canonical ScientificEvidenceRecord from a ScienceTarget without
 * duplicating provenance fields or inventing verification dates.
 */
export function buildTargetEvidenceRecord(
  target: ScienceTarget,
  regionName: string,
): ScientificEvidenceRecord {
  const ev = target.evidence
  const primaryRef = ev.supportingProductRefs.find((r) => r.itemId)
  const resolutionLabel =
    ev.supportingProductRefs
      .map((r) => r.resolutionLabel)
      .filter((v): v is string => Boolean(v))
      .join('; ') || null

  return {
    category: ev.evidenceCategory,
    source: target.sourceUrl,
    product_or_collection_id: primaryRef?.itemId ?? primaryRef?.collection ?? target.id,
    spatial_coverage: `${regionName} (${target.latDeg.toFixed(4)}°, ${normalizeLonDeg(target.lonDeg).toFixed(4)}°)`,
    resolution: resolutionLabel,
    date_value: ev.verificationDate,
    date_verified: ev.dateVerified,
    crs: ev.crsNote,
    vertical_reference: ev.verticalReference,
    processing_method:
      target.observationStatus === 'observed_in_dtm_or_mosaic'
        ? 'Curated regional destination cross-referenced against MARSIGHT ingested mosaics and USGS STAC products.'
        : 'Curated candidate destination; live verification requires STAC/COG sampling.',
    limitations: [...ev.limitations],
    missing_data_state: ev.missingDataState,
  }
}

export function isTargetInActiveRoute(
  target: ScienceTarget,
  waypoints: ReadonlyArray<TargetWaypointLike>,
): boolean {
  return waypoints.some((w) => w.targetId === target.id)
}

export function filterScienceTargets(
  targets: ReadonlyArray<ScienceTarget>,
  filters: ScienceTargetFilterOptions,
  waypoints: ReadonlyArray<TargetWaypointLike> = [],
): ScienceTarget[] {
  const q = (filters.query ?? '').trim().toLowerCase()
  const cat = filters.targetCategory ?? 'all'
  const evCat = filters.evidenceCategory ?? 'all'
  const obs = filters.observationFilter ?? 'all'

  return targets.filter((target) => {
    if (cat !== 'all' && target.evidence.targetCategory !== cat) return false
    if (evCat !== 'all' && target.evidence.evidenceCategory !== evCat) return false
    if (obs === 'observed' && target.observationStatus !== 'observed_in_dtm_or_mosaic') return false
    if (obs === 'candidate' && target.observationStatus !== 'candidate_target') return false
    if (obs === 'in_route' && !isTargetInActiveRoute(target, waypoints)) return false

    if (q) {
      const haystack = [
        target.name,
        target.featureType,
        target.scientificObjective,
        target.provenanceNote,
        TARGET_CATEGORY_LABELS[target.evidence.targetCategory],
        ...target.supportingProducts,
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(q)) return false
    }
    return true
  })
}

export const DISTANCE_UNAVAILABLE_UNVERIFIED_MSG = 'Distance unavailable — coordinate convention unverified'

export type RouteRelationshipHeaderLabel =
  | 'Linked waypoint'
  | 'Reference target'
  | 'No active route'
  | 'Route link unverified'

/**
 * Tri-state route-relationship header derived solely from a strict
 * `TargetDistanceOutcome`. Never converts unavailable/unverified outcomes
 * into a verified negative ("Reference target") claim.
 */
export function formatRouteRelationshipHeader(
  outcome: TargetDistanceOutcome | null | undefined,
): RouteRelationshipHeaderLabel {
  if (!outcome || typeof outcome !== 'object') {
    return 'Route link unverified'
  }
  if (outcome.status === 'ok') {
    const inActive = outcome.result?.inActiveRoute
    if (inActive === true) return 'Linked waypoint'
    if (inActive === false) return 'Reference target'
    return 'Route link unverified'
  }
  if (outcome.status === 'unavailable_no_waypoints') {
    return 'No active route'
  }
  return 'Route link unverified'
}

export type TargetDistanceOutcome =
  | {
      status: 'ok'
      result: RouteDistanceResult
      distanceVerifiedConvention: true
    }
  | {
      status: 'unavailable_unverified_convention'
      reason: string
      result: null
      distanceVerifiedConvention: false
    }
  | {
      status: 'unavailable_no_waypoints'
      reason: string
      result: null
      distanceVerifiedConvention: false
    }

export type CoordinateDistanceOutcome =
  | {
      status: 'ok'
      distanceMeters: number
      distanceVerifiedConvention: true
    }
  | {
      status: 'unavailable_unverified_convention'
      reason: string
      distanceMeters: null
      distanceVerifiedConvention: false
    }
  | {
      status: 'unavailable_missing_coord'
      reason: string
      distanceMeters: null
      distanceVerifiedConvention: false
    }

export interface TypedTargetLike {
  id: string
  coordinate?: AnyTypedMarsCoord | null
  latDeg: number
  lonDeg: number
}

export interface TypedWaypointLike extends TargetWaypointLike {
  coordinate?: AnyTypedMarsCoord | null
}

/**
 * Discriminated verified distance calculation between a target and another coordinate.
 * Blocks any unknown, Cesium, projected, or untagged coordinate without silently
 * treating it as planetocentric or planetodetic.
 */
export function computeCoordinateDistanceOutcome(
  target: Pick<TypedTargetLike, 'coordinate'>,
  other: Pick<TypedTargetLike, 'coordinate'> | null | undefined,
): CoordinateDistanceOutcome {
  if (!other) {
    return {
      status: 'unavailable_missing_coord',
      reason: 'No comparison coordinate selected',
      distanceMeters: null,
      distanceVerifiedConvention: false,
    }
  }
  if (!isVerifiedGeographicCoord(target.coordinate) || !isVerifiedGeographicCoord(other.coordinate)) {
    return {
      status: 'unavailable_unverified_convention',
      reason: DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
      distanceMeters: null,
      distanceVerifiedConvention: false,
    }
  }
  return {
    status: 'ok',
    distanceMeters: marsGeodesicSolveVerified(target.coordinate, other.coordinate).distanceMeters,
    distanceVerifiedConvention: true,
  }
}

/**
 * Discriminated verified distance outcome from target to active route.
 * Never computes nearest waypoint across a mixture of verified and unknown conventions.
 */
export function computeTargetDistanceOutcome(
  target: TypedTargetLike,
  waypoints: ReadonlyArray<TypedWaypointLike>,
): TargetDistanceOutcome {
  if (!isVerifiedGeographicCoord(target.coordinate)) {
    return {
      status: 'unavailable_unverified_convention',
      reason: DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
      result: null,
      distanceVerifiedConvention: false,
    }
  }
  if (waypoints.length === 0) {
    return {
      status: 'unavailable_no_waypoints',
      reason: 'No active route waypoints',
      result: null,
      distanceVerifiedConvention: false,
    }
  }
  for (const wp of waypoints) {
    if (!isVerifiedGeographicCoord(wp.coordinate)) {
      return {
        status: 'unavailable_unverified_convention',
        reason: DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
        result: null,
        distanceVerifiedConvention: false,
      }
    }
  }

  const targetCentric =
    target.coordinate.frame === 'planetocentric_mars2000'
      ? target.coordinate
      : planetodeticToPlanetocentric(target.coordinate)
  const wpCentrics = waypoints.map((wp) => {
    const vc = wp.coordinate!
    return vc.frame === 'planetocentric_mars2000' ? vc : planetodeticToPlanetocentric(vc)
  })

  let nearestWaypoint: NearestWaypointMatch | null = null
  for (let i = 0; i < waypoints.length; i += 1) {
    const d = marsGeodesicSolveVerified(targetCentric, wpCentrics[i]).distanceMeters
    const isExactTargetLink = waypoints[i].targetId === target.id
    if (
      !nearestWaypoint ||
      d < nearestWaypoint.distanceMeters ||
      (d === nearestWaypoint.distanceMeters && isExactTargetLink && !nearestWaypoint.isExactTargetLink)
    ) {
      nearestWaypoint = {
        waypointIndex: i,
        label: waypoints[i].label,
        distanceMeters: d,
        isExactTargetLink,
      }
    }
  }
  if (!nearestWaypoint) {
    return {
      status: 'unavailable_no_waypoints',
      reason: 'No active route waypoints',
      result: null,
      distanceVerifiedConvention: false,
    }
  }
  const inActiveRoute = waypoints.some((w) => w.targetId === target.id)
  let distanceToRouteMeters = nearestWaypoint.distanceMeters
  let nearestLegIndex: number | null = null
  if (waypoints.length >= 2) {
    for (let i = 0; i < waypoints.length - 1; i += 1) {
      const a = wpCentrics[i]
      const b = wpCentrics[i + 1]
      const closest = closestPointOnGreatCircleArc(
        { latDeg: targetCentric.latDeg, lonDeg: targetCentric.lonDeg },
        { latDeg: a.latDeg, lonDeg: a.lonDeg },
        { latDeg: b.latDeg, lonDeg: b.lonDeg },
      )
      const d = marsGeodesicSolveVerified(targetCentric, {
        ...targetCentric,
        latDeg: closest.latDeg,
        lonDeg: closest.lonDeg,
      }).distanceMeters
      if (d < distanceToRouteMeters) {
        distanceToRouteMeters = d
        nearestLegIndex = i + 1
      }
    }
  }
  return {
    status: 'ok',
    result: {
      nearestWaypoint,
      distanceToRouteMeters,
      nearestLegIndex,
      inActiveRoute,
    },
    distanceVerifiedConvention: true,
  }
}

export function computeDistanceToCoordinate(
  target: MarsCoordinate,
  coord: MarsCoordinate | null | undefined,
): number | null {
  if (!isValidMarsCoord(target) || !isValidMarsCoord(coord)) return null
  return marsGeodesicDistance(target, coord).distanceMeters
}

export function computeNearestWaypointDistance(
  target: Pick<ScienceTarget, 'id' | 'latDeg' | 'lonDeg'>,
  waypoints: ReadonlyArray<TargetWaypointLike>,
): NearestWaypointMatch | null {
  if (!isValidMarsCoord(target) || waypoints.length === 0) return null
  let best: NearestWaypointMatch | null = null
  for (let i = 0; i < waypoints.length; i += 1) {
    const wp = waypoints[i]
    if (!isValidMarsCoord(wp)) continue
    const distanceMeters = marsGeodesicDistance(target, wp).distanceMeters
    const isExactTargetLink = wp.targetId === target.id
    if (
      !best ||
      distanceMeters < best.distanceMeters ||
      (distanceMeters === best.distanceMeters && isExactTargetLink && !best.isExactTargetLink)
    ) {
      best = { waypointIndex: i, label: wp.label, distanceMeters, isExactTargetLink }
    }
  }
  return best
}

function toUnitVec(c: MarsCoordinate): [number, number, number] {
  const lat = (c.latDeg * Math.PI) / 180
  const lon = (normalizeLonDeg(c.lonDeg) * Math.PI) / 180
  const cosLat = Math.cos(lat)
  return [cosLat * Math.cos(lon), cosLat * Math.sin(lon), Math.sin(lat)]
}

function fromUnitVec(v: [number, number, number]): MarsCoordinate {
  const mag = Math.hypot(v[0], v[1], v[2])
  if (mag === 0) return { latDeg: 0, lonDeg: 0 }
  const x = v[0] / mag
  const y = v[1] / mag
  const z = Math.max(-1, Math.min(1, v[2] / mag))
  return {
    latDeg: (Math.asin(z) * 180) / Math.PI,
    lonDeg: normalizeLonDeg((Math.atan2(y, x) * 180) / Math.PI),
  }
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function closestPointOnGreatCircleArc(p: MarsCoordinate, a: MarsCoordinate, b: MarsCoordinate): MarsCoordinate {
  const pv = toUnitVec(p)
  const av = toUnitVec(a)
  const bv = toUnitVec(b)
  const n = cross(av, bv)
  const nMag = Math.hypot(n[0], n[1], n[2])
  if (nMag < 1e-12) return a
  const nu: [number, number, number] = [n[0] / nMag, n[1] / nMag, n[2] / nMag]
  const d = dot(pv, nu)
  const proj: [number, number, number] = [pv[0] - d * nu[0], pv[1] - d * nu[1], pv[2] - d * nu[2]]
  const projMag = Math.hypot(proj[0], proj[1], proj[2])
  if (projMag < 1e-12) return a
  const pu: [number, number, number] = [proj[0] / projMag, proj[1] / projMag, proj[2] / projMag]

  const abAngle = Math.acos(Math.max(-1, Math.min(1, dot(av, bv))))
  const apAngle = Math.acos(Math.max(-1, Math.min(1, dot(av, pu))))
  const pbAngle = Math.acos(Math.max(-1, Math.min(1, dot(pu, bv))))
  if (apAngle + pbAngle <= abAngle + 1e-7) {
    return fromUnitVec(pu)
  }
  const distA = marsGeodesicDistance(p, a).distanceMeters
  const distB = marsGeodesicDistance(p, b).distanceMeters
  return distA <= distB ? a : b
}

/**
 * Compute geodesic distance from target to the active route (minimum across
 * waypoints and great-circle leg projections, evaluated on the Mars 2000 ellipsoid).
 *
 * Invariant: `distanceToRouteMeters <= nearestWaypoint.distanceMeters` always holds.
 * Candidate interior footpoints are projected on the unit sphere and then measured
 * with Mars 2000 Vincenty geodesy; a leg projection only replaces the vertex bound
 * when its ellipsoidal distance is strictly smaller than `nearestWaypoint.distanceMeters`.
 * When `target` is closest to a waypoint vertex itself, `nearestLegIndex` remains `null`.
 */
export function computeDistanceToActiveRoute(
  target: Pick<ScienceTarget, 'id' | 'latDeg' | 'lonDeg'>,
  waypoints: ReadonlyArray<TargetWaypointLike>,
): RouteDistanceResult | null {
  const nearestWaypoint = computeNearestWaypointDistance(target, waypoints)
  if (!nearestWaypoint) return null
  const inActiveRoute = waypoints.some((w) => w.targetId === target.id)

  let distanceToRouteMeters = nearestWaypoint.distanceMeters
  let nearestLegIndex: number | null = null

  if (waypoints.length >= 2) {
    for (let i = 0; i < waypoints.length - 1; i += 1) {
      const a = waypoints[i]
      const b = waypoints[i + 1]
      if (!isValidMarsCoord(a) || !isValidMarsCoord(b)) continue
      const closest = closestPointOnGreatCircleArc(target, a, b)
      const dist = marsGeodesicDistance(target, closest).distanceMeters
      if (dist < distanceToRouteMeters) {
        distanceToRouteMeters = dist
        nearestLegIndex = i + 1
      }
    }
  }

  return {
    nearestWaypoint,
    distanceToRouteMeters,
    nearestLegIndex,
    inActiveRoute,
  }
}

/**
 * Build a bounded USGS STAC discovery bbox centered on a target coordinate.
 * Widens longitude near poles and wraps cleanly across +-180°.
 * Non-finite or non-positive `halfSpanLatDeg` safely falls back to `DEFAULT_TARGET_STAC_HALF_SPAN_DEG` (0.08°).
 */
export function buildTargetStacBbox(
  target: MarsCoordinate,
  halfSpanLatDeg = DEFAULT_TARGET_STAC_HALF_SPAN_DEG,
): { bbox: string; wrapAntimeridian: boolean; bounds: [number, number, number, number] } {
  if (!isValidMarsCoord(target)) {
    throw new RangeError('Target coordinate must be a valid finite Mars lat/lon.')
  }
  const safeHalfSpan =
    typeof halfSpanLatDeg === 'number' && Number.isFinite(halfSpanLatDeg) && halfSpanLatDeg > 0
      ? halfSpanLatDeg
      : DEFAULT_TARGET_STAC_HALF_SPAN_DEG
  const latSpan = Math.max(0.01, Math.min(5, safeHalfSpan))
  const cosLat = Math.max(0.05, Math.cos((target.latDeg * Math.PI) / 180))
  const lonSpan = Math.min(45, latSpan / cosLat)

  const minLat = Math.max(-90, target.latDeg - latSpan)
  const maxLat = Math.min(90, target.latDeg + latSpan)
  const rawMinLon = target.lonDeg - lonSpan
  const rawMaxLon = target.lonDeg + lonSpan

  const minLon = normalizeLonDeg(rawMinLon)
  const maxLon = normalizeLonDeg(rawMaxLon)
  const wrapAntimeridian = minLon > maxLon

  return {
    bbox: [minLon.toFixed(4), minLat.toFixed(4), maxLon.toFixed(4), maxLat.toFixed(4)].join(','),
    wrapAntimeridian,
    bounds: [minLon, minLat, maxLon, maxLat],
  }
}

function unwrapRingAroundLon(ring: Array<[number, number]>, refLon: number): Array<[number, number]> {
  return ring.map(([lon, lat]) => {
    let adjusted = lon
    while (adjusted - refLon > 180) adjusted -= 360
    while (adjusted - refLon < -180) adjusted += 360
    return [adjusted, lat]
  })
}

function pointInLinearRing(lon: number, lat: number, rawRing: unknown): boolean {
  if (!Array.isArray(rawRing) || rawRing.length < 3) return false
  const validPts: Array<[number, number]> = []
  for (const pt of rawRing) {
    if (
      Array.isArray(pt) &&
      pt.length >= 2 &&
      typeof pt[0] === 'number' &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1])
    ) {
      validPts.push([pt[0], pt[1]])
    }
  }
  if (validPts.length < 3) return false

  const refLon = normalizeLonDeg(lon)
  const ring = unwrapRingAroundLon(validPts, refLon)
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const crossesLat = yi > lat !== yj > lat
    if (!crossesLat) continue
    const xIntersect = ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (refLon < xIntersect) inside = !inside
  }
  return inside
}

function pointInPolygonRings(lon: number, lat: number, rings: unknown): boolean {
  if (!Array.isArray(rings) || rings.length === 0) return false
  if (!pointInLinearRing(lon, lat, rings[0])) return false
  for (let h = 1; h < rings.length; h += 1) {
    if (pointInLinearRing(lon, lat, rings[h])) return false
  }
  return true
}

/**
 * Check whether a target point falls inside a reliable GeoJSON Polygon or MultiPolygon footprint.
 * Returns 'unknown' when footprint geometry is missing or malformed — NEVER guesses from bboxes or names.
 */
export function pointInGeoJsonFootprint(
  latDeg: number,
  lonDeg: number,
  footprint: { type: string; coordinates: unknown } | null | undefined,
): FootprintContainmentState {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg) || Math.abs(latDeg) > 90) return 'unknown'
  if (!footprint || typeof footprint.type !== 'string' || !Array.isArray(footprint.coordinates)) {
    return 'unknown'
  }
  if (footprint.type === 'Polygon') {
    return pointInPolygonRings(lonDeg, latDeg, footprint.coordinates) ? 'inside' : 'outside'
  }
  if (footprint.type === 'MultiPolygon') {
    if (footprint.coordinates.length === 0) return 'unknown'
    for (const poly of footprint.coordinates) {
      if (pointInPolygonRings(lonDeg, latDeg, poly)) return 'inside'
    }
    return 'outside'
  }
  return 'unknown'
}

export function evaluateTargetFootprintRelations(
  target: MarsCoordinate,
  items: ReadonlyArray<StacItemLike>,
): FootprintRelationResult[] {
  const out: FootprintRelationResult[] = []
  for (const item of items) {
    const productKind = classifyStacProductKind(item)
    const state = pointInGeoJsonFootprint(target.latDeg, target.lonDeg, item.footprint)
    const kindNote =
      productKind === 'dtm'
        ? 'DTM polygon overlap does not guarantee non-NoData elevation pixels.'
        : productKind === 'optical_observation'
          ? 'Optical observation only — does not contain elevation data.'
          : productKind === 'thermal_mosaic'
            ? 'Thermal mosaic (Mars Odyssey THEMIS, qualitative thermal IR only) — does not contain elevation data and is not quantitative surface temperature.'
            : 'Unverified/conflicting product metadata — elevation capability is unknown (neither confirmed DTM nor confirmed absence of elevation).'
    const note =
      state === 'inside'
        ? `Target coordinate lies inside STAC GeoJSON polygon footprint. ${kindNote}`
        : state === 'outside'
          ? `Target coordinate lies outside STAC GeoJSON polygon footprint. ${kindNote}`
          : `No reliable GeoJSON Polygon/MultiPolygon footprint available to verify containment. ${kindNote}`
    out.push({
      itemId: item.item_id,
      collection: item.collection,
      productKind,
      state,
      resolutionM: typeof item.resolution_m === 'number' && Number.isFinite(item.resolution_m) ? item.resolution_m : null,
      note,
    })
  }
  return out
}

export function summarizeFootprintRelations(
  relations: ReadonlyArray<FootprintRelationResult>,
): FootprintRelationSummary {
  const dtm: FootprintRelationCounts = { inside: 0, outside: 0, unknown: 0, total: 0 }
  const optical: FootprintRelationCounts = { inside: 0, outside: 0, unknown: 0, total: 0 }
  const thermal: FootprintRelationCounts = { inside: 0, outside: 0, unknown: 0, total: 0 }
  const unknown: FootprintRelationCounts = { inside: 0, outside: 0, unknown: 0, total: 0 }
  for (const rel of relations) {
    const bucket =
      rel.productKind === 'dtm'
        ? dtm
        : rel.productKind === 'optical_observation'
          ? optical
          : rel.productKind === 'thermal_mosaic'
            ? thermal
            : unknown
    bucket.total += 1
    bucket[rel.state] += 1
  }
  return { dtm, optical, thermal, unknown }
}

/**
 * Match a target's structured supporting product references against live STAC discovery results.
 * Never interprets an unavailable/failed/idle STAC query as zero observations, and never marks
 * a collection-only bbox hit as a confirmed target-point match without GeoJSON containment.
 */
export function matchTargetProductRefs(
  target: ScienceTarget,
  stacItems: ReadonlyArray<StacItemLike> | null,
  stacStatus: AsyncSlotStatus,
): TargetProductMatchSummary {
  const refs = target.evidence.supportingProductRefs
  const queryActive = stacStatus === 'success' || stacStatus === 'partial'

  if (!queryActive || stacItems === null) {
    return {
      overallState: 'unavailable',
      results: refs.map((ref) => ({
        ref,
        state: 'unavailable',
        containmentState: 'not_applicable',
        matchedItem: null,
        note:
          stacStatus === 'error'
            ? 'Live STAC discovery failed; cannot verify product match (service error ≠ absent data).'
            : stacStatus === 'loading'
              ? 'Live STAC discovery in progress.'
              : 'Live STAC discovery has not been queried for this target yet.',
      })),
      matchedCount: 0,
      unmatchedCount: 0,
      unavailableCount: refs.length,
      caveat:
        stacStatus === 'error'
          ? 'STAC query error must NOT be treated as absence of orbital coverage.'
          : 'Query live STAC to verify current item matches around this coordinate.',
    }
  }

  const results: ProductRefMatchResult[] = refs.map((ref) => {
    if (ref.kind === 'site_mosaic') {
      return {
        ref,
        state: 'unavailable',
        containmentState: 'not_applicable',
        matchedItem: null,
        note: 'Mars Trek WMTS mosaic layer — not indexed in USGS STAC discovery.',
      }
    }
    if (ref.kind === 'boundary_check') {
      return {
        ref,
        state: 'unavailable',
        containmentState: 'not_applicable',
        matchedItem: null,
        note: 'Boundary-verification reference; inspect returned STAC polygons directly.',
      }
    }
    if (ref.itemId) {
      const exact =
        stacItems.find(
          (item) => item.item_id === ref.itemId && (!ref.collection || item.collection === ref.collection),
        ) ?? null
      if (exact) {
        const containment = pointInGeoJsonFootprint(target.latDeg, target.lonDeg, exact.footprint)
        const containmentNote =
          containment === 'inside'
            ? 'target point inside GeoJSON footprint (does not guarantee valid/non-NoData pixels).'
            : containment === 'outside'
              ? 'returned in search window, but GeoJSON footprint lies outside target point.'
              : 'footprint geometry missing/unreliable; target-point containment unconfirmed.'
        return {
          ref,
          state: containment === 'outside' ? (stacStatus === 'partial' ? 'partial' : 'unmatched') : containment === 'unknown' ? 'partial' : 'matched',
          containmentState: containment,
          matchedItem: exact,
          note: `STAC item ${exact.item_id} (${exact.collection}): ${containmentNote}`,
        }
      }
      return {
        ref,
        state: stacStatus === 'partial' ? 'partial' : 'unmatched',
        containmentState: 'not_applicable',
        matchedItem: null,
        note:
          stacStatus === 'partial'
            ? `Not found in partial/truncated STAC results (${ref.itemId}); may still exist on Mars.`
            : `Not returned in current STAC search window (${ref.itemId}).`,
      }
    }
    if (ref.collection) {
      const colItems = stacItems.filter((item) => item.collection === ref.collection)
      if (colItems.length > 0) {
        const evaluated = colItems.map((item) => ({
          item,
          containment: pointInGeoJsonFootprint(target.latDeg, target.lonDeg, item.footprint),
        }))
        const insideItems = evaluated.filter((e) => e.containment === 'inside')
        const unknownItems = evaluated.filter((e) => e.containment === 'unknown')
        if (insideItems.length > 0) {
          return {
            ref,
            state: 'matched',
            containmentState: 'inside',
            matchedItem: insideItems[0].item,
            note: `${insideItems.length}/${colItems.length} returned ${ref.collection} item(s) contain the target point (polygon overlap only — not valid-pixel guarantee).`,
          }
        }
        if (unknownItems.length > 0) {
          return {
            ref,
            state: 'partial',
            containmentState: 'unknown',
            matchedItem: unknownItems[0].item,
            note: `${colItems.length} ${ref.collection} item(s) returned in nearby search window, but geometry is missing/unreliable — target coverage unconfirmed.`,
          }
        }
        return {
          ref,
          state: stacStatus === 'partial' ? 'partial' : 'unmatched',
          containmentState: 'outside',
          matchedItem: null,
          note:
            stacStatus === 'partial'
              ? `${colItems.length} ${ref.collection} item(s) intersected nearby search window and lay outside target point; STAC response was partial/truncated.`
              : `${colItems.length} ${ref.collection} item(s) intersected the nearby search window, but all returned polygons lie outside target point.`,
        }
      }
      return {
        ref,
        state: stacStatus === 'partial' ? 'partial' : 'unmatched',
        containmentState: 'not_applicable',
        matchedItem: null,
        note:
          stacStatus === 'partial'
            ? `No items returned from ${ref.collection} in partial/truncated STAC response.`
            : `No items returned from ${ref.collection} in this search window.`,
      }
    }
    return {
      ref,
      state: 'unavailable',
      containmentState: 'not_applicable',
      matchedItem: null,
      note: 'No STAC collection or item ID attached to this reference.',
    }
  })

  const matchedCount = results.filter((r) => r.state === 'matched').length
  const unmatchedCount = results.filter((r) => r.state === 'unmatched').length
  const partialCount = results.filter((r) => r.state === 'partial').length
  const unavailableCount = results.filter((r) => r.state === 'unavailable').length
  const stacBackedCount = results.filter((r) => r.ref.kind !== 'site_mosaic' && r.ref.kind !== 'boundary_check').length

  let overallState: RefMatchState = 'unavailable'
  if (stacBackedCount === 0) {
    overallState = 'unavailable'
  } else if (stacStatus === 'partial' || partialCount > 0 || (matchedCount > 0 && unmatchedCount > 0)) {
    overallState = 'partial'
  } else if (matchedCount > 0) {
    overallState = 'matched'
  } else if (unmatchedCount > 0) {
    overallState = 'unmatched'
  }

  return {
    overallState,
    results,
    matchedCount,
    unmatchedCount,
    unavailableCount,
    caveat:
      stacStatus === 'partial'
        ? 'STAC response was partial or truncated; missing references do not confirm absence of coverage.'
        : 'STAC item match confirms metadata discovery only — not gap-free or NoData-free elevation coverage.',
  }
}
