/**
 * Mars 2000 ellipsoid constants, Option C coordinate frames, deep runtime
 * provenance validation, and geodesic route geometry.
 *
 * Scientific & epistemic disclosures:
 *  1. Explicit convention declaration is NOT independent source authentication.
 *     `source_convention_independently_verified` remains false until a trusted
 *     server-side coordinate-convention registry resolves an authoritative record.
 *  2. Structural validation guarantees internal consistency and immutability only;
 *     it does NOT independently verify external source metadata truthfulness.
 *  3. Surface-only latitude conversions assume h = 0 on the Mars 2000 ellipsoid
 *     (not valid for arbitrary elevations or orbital positions).
 *  4. Cesium linear-angle rendering coordinates are visual approximations only
 *     (~1.5-20 km chord displacement vs. physical ellipsoidal ECEF).
 *  5. Exact-pole meridional arcs use fixed composite Simpson quadrature (n = 4000).
 *     `converged=true` means quadrature met its numerical contract, NOT Vincenty iteration.
 *  6. Runtime float64 residuals are empirical unless separately certified.
 *  7. Legacy raw-as-planetodetic behavior is unverified.
 *  8. Unknown convention means unavailable — never safe, absent, or implicitly interpreted.
 */

export const MARS_EQUATORIAL_RADIUS_M = 3_396_190
export const MARS_POLAR_RADIUS_M = 3_376_200
export const MARS_FLATTENING = (MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M) / MARS_EQUATORIAL_RADIUS_M
export const MARS_ECCENTRICITY_SQ =
  (MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M) /
  (MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M)
export const MARS_MEAN_RADIUS_M = (2 * MARS_EQUATORIAL_RADIUS_M + MARS_POLAR_RADIUS_M) / 3

const A_SQ = MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M
const B_SQ = MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M

export const VINCENTY_TOL = 1e-12
export const VINCENTY_MAX_ITERATIONS = 100
export const MERIDIONAL_SIMPSON_SUBINTERVALS = 4000

/** Legacy untyped Mars coordinate (retained for backward compatibility only). */
export type MarsCoordinate = {
  latDeg: number
  lonDeg: number
}

export type CoordinateFrame =
  | 'planetocentric_mars2000'
  | 'planetodetic_mars2000'
  | 'cesium_linear_angle_slot'
  | 'raster_projected_crs'
  | 'unknown'

export type LatitudeConventionLiteral = 'planetocentric' | 'planetodetic' | 'unknown'
export type VerifiedLatitudeConvention = 'planetocentric' | 'planetodetic'
export type VerificationStatusLiteral = 'declared_unverified' | 'independently_verified' | 'unverified'

export type TransformId =
  | 'planetocentric_to_planetodetic_surface_v1'
  | 'planetodetic_to_planetocentric_surface_v1'
  | 'planetocentric_to_cesium_linear_slot_v1'

export type GeodesicMethod =
  | 'vincenty_mars2000_ellipsoid'
  | 'mars2000_exact_meridional_arc'
  | 'spherical_mean_radius_fallback'

export type BearingStatus =
  | 'defined_ellipsoidal'
  | 'defined_spherical_fallback'
  | 'undefined_coincident'
  | 'undefined_exact_antipodal'
  | 'undefined_polar_singularity'

// Closed allowlist of legal single-step transformations (direct planetodetic -> cesium forbidden).
const ALLOWED_TRANSFORMS: Readonly<Record<string, readonly [CoordinateFrame, CoordinateFrame]>> = Object.freeze({
  planetocentric_to_planetodetic_surface_v1: Object.freeze(['planetocentric_mars2000', 'planetodetic_mars2000'] as const),
  planetodetic_to_planetocentric_surface_v1: Object.freeze(['planetodetic_mars2000', 'planetocentric_mars2000'] as const),
  planetocentric_to_cesium_linear_slot_v1: Object.freeze(['planetocentric_mars2000', 'cesium_linear_angle_slot'] as const),
})

// Comparison-only canonical linear unit equivalence map (original trimmed strings are preserved).
const LINEAR_UNIT_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  m: 'metre',
  meter: 'metre',
  meters: 'metre',
  metre: 'metre',
  metres: 'metre',
  km: 'kilometre',
  kilometer: 'kilometre',
  kilometers: 'kilometre',
  kilometre: 'kilometre',
  kilometres: 'kilometre',
  ft: 'foot',
  foot: 'foot',
  feet: 'foot',
})

declare const COORD_BRAND: unique symbol

export type TransformStep = Readonly<{
  transformId: TransformId
  fromFrame: CoordinateFrame
  toFrame: CoordinateFrame
}>

export type GeographicSourceProvenance = Readonly<{
  sourceKind: 'geographic_source'
  rawLatDeg: number
  rawLonDeg: number
  latitudeConvention: LatitudeConventionLiteral
  longitudeDirection: 'east_positive'
  sourceId: string
  sourceCrs: string
  elevationReference: string
  verificationStatus: VerificationStatusLiteral
}>

export type CrsAxisDescriptor = Readonly<{
  name: string
  direction: string
  unit: string
}>

export type ProjectedAxisOrder = readonly [CrsAxisDescriptor, CrsAxisDescriptor]

export type ProjectedSourceProvenance = Readonly<{
  sourceKind: 'projected_crs_source'
  crsId: string
  linearUnit: string
  axisOrder: ProjectedAxisOrder
  originalX: number
  originalY: number
  sourceId: string
  elevationReference: string
  verificationStatus: VerificationStatusLiteral
}>

export type SourceProvenance = GeographicSourceProvenance | ProjectedSourceProvenance

export type PlanetocentricCoord = Readonly<{
  readonly [COORD_BRAND]?: 'PlanetocentricCoord'
  frame: 'planetocentric_mars2000'
  latDeg: number
  lonDeg: number
  source: GeographicSourceProvenance
  history: readonly TransformStep[]
}>

export type PlanetodeticCoord = Readonly<{
  readonly [COORD_BRAND]?: 'PlanetodeticCoord'
  frame: 'planetodetic_mars2000'
  latDeg: number
  lonDeg: number
  source: GeographicSourceProvenance
  history: readonly TransformStep[]
}>

export type CesiumRenderingCoord = Readonly<{
  readonly [COORD_BRAND]?: 'CesiumRenderingCoord'
  frame: 'cesium_linear_angle_slot'
  latDeg: number
  lonDeg: number
  source: GeographicSourceProvenance
  history: readonly TransformStep[]
}>

export type TerrainCrsCoord = Readonly<{
  readonly [COORD_BRAND]?: 'TerrainCrsCoord'
  frame: 'raster_projected_crs'
  x: number
  y: number
  crsId: string
  linearUnit: string
  axisOrder: ProjectedAxisOrder
  source: ProjectedSourceProvenance
  history: readonly TransformStep[]
}>

export type UnknownCoord = Readonly<{
  readonly [COORD_BRAND]?: 'UnknownCoord'
  frame: 'unknown'
  latDeg: number
  lonDeg: number
  source: GeographicSourceProvenance
  history: readonly []
  verificationStatus: 'unverified'
}>

export type AnyTypedMarsCoord =
  | PlanetocentricCoord
  | PlanetodeticCoord
  | CesiumRenderingCoord
  | TerrainCrsCoord
  | UnknownCoord

export type GeodesicCalculationResult = Readonly<{
  distanceMeters: number
  initialBearingDeg: number | null
  bearingStatus: BearingStatus
  bearingReason: string
  requestedMethod: GeodesicMethod
  actualMethod: GeodesicMethod
  converged: boolean
  fallbackUsed: boolean
  convergenceIterations: number | null
  diagnosticReason: string
}>

export type GeodesicLeg = {
  from: MarsCoordinate
  to: MarsCoordinate
  distanceMeters: number
  initialBearingDeg: number
  method: 'vincenty_ellipsoid' | 'spherical_fallback'
}

export type RouteGeometrySummary = {
  legs: GeodesicLeg[]
  totalDistanceMeters: number
  directDistanceMeters: number
  tortuosityRatio: number | null
  bbox: [number, number, number, number] | null
  crossesAntimeridian: boolean
}

export class CoordinateValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CoordinateValidationError'
  }
}

export class UnverifiedCoordinateConventionError extends CoordinateValidationError {
  constructor(message: string) {
    super(message)
    this.name = 'UnverifiedCoordinateConventionError'
  }
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI
}

export function normalizeLonDeg(lonDeg: number): number {
  if (!Number.isFinite(lonDeg)) return 0
  if (lonDeg >= -180 && lonDeg <= 180) return lonDeg === 0 ? 0 : lonDeg
  let wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180
  if (wrapped === -180 && lonDeg > 0) wrapped = 180
  if (wrapped === 0) wrapped = 0
  return wrapped
}

/** Recursively clone & freeze plain objects/arrays so caller-owned inputs are untouched. */
export function deepFreeze<T>(value: T): Readonly<T> {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const cloned = value.map((item) => deepFreeze(item))
    return Object.freeze(cloned) as unknown as Readonly<T>
  }
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value as Record<string, unknown>)) {
    copy[key] = deepFreeze((value as Record<string, unknown>)[key])
  }
  return Object.freeze(copy) as Readonly<T>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') throw new CoordinateValidationError(`${fieldName} must be a string.`)
  const trimmed = value.trim()
  if (!trimmed) throw new CoordinateValidationError(`${fieldName} must be non-empty.`)
  return trimmed
}

function requireFiniteNumber(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CoordinateValidationError(`${fieldName} must be a finite number.`)
  }
  return value
}

function assertExactKeys(obj: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new CoordinateValidationError(`Unexpected field '${key}' on ${label}.`)
    }
  }
}

export function canonicalizeLinearUnit(rawUnit: string): string {
  const cleaned = requireNonEmptyString(rawUnit, 'linearUnit').toLowerCase()
  return LINEAR_UNIT_CANONICAL[cleaned] ?? cleaned
}

export function validateAxisOrder(rawAxisOrder: unknown, linearUnit: string): ProjectedAxisOrder {
  if (!Array.isArray(rawAxisOrder) || rawAxisOrder.length !== 2) {
    throw new CoordinateValidationError('axisOrder must be an array/tuple of exactly 2 CrsAxisDescriptor items.')
  }
  const descriptors = rawAxisOrder.map((entry, idx) => {
    if (!isPlainObject(entry)) {
      throw new CoordinateValidationError(`axisOrder[${idx}] must be an object.`)
    }
    assertExactKeys(entry, ['name', 'direction', 'unit'], `axisOrder[${idx}]`)
    return {
      name: requireNonEmptyString(entry.name, `axisOrder[${idx}].name`),
      direction: requireNonEmptyString(entry.direction, `axisOrder[${idx}].direction`),
      unit: requireNonEmptyString(entry.unit, `axisOrder[${idx}].unit`),
    }
  })
  const [a0, a1] = descriptors
  if (a0.name.toLowerCase() === a1.name.toLowerCase()) {
    throw new CoordinateValidationError(`Duplicate axis names are forbidden: '${a0.name}'.`)
  }
  const canonLinear = canonicalizeLinearUnit(linearUnit)
  const canon0 = canonicalizeLinearUnit(a0.unit)
  const canon1 = canonicalizeLinearUnit(a1.unit)
  if (canon0 !== canon1) {
    throw new CoordinateValidationError(`Mixed axis units are forbidden: '${a0.unit}' vs '${a1.unit}'.`)
  }
  if (canon0 !== canonLinear) {
    throw new CoordinateValidationError(`Axis unit '${a0.unit}' contradicts linearUnit '${linearUnit}'.`)
  }
  return deepFreeze([a0, a1] as ProjectedAxisOrder)
}

function parseGeographicSourceProvenance(raw: unknown): GeographicSourceProvenance {
  if (!isPlainObject(raw)) {
    throw new CoordinateValidationError('GeographicSourceProvenance must be a plain object.')
  }
  assertExactKeys(
    raw,
    [
      'sourceKind',
      'rawLatDeg',
      'rawLonDeg',
      'latitudeConvention',
      'longitudeDirection',
      'sourceId',
      'sourceCrs',
      'elevationReference',
      'verificationStatus',
    ],
    'GeographicSourceProvenance',
  )
  if (raw.sourceKind !== 'geographic_source') {
    throw new CoordinateValidationError("Invalid sourceKind; expected 'geographic_source'.")
  }
  const rawLatDeg = requireFiniteNumber(raw.rawLatDeg, 'source.rawLatDeg')
  const rawLonDeg = requireFiniteNumber(raw.rawLonDeg, 'source.rawLonDeg')
  if (Math.abs(rawLatDeg) > 90) {
    throw new CoordinateValidationError('source.rawLatDeg must lie within [-90, 90].')
  }
  const latConv = raw.latitudeConvention
  if (latConv !== 'planetocentric' && latConv !== 'planetodetic' && latConv !== 'unknown') {
    throw new CoordinateValidationError(`Invalid source.latitudeConvention: ${String(latConv)}.`)
  }
  if (raw.longitudeDirection !== 'east_positive') {
    throw new CoordinateValidationError("source.longitudeDirection must be 'east_positive'.")
  }
  const vStatus = raw.verificationStatus
  if (vStatus !== 'declared_unverified' && vStatus !== 'independently_verified' && vStatus !== 'unverified') {
    throw new CoordinateValidationError(`Invalid source.verificationStatus: ${String(vStatus)}.`)
  }
  if (vStatus === 'independently_verified') {
    throw new CoordinateValidationError(
      "verificationStatus='independently_verified' cannot be supplied by callers; no trusted server-side registry record was presented.",
    )
  }
  if (latConv === 'unknown' && vStatus !== 'unverified') {
    throw new CoordinateValidationError("Unknown latitudeConvention must have verificationStatus='unverified'.")
  }
  return deepFreeze({
    sourceKind: 'geographic_source',
    rawLatDeg,
    rawLonDeg,
    latitudeConvention: latConv,
    longitudeDirection: 'east_positive',
    sourceId: requireNonEmptyString(raw.sourceId, 'source.sourceId'),
    sourceCrs: requireNonEmptyString(raw.sourceCrs, 'source.sourceCrs'),
    elevationReference: requireNonEmptyString(raw.elevationReference, 'source.elevationReference'),
    verificationStatus: vStatus,
  })
}

function parseProjectedSourceProvenance(raw: unknown): ProjectedSourceProvenance {
  if (!isPlainObject(raw)) {
    throw new CoordinateValidationError('ProjectedSourceProvenance must be a plain object.')
  }
  assertExactKeys(
    raw,
    [
      'sourceKind',
      'crsId',
      'linearUnit',
      'axisOrder',
      'originalX',
      'originalY',
      'sourceId',
      'elevationReference',
      'verificationStatus',
    ],
    'ProjectedSourceProvenance',
  )
  if (raw.sourceKind !== 'projected_crs_source') {
    throw new CoordinateValidationError("Invalid sourceKind; expected 'projected_crs_source'.")
  }
  const crsId = requireNonEmptyString(raw.crsId, 'source.crsId')
  const linearUnit = requireNonEmptyString(raw.linearUnit, 'source.linearUnit')
  const axisOrder = validateAxisOrder(raw.axisOrder, linearUnit)
  const originalX = requireFiniteNumber(raw.originalX, 'source.originalX')
  const originalY = requireFiniteNumber(raw.originalY, 'source.originalY')
  const vStatus = raw.verificationStatus
  if (vStatus !== 'declared_unverified' && vStatus !== 'independently_verified' && vStatus !== 'unverified') {
    throw new CoordinateValidationError(`Invalid source.verificationStatus: ${String(vStatus)}.`)
  }
  if (vStatus === 'independently_verified') {
    throw new CoordinateValidationError(
      "verificationStatus='independently_verified' cannot be supplied by callers; no trusted server-side registry record was presented.",
    )
  }
  return deepFreeze({
    sourceKind: 'projected_crs_source',
    crsId,
    linearUnit,
    axisOrder,
    originalX,
    originalY,
    sourceId: requireNonEmptyString(raw.sourceId, 'source.sourceId'),
    elevationReference: requireNonEmptyString(raw.elevationReference, 'source.elevationReference'),
    verificationStatus: vStatus,
  })
}

export function deriveSourceFrame(source: SourceProvenance): CoordinateFrame {
  if (source.sourceKind === 'geographic_source') {
    if (source.latitudeConvention === 'planetocentric') return 'planetocentric_mars2000'
    if (source.latitudeConvention === 'planetodetic') return 'planetodetic_mars2000'
    if (source.latitudeConvention === 'unknown') return 'unknown'
    throw new CoordinateValidationError('Unsupported latitudeConvention.')
  }
  if (source.sourceKind === 'projected_crs_source') return 'raster_projected_crs'
  throw new CoordinateValidationError('Unsupported source provenance kind.')
}

export function validateTransformHistory(
  source: SourceProvenance,
  finalFrame: CoordinateFrame,
  rawHistory: unknown,
): readonly TransformStep[] {
  if (!Array.isArray(rawHistory)) {
    throw new CoordinateValidationError('history must be an array of TransformStep objects.')
  }
  let expectedFrame = deriveSourceFrame(source)
  if (expectedFrame === 'unknown') {
    if (rawHistory.length !== 0) {
      throw new CoordinateValidationError('Unknown source provenance must have empty transformation history.')
    }
    if (finalFrame !== 'unknown') {
      throw new CoordinateValidationError('Unknown source provenance cannot produce a verified coordinate frame.')
    }
    return Object.freeze([])
  }
  const out: TransformStep[] = []
  const seenIds = new Set<string>()
  for (let i = 0; i < rawHistory.length; i += 1) {
    const rawStep = rawHistory[i]
    if (!isPlainObject(rawStep)) {
      throw new CoordinateValidationError(`history[${i}] must be a plain object.`)
    }
    assertExactKeys(rawStep, ['transformId', 'fromFrame', 'toFrame'], `history[${i}]`)
    const transformId = rawStep.transformId
    if (typeof transformId !== 'string' || !(transformId in ALLOWED_TRANSFORMS)) {
      throw new CoordinateValidationError(`Forbidden or unknown transformId: ${String(transformId)}.`)
    }
    const [reqFrom, reqTo] = ALLOWED_TRANSFORMS[transformId]
    if (rawStep.fromFrame !== reqFrom || rawStep.toFrame !== reqTo) {
      throw new CoordinateValidationError(
        `Transform '${transformId}' requires edge ${reqFrom} -> ${reqTo}, got ${String(rawStep.fromFrame)} -> ${String(rawStep.toFrame)}.`,
      )
    }
    if (rawStep.fromFrame !== expectedFrame) {
      throw new CoordinateValidationError(
        `History discontinuity at index ${i}: expected fromFrame='${expectedFrame}', got '${String(rawStep.fromFrame)}'.`,
      )
    }
    if (seenIds.has(transformId)) {
      throw new CoordinateValidationError(
        `Duplicate transformId in history (non-consecutive cycles forbidden): '${transformId}'.`,
      )
    }
    seenIds.add(transformId)
    out.push({
      transformId: transformId as TransformId,
      fromFrame: reqFrom,
      toFrame: reqTo,
    })
    expectedFrame = reqTo
  }
  if (expectedFrame !== finalFrame) {
    throw new CoordinateValidationError(
      `Final frame mismatch: history ends at '${expectedFrame}', coordinate declares '${finalFrame}'.`,
    )
  }
  return deepFreeze(out)
}

export function createPlanetocentricCoord(params: {
  latDeg: number
  lonDeg: number
  sourceId: string
  sourceCrs?: string
  elevationReference?: string
  verificationStatus?: VerificationStatusLiteral
}): PlanetocentricCoord {
  const latDeg = requireFiniteNumber(params.latDeg, 'latDeg')
  if (Math.abs(latDeg) > 90) throw new CoordinateValidationError('Planetocentric latitude must lie within [-90, 90].')
  const lonRaw = requireFiniteNumber(params.lonDeg, 'lonDeg')
  const lonDeg = normalizeLonDeg(lonRaw)
  const source = parseGeographicSourceProvenance({
    sourceKind: 'geographic_source',
    rawLatDeg: latDeg,
    rawLonDeg: lonRaw,
    latitudeConvention: 'planetocentric',
    longitudeDirection: 'east_positive',
    sourceId: params.sourceId,
    sourceCrs: params.sourceCrs ?? 'Mars_2000_IAU_Ocentric',
    elevationReference: params.elevationReference ?? 'surface_h_eq_0',
    verificationStatus: params.verificationStatus ?? 'declared_unverified',
  })
  return deepFreeze({
    frame: 'planetocentric_mars2000',
    latDeg,
    lonDeg,
    source,
    history: [],
  }) as PlanetocentricCoord
}

export function createPlanetodeticCoord(params: {
  latDeg: number
  lonDeg: number
  sourceId: string
  sourceCrs?: string
  elevationReference?: string
  verificationStatus?: VerificationStatusLiteral
}): PlanetodeticCoord {
  const latDeg = requireFiniteNumber(params.latDeg, 'latDeg')
  if (Math.abs(latDeg) > 90) throw new CoordinateValidationError('Planetodetic latitude must lie within [-90, 90].')
  const lonRaw = requireFiniteNumber(params.lonDeg, 'lonDeg')
  const lonDeg = normalizeLonDeg(lonRaw)
  const source = parseGeographicSourceProvenance({
    sourceKind: 'geographic_source',
    rawLatDeg: latDeg,
    rawLonDeg: lonRaw,
    latitudeConvention: 'planetodetic',
    longitudeDirection: 'east_positive',
    sourceId: params.sourceId,
    sourceCrs: params.sourceCrs ?? 'Mars_2000_IAU_Odetic',
    elevationReference: params.elevationReference ?? 'surface_h_eq_0',
    verificationStatus: params.verificationStatus ?? 'declared_unverified',
  })
  return deepFreeze({
    frame: 'planetodetic_mars2000',
    latDeg,
    lonDeg,
    source,
    history: [],
  }) as PlanetodeticCoord
}

export function createUnknownCoord(params: {
  latDeg: number
  lonDeg: number
  sourceId: string
  sourceCrs?: string
  elevationReference?: string
}): UnknownCoord {
  const latDeg = requireFiniteNumber(params.latDeg, 'latDeg')
  if (Math.abs(latDeg) > 90) throw new CoordinateValidationError('Latitude must lie within [-90, 90].')
  const lonRaw = requireFiniteNumber(params.lonDeg, 'lonDeg')
  const lonDeg = normalizeLonDeg(lonRaw)
  const source = parseGeographicSourceProvenance({
    sourceKind: 'geographic_source',
    rawLatDeg: latDeg,
    rawLonDeg: lonRaw,
    latitudeConvention: 'unknown',
    longitudeDirection: 'east_positive',
    sourceId: params.sourceId,
    sourceCrs: params.sourceCrs ?? 'unknown',
    elevationReference: params.elevationReference ?? 'unspecified',
    verificationStatus: 'unverified',
  })
  return deepFreeze({
    frame: 'unknown',
    latDeg,
    lonDeg,
    source,
    history: [] as const,
    verificationStatus: 'unverified' as const,
  }) as UnknownCoord
}

export function parseTerrainCrsCoord(raw: unknown): TerrainCrsCoord {
  if (!isPlainObject(raw)) {
    throw new CoordinateValidationError('TerrainCrsCoord must be a plain object.')
  }
  assertExactKeys(raw, ['frame', 'x', 'y', 'crsId', 'linearUnit', 'axisOrder', 'source', 'history'], 'TerrainCrsCoord')
  if (raw.frame !== 'raster_projected_crs') {
    throw new CoordinateValidationError("TerrainCrsCoord.frame must be 'raster_projected_crs'.")
  }
  const x = requireFiniteNumber(raw.x, 'x')
  const y = requireFiniteNumber(raw.y, 'y')
  const crsId = requireNonEmptyString(raw.crsId, 'crsId')
  const linearUnit = requireNonEmptyString(raw.linearUnit, 'linearUnit')
  const axisOrder = validateAxisOrder(raw.axisOrder, linearUnit)
  const source = parseProjectedSourceProvenance(raw.source)
  const history = validateTransformHistory(source, 'raster_projected_crs', raw.history ?? [])
  if (history.length === 0) {
    const sameAxes =
      axisOrder[0].name === source.axisOrder[0].name &&
      axisOrder[0].direction === source.axisOrder[0].direction &&
      axisOrder[0].unit === source.axisOrder[0].unit &&
      axisOrder[1].name === source.axisOrder[1].name &&
      axisOrder[1].direction === source.axisOrder[1].direction &&
      axisOrder[1].unit === source.axisOrder[1].unit
    if (crsId !== source.crsId || linearUnit !== source.linearUnit || !sameAxes) {
      throw new CoordinateValidationError(
        'When history is empty, TerrainCrsCoord crsId, linearUnit, and axisOrder must match source provenance.',
      )
    }
  }
  return deepFreeze({
    frame: 'raster_projected_crs',
    x,
    y,
    crsId,
    linearUnit,
    axisOrder,
    source,
    history,
  }) as TerrainCrsCoord
}

export function parseGeographicCoord(
  raw: unknown,
): PlanetocentricCoord | PlanetodeticCoord | CesiumRenderingCoord | UnknownCoord {
  if (!isPlainObject(raw)) {
    throw new CoordinateValidationError('Geographic coordinate must be a plain object.')
  }
  const frame = raw.frame
  if (
    frame !== 'planetocentric_mars2000' &&
    frame !== 'planetodetic_mars2000' &&
    frame !== 'cesium_linear_angle_slot' &&
    frame !== 'unknown'
  ) {
    throw new CoordinateValidationError(`Invalid geographic coordinate frame: ${String(frame)}.`)
  }
  if (frame === 'unknown') {
    assertExactKeys(raw, ['frame', 'latDeg', 'lonDeg', 'source', 'history', 'verificationStatus'], 'UnknownCoord')
    if (raw.verificationStatus !== 'unverified') {
      throw new CoordinateValidationError("UnknownCoord must have verificationStatus='unverified'.")
    }
  } else {
    assertExactKeys(raw, ['frame', 'latDeg', 'lonDeg', 'source', 'history'], frame)
  }
  const latDeg = requireFiniteNumber(raw.latDeg, 'latDeg')
  if (Math.abs(latDeg) > 90) throw new CoordinateValidationError('Latitude must lie within [-90, 90].')
  const lonDeg = normalizeLonDeg(requireFiniteNumber(raw.lonDeg, 'lonDeg'))
  const source = parseGeographicSourceProvenance(raw.source)
  const history = validateTransformHistory(source, frame, raw.history ?? [])
  if (frame === 'cesium_linear_angle_slot' && history.length === 0) {
    throw new CoordinateValidationError('CesiumRenderingCoord requires non-empty transform history.')
  }
  if (frame === 'unknown') {
    return deepFreeze({
      frame: 'unknown',
      latDeg,
      lonDeg,
      source,
      history: [] as const,
      verificationStatus: 'unverified' as const,
    }) as UnknownCoord
  }
  return deepFreeze({ frame, latDeg, lonDeg, source, history }) as
    | PlanetocentricCoord
    | PlanetodeticCoord
    | CesiumRenderingCoord
}

export function parseVerifiedGeographicCoord(raw: unknown): PlanetocentricCoord | PlanetodeticCoord {
  const parsed = parseGeographicCoord(raw)
  if (parsed.frame !== 'planetocentric_mars2000' && parsed.frame !== 'planetodetic_mars2000') {
    throw new UnverifiedCoordinateConventionError(
      `Coordinate frame '${parsed.frame}' is not a verified geographic calculation frame.`,
    )
  }
  return parsed
}

export function isVerifiedGeographicCoord(value: unknown): value is PlanetocentricCoord | PlanetodeticCoord {
  try {
    parseVerifiedGeographicCoord(value)
    return true
  } catch {
    return false
  }
}

// ============================================================
// Surface-only Mars 2000 latitude conversions (h = 0 assumption)
// ============================================================

export function planetocentricDegToPlanetodeticRad(psiDeg: number): number {
  const psi = requireFiniteNumber(psiDeg, 'psiDeg')
  if (Math.abs(psi) > 90) throw new CoordinateValidationError('Planetocentric latitude must lie within [-90, 90].')
  if (psi === 90) return Math.PI / 2
  if (psi === -90) return -Math.PI / 2
  if (psi === 0) return 0
  const psiRad = toRad(psi)
  return Math.atan2(A_SQ * Math.sin(psiRad), B_SQ * Math.cos(psiRad))
}

export function planetodeticDegToPlanetocentricRad(phiDeg: number): number {
  const phi = requireFiniteNumber(phiDeg, 'phiDeg')
  if (Math.abs(phi) > 90) throw new CoordinateValidationError('Planetodetic latitude must lie within [-90, 90].')
  if (phi === 90) return Math.PI / 2
  if (phi === -90) return -Math.PI / 2
  if (phi === 0) return 0
  const phiRad = toRad(phi)
  return Math.atan2(B_SQ * Math.sin(phiRad), A_SQ * Math.cos(phiRad))
}

export function planetocentricDegToPlanetodeticDeg(psiDeg: number): number {
  return toDeg(planetocentricDegToPlanetodeticRad(psiDeg))
}

export function planetodeticDegToPlanetocentricDeg(phiDeg: number): number {
  return toDeg(planetodeticDegToPlanetocentricRad(phiDeg))
}

export function reducedLatitudeFromPlanetocentricRad(psiRad: number): number {
  return Math.atan2(MARS_EQUATORIAL_RADIUS_M * Math.sin(psiRad), MARS_POLAR_RADIUS_M * Math.cos(psiRad))
}

export function reducedLatitudeFromPlanetodeticRad(phiRad: number): number {
  return Math.atan2(MARS_POLAR_RADIUS_M * Math.sin(phiRad), MARS_EQUATORIAL_RADIUS_M * Math.cos(phiRad))
}

export function planetocentricToPlanetodetic(coord: unknown): PlanetodeticCoord {
  const parsed = parseGeographicCoord(coord)
  if (parsed.frame !== 'planetocentric_mars2000') {
    throw new CoordinateValidationError(`Expected PlanetocentricCoord, got frame '${parsed.frame}'.`)
  }
  const step: TransformStep = {
    transformId: 'planetocentric_to_planetodetic_surface_v1',
    fromFrame: 'planetocentric_mars2000',
    toFrame: 'planetodetic_mars2000',
  }
  return parseGeographicCoord({
    frame: 'planetodetic_mars2000',
    latDeg: planetocentricDegToPlanetodeticDeg(parsed.latDeg),
    lonDeg: parsed.lonDeg,
    source: parsed.source,
    history: [...parsed.history, step],
  }) as PlanetodeticCoord
}

export function planetodeticToPlanetocentric(coord: unknown): PlanetocentricCoord {
  const parsed = parseGeographicCoord(coord)
  if (parsed.frame !== 'planetodetic_mars2000') {
    throw new CoordinateValidationError(`Expected PlanetodeticCoord, got frame '${parsed.frame}'.`)
  }
  const step: TransformStep = {
    transformId: 'planetodetic_to_planetocentric_surface_v1',
    fromFrame: 'planetodetic_mars2000',
    toFrame: 'planetocentric_mars2000',
  }
  return parseGeographicCoord({
    frame: 'planetocentric_mars2000',
    latDeg: planetodeticDegToPlanetocentricDeg(parsed.latDeg),
    lonDeg: parsed.lonDeg,
    source: parsed.source,
    history: [...parsed.history, step],
  }) as PlanetocentricCoord
}

export function planetocentricToCesiumSlot(coord: unknown): CesiumRenderingCoord {
  const parsed = parseGeographicCoord(coord)
  if (parsed.frame !== 'planetocentric_mars2000') {
    throw new CoordinateValidationError(
      'Only PlanetocentricCoord may enter Cesium directly; convert PlanetodeticCoord via planetodeticToPlanetocentric first.',
    )
  }
  const step: TransformStep = {
    transformId: 'planetocentric_to_cesium_linear_slot_v1',
    fromFrame: 'planetocentric_mars2000',
    toFrame: 'cesium_linear_angle_slot',
  }
  return parseGeographicCoord({
    frame: 'cesium_linear_angle_slot',
    latDeg: parsed.latDeg,
    lonDeg: parsed.lonDeg,
    source: parsed.source,
    history: [...parsed.history, step],
  }) as CesiumRenderingCoord
}

/** Explicit 2-step composed helper: planetodetic -> planetocentric -> cesium_linear_angle_slot. */
export function planetodeticToCesiumSlot(coord: unknown): CesiumRenderingCoord {
  const centric = planetodeticToPlanetocentric(coord)
  return planetocentricToCesiumSlot(centric)
}

/**
 * Shared Mars24 coordinate guard used by App.tsx, MissionPlanner.tsx, and terrainApi.ts.
 * Accepts ONLY verified PlanetocentricCoord or PlanetodeticCoord; rejects unknown, Cesium,
 * TerrainCrs, and untagged coordinates with UnverifiedCoordinateConventionError before HTTP calls.
 */
export function preparePlanetodeticForMars24(coord: unknown): PlanetodeticCoord {
  if (!isPlainObject(coord)) {
    throw new UnverifiedCoordinateConventionError(
      'Mars24 requires a verified PlanetocentricCoord or PlanetodeticCoord; untagged or missing coordinates are rejected.',
    )
  }
  if (coord.frame === 'raster_projected_crs') {
    throw new UnverifiedCoordinateConventionError(
      'Projected TerrainCrsCoord cannot enter Mars24 directly without verified geographic reprojection.',
    )
  }
  if (coord.frame === 'cesium_linear_angle_slot') {
    throw new UnverifiedCoordinateConventionError(
      'Visual CesiumRenderingCoord cannot enter Mars24 calculations.',
    )
  }
  if (coord.frame === undefined || coord.frame === 'unknown') {
    throw new UnverifiedCoordinateConventionError(
      'Coordinate convention is unknown or unverified; Mars24 request blocked.',
    )
  }
  const verified = parseVerifiedGeographicCoord(coord)
  return verified.frame === 'planetodetic_mars2000' ? verified : planetocentricToPlanetodetic(verified)
}

// ============================================================
// Exact-pole meridional arc & structured geodesic solver
// ============================================================

export function marsMeridionalRadiusM(phiRad: number): number {
  const s = Math.sin(phiRad)
  const denom = 1 - MARS_ECCENTRICITY_SQ * s * s
  return (MARS_EQUATORIAL_RADIUS_M * (1 - MARS_ECCENTRICITY_SQ)) / (denom * Math.sqrt(denom))
}

export function marsExactMeridionalArcM(
  phi1Rad: number,
  phi2Rad: number,
  subintervals = MERIDIONAL_SIMPSON_SUBINTERVALS,
): number {
  if (!Number.isInteger(subintervals) || subintervals <= 0 || subintervals % 2 !== 0) {
    throw new RangeError('Simpson subintervals must be a positive even integer.')
  }
  if (phi1Rad === phi2Rad) return 0
  const lo = Math.min(phi1Rad, phi2Rad)
  const hi = Math.max(phi1Rad, phi2Rad)
  const h = (hi - lo) / subintervals
  let total = marsMeridionalRadiusM(lo) + marsMeridionalRadiusM(hi)
  for (let k = 1; k < subintervals; k += 1) {
    const w = k % 2 === 1 ? 4 : 2
    total += w * marsMeridionalRadiusM(lo + h * k)
  }
  return Math.abs((total * h) / 3)
}

function sphericalHaversineMeanRadius(phi1Rad: number, phi2Rad: number, dlonRad: number): {
  distanceMeters: number
  initialBearingDeg: number
} {
  const dphi = phi2Rad - phi1Rad
  const sh = Math.sin(dphi / 2)
  const sl = Math.sin(dlonRad / 2)
  const h = sh * sh + Math.cos(phi1Rad) * Math.cos(phi2Rad) * sl * sl
  const central = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
  const y = Math.sin(dlonRad) * Math.cos(phi2Rad)
  const x = Math.cos(phi1Rad) * Math.sin(phi2Rad) - Math.sin(phi1Rad) * Math.cos(phi2Rad) * Math.cos(dlonRad)
  let azDeg = (toDeg(Math.atan2(y, x)) + 360) % 360
  if (azDeg === 360) azDeg = 0
  return {
    distanceMeters: MARS_MEAN_RADIUS_M * central,
    initialBearingDeg: azDeg,
  }
}

function solveGeodesicInternal(
  lat1Raw: number,
  lon1Raw: number,
  lat2Raw: number,
  lon2Raw: number,
  isPlanetocentric: boolean,
  requestedMethod: GeodesicMethod = 'vincenty_mars2000_ellipsoid',
): GeodesicCalculationResult {
  if (![lat1Raw, lon1Raw, lat2Raw, lon2Raw].every(Number.isFinite)) {
    throw new RangeError('Mars coordinates must be finite numbers.')
  }
  if (Math.abs(lat1Raw) > 90 || Math.abs(lat2Raw) > 90) {
    throw new RangeError('Latitude must be between -90 and +90 degrees.')
  }
  const lat1 = lat1Raw
  const lon1 = normalizeLonDeg(lon1Raw)
  const lat2 = lat2Raw
  const lon2 = normalizeLonDeg(lon2Raw)
  const dlonDeg = normalizeLonDeg(lon2 - lon1)
  const isPole1 = lat1 === 90 || lat1 === -90
  const isPole2 = lat2 === 90 || lat2 === -90

  // Precedence 1: COINCIDENT PHYSICAL POINT
  if ((isPole1 && isPole2 && lat1 === lat2) || (lat1 === lat2 && dlonDeg === 0)) {
    return Object.freeze({
      distanceMeters: 0,
      initialBearingDeg: null,
      bearingStatus: 'undefined_coincident' as const,
      bearingReason: 'Endpoints represent the same physical point; forward azimuth is undefined.',
      requestedMethod,
      actualMethod: isPole1 ? ('mars2000_exact_meridional_arc' as const) : requestedMethod,
      converged: true,
      fallbackUsed: false,
      convergenceIterations: 0,
      diagnosticReason: 'Coincident endpoint short-circuit (exact zero distance).',
    })
  }

  const phi1Rad = isPlanetocentric ? planetocentricDegToPlanetodeticRad(lat1) : toRad(lat1)
  const phi2Rad = isPlanetocentric ? planetocentricDegToPlanetodeticRad(lat2) : toRad(lat2)

  // Precedence 2: EXACT-POLE SINGULARITY (never Vincenty or spherical fallback)
  if (isPole1 || isPole2) {
    return Object.freeze({
      distanceMeters: marsExactMeridionalArcM(phi1Rad, phi2Rad),
      initialBearingDeg: null,
      bearingStatus: 'undefined_polar_singularity' as const,
      bearingReason: 'At least one endpoint lies at an exact pole; azimuth is singular.',
      requestedMethod,
      actualMethod: 'mars2000_exact_meridional_arc' as const,
      converged: true,
      fallbackUsed: false,
      convergenceIterations: null,
      diagnosticReason: `Composite Simpson meridional arc (n=${MERIDIONAL_SIMPSON_SUBINTERVALS}).`,
    })
  }

  const dlonRad = toRad(dlonDeg)

  // Precedence 3: NON-POLAR EXACT ANTIPODAL
  if (lat1 === -lat2 && Math.abs(dlonDeg) === 180) {
    return Object.freeze({
      distanceMeters: Math.PI * MARS_MEAN_RADIUS_M,
      initialBearingDeg: null,
      bearingStatus: 'undefined_exact_antipodal' as const,
      bearingReason: 'Exact non-polar antipodes have infinitely many equal-length great-circle azimuths.',
      requestedMethod,
      actualMethod: 'spherical_mean_radius_fallback' as const,
      converged: false,
      fallbackUsed: true,
      convergenceIterations: null,
      diagnosticReason: 'Exact non-polar antipodal short-circuit: pi * R_mean spherical fallback.',
    })
  }

  // Precedence 4: GENERAL VINCENTY
  const u1 = isPlanetocentric
    ? reducedLatitudeFromPlanetocentricRad(toRad(lat1))
    : reducedLatitudeFromPlanetodeticRad(phi1Rad)
  const u2 = isPlanetocentric
    ? reducedLatitudeFromPlanetocentricRad(toRad(lat2))
    : reducedLatitudeFromPlanetodeticRad(phi2Rad)

  const sinU1 = Math.sin(u1)
  const cosU1 = Math.cos(u1)
  const sinU2 = Math.sin(u2)
  const cosU2 = Math.cos(u2)

  let lambda = dlonRad
  let sinSigma = 0
  let cosSigma = 0
  let sigma = 0
  let sinAlpha = 0
  let cosSqAlpha = 0
  let cos2SigmaM = 0
  let itersUsed = 0
  let converged = false

  for (let i = 1; i <= VINCENTY_MAX_ITERATIONS; i += 1) {
    itersUsed = i
    const sinLambda = Math.sin(lambda)
    const cosLambda = Math.cos(lambda)
    const t1 = cosU2 * sinLambda
    const t2 = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda
    sinSigma = Math.hypot(t1, t2)
    if (sinSigma === 0) break
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda
    sigma = Math.atan2(sinSigma, cosSigma)
    sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma
    cosSqAlpha = 1 - sinAlpha * sinAlpha
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0
    const C = (MARS_FLATTENING / 16) * cosSqAlpha * (4 + MARS_FLATTENING * (4 - 3 * cosSqAlpha))
    const lambdaPrev = lambda
    lambda =
      dlonRad +
      (1 - C) *
        MARS_FLATTENING *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)))
    if (Math.abs(lambda - lambdaPrev) <= VINCENTY_TOL) {
      converged = true
      break
    }
  }

  if (!converged || sinSigma === 0) {
    const fb = sphericalHaversineMeanRadius(phi1Rad, phi2Rad, dlonRad)
    return Object.freeze({
      distanceMeters: fb.distanceMeters,
      initialBearingDeg: fb.initialBearingDeg,
      bearingStatus: 'defined_spherical_fallback' as const,
      bearingReason: 'Vincenty did not converge; forward azimuth from mean-radius spherical fallback.',
      requestedMethod,
      actualMethod: 'spherical_mean_radius_fallback' as const,
      converged: false,
      fallbackUsed: true,
      convergenceIterations: itersUsed,
      diagnosticReason: 'Vincenty non-convergence fallback (spherical haversine on R_mean).',
    })
  }

  const uSq = (cosSqAlpha * (A_SQ - B_SQ)) / B_SQ
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)))
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)))
  const deltaSigma =
    B *
    sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (B / 6) * cos2SigmaM * (-3 + 4 * sinSigma * sinSigma) * (-3 + 4 * cos2SigmaM * cos2SigmaM)))
  const distanceMeters = MARS_POLAR_RADIUS_M * A * (sigma - deltaSigma)
  const fwdAz = Math.atan2(cosU2 * Math.sin(lambda), cosU1 * sinU2 - sinU1 * cosU2 * Math.cos(lambda))
  let azDeg = (toDeg(fwdAz) + 360) % 360
  if (azDeg === 360) azDeg = 0
  return Object.freeze({
    distanceMeters,
    initialBearingDeg: azDeg,
    bearingStatus: 'defined_ellipsoidal' as const,
    bearingReason: 'Converged Mars 2000 ellipsoidal Vincenty forward azimuth.',
    requestedMethod,
    actualMethod: requestedMethod,
    converged: true,
    fallbackUsed: false,
    convergenceIterations: itersUsed,
    diagnosticReason: 'Converged within 1e-12 rad tolerance.',
  })
}

export function marsGeodesicSolveFromPlanetocentric(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): GeodesicCalculationResult {
  return solveGeodesicInternal(lat1Deg, lon1Deg, lat2Deg, lon2Deg, true)
}

export function marsGeodesicSolveFromPlanetodetic(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): GeodesicCalculationResult {
  return solveGeodesicInternal(lat1Deg, lon1Deg, lat2Deg, lon2Deg, false)
}

export function marsGeodesicSolveVerified(a: unknown, b: unknown): GeodesicCalculationResult {
  const va = parseVerifiedGeographicCoord(a)
  const vb = parseVerifiedGeographicCoord(b)
  const ca = va.frame === 'planetocentric_mars2000' ? va : planetodeticToPlanetocentric(va)
  const cb = vb.frame === 'planetocentric_mars2000' ? vb : planetodeticToPlanetocentric(vb)
  return marsGeodesicSolveFromPlanetocentric(ca.latDeg, ca.lonDeg, cb.latDeg, cb.lonDeg)
}

export function marsGeodesicSolveLegacyPlanetodetic(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number,
): GeodesicCalculationResult {
  return solveGeodesicInternal(lat1Deg, lon1Deg, lat2Deg, lon2Deg, false)
}

/**
 * Legacy backward-compatible Mars geodesic wrapper (unverified raw-as-planetodetic).
 * Delegates to the fixed 4-level precedence solver so exact antipodes and poles
 * never collapse to 0 m. Use marsGeodesicSolveVerified for typed verified calculations.
 */
export function marsGeodesicDistance(a: MarsCoordinate, b: MarsCoordinate): {
  distanceMeters: number
  initialBearingDeg: number
  method: 'vincenty_ellipsoid' | 'spherical_fallback'
} {
  const res = marsGeodesicSolveLegacyPlanetodetic(a.latDeg, a.lonDeg, b.latDeg, b.lonDeg)
  return {
    distanceMeters: res.distanceMeters,
    initialBearingDeg: res.initialBearingDeg ?? 0,
    method: res.fallbackUsed ? 'spherical_fallback' : 'vincenty_ellipsoid',
  }
}

export function summarizeMarsRoute(waypoints: MarsCoordinate[]): RouteGeometrySummary {
  if (waypoints.length === 0) {
    return {
      legs: [],
      totalDistanceMeters: 0,
      directDistanceMeters: 0,
      tortuosityRatio: null,
      bbox: null,
      crossesAntimeridian: false,
    }
  }
  const legs: GeodesicLeg[] = []
  let totalDistanceMeters = 0
  let crossesAntimeridian = false

  for (let i = 0; i < waypoints.length - 1; i += 1) {
    const from = waypoints[i]
    const to = waypoints[i + 1]
    if (Math.abs(normalizeLonDeg(to.lonDeg) - normalizeLonDeg(from.lonDeg)) > 180) {
      crossesAntimeridian = true
    }
    const calc = marsGeodesicDistance(from, to)
    legs.push({ from, to, ...calc })
    totalDistanceMeters += calc.distanceMeters
  }

  const lons = waypoints.map((w) => normalizeLonDeg(w.lonDeg))
  const lats = waypoints.map((w) => w.latDeg)
  const minLon = Math.max(-180, Math.min(...lons) - 0.5)
  const maxLon = Math.min(180, Math.max(...lons) + 0.5)
  const minLat = Math.max(-90, Math.min(...lats) - 0.5)
  const maxLat = Math.min(90, Math.max(...lats) + 0.5)
  const directDistanceMeters =
    waypoints.length >= 2 ? marsGeodesicDistance(waypoints[0], waypoints[waypoints.length - 1]).distanceMeters : 0
  const tortuosityRatio = directDistanceMeters > 0 ? totalDistanceMeters / directDistanceMeters : null

  return {
    legs,
    totalDistanceMeters,
    directDistanceMeters,
    tortuosityRatio,
    bbox: minLon < maxLon && minLat < maxLat ? [minLon, minLat, maxLon, maxLat] : null,
    crossesAntimeridian,
  }
}
