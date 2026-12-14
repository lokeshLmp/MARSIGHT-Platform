/**
 * Mars 2000 ellipsoid constants and geodesic route geometry.
 * Radii match Mars IAU / Cesium Ellipsoid: equatorial 3,396,190 m, polar 3,376,200 m.
 */

export const MARS_EQUATORIAL_RADIUS_M = 3_396_190
export const MARS_POLAR_RADIUS_M = 3_376_200
export const MARS_FLATTENING = (MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M) / MARS_EQUATORIAL_RADIUS_M
export const MARS_MEAN_RADIUS_M = (2 * MARS_EQUATORIAL_RADIUS_M + MARS_POLAR_RADIUS_M) / 3

export type MarsCoordinate = {
  latDeg: number
  lonDeg: number
}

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

function toRad(deg: number): number {
  return (deg * Math.PI) / 180
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI
}

export function normalizeLonDeg(lonDeg: number): number {
  if (!Number.isFinite(lonDeg)) return 0
  let wrapped = ((lonDeg + 180) % 360 + 360) % 360 - 180
  if (wrapped === -180 && lonDeg > 0) wrapped = 180
  return wrapped
}

/**
 * Vincenty inverse geodesic on the Mars 2000 biaxial ellipsoid (planetographic/geodetic lat, east lon).
 * Falls back to spherical law-of-cosines on Mars mean radius only for near-antipodal non-convergence.
 */
export function marsGeodesicDistance(a: MarsCoordinate, b: MarsCoordinate): {
  distanceMeters: number
  initialBearingDeg: number
  method: 'vincenty_ellipsoid' | 'spherical_fallback'
} {
  if (![a.latDeg, a.lonDeg, b.latDeg, b.lonDeg].every(Number.isFinite)) {
    throw new RangeError('Mars coordinates must be finite numbers.')
  }
  if (Math.abs(a.latDeg) > 90 || Math.abs(b.latDeg) > 90) {
    throw new RangeError('Latitude must be between -90 and +90 degrees.')
  }
  if (a.latDeg === b.latDeg && normalizeLonDeg(a.lonDeg) === normalizeLonDeg(b.lonDeg)) {
    return { distanceMeters: 0, initialBearingDeg: 0, method: 'vincenty_ellipsoid' }
  }

  const phi1 = toRad(a.latDeg)
  const phi2 = toRad(b.latDeg)
  const L = toRad(normalizeLonDeg(b.lonDeg - a.lonDeg))
  const U1 = Math.atan((1 - MARS_FLATTENING) * Math.tan(phi1))
  const U2 = Math.atan((1 - MARS_FLATTENING) * Math.tan(phi2))
  const sinU1 = Math.sin(U1)
  const cosU1 = Math.cos(U1)
  const sinU2 = Math.sin(U2)
  const cosU2 = Math.cos(U2)

  let lambda = L
  let lambdaPrev = 0
  let iterations = 0
  let sinSigma = 0
  let cosSigma = 0
  let sigma = 0
  let sinAlpha = 0
  let cosSqAlpha = 0
  let cos2SigmaM = 0

  while (iterations < 100) {
    const sinLambda = Math.sin(lambda)
    const cosLambda = Math.cos(lambda)
    const t1 = cosU2 * sinLambda
    const t2 = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda
    sinSigma = Math.hypot(t1, t2)
    if (sinSigma === 0) {
      return { distanceMeters: 0, initialBearingDeg: 0, method: 'vincenty_ellipsoid' }
    }
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda
    sigma = Math.atan2(sinSigma, cosSigma)
    sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma
    cosSqAlpha = 1 - sinAlpha * sinAlpha
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0
    const C = (MARS_FLATTENING / 16) * cosSqAlpha * (4 + MARS_FLATTENING * (4 - 3 * cosSqAlpha))
    lambdaPrev = lambda
    lambda =
      L +
      (1 - C) *
        MARS_FLATTENING *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)))
    if (Math.abs(lambda - lambdaPrev) <= 1e-12) break
    iterations += 1
  }

  if (iterations >= 100) {
    // Near-antipodal fallback on Mars mean radius
    const dPhi = phi2 - phi1
    const sinHalfDPhi = Math.sin(dPhi / 2)
    const sinHalfDL = Math.sin(L / 2)
    const h = sinHalfDPhi * sinHalfDPhi + Math.cos(phi1) * Math.cos(phi2) * sinHalfDL * sinHalfDL
    const centralAngle = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
    const y = Math.sin(L) * Math.cos(phi2)
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(L)
    const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360
    return {
      distanceMeters: MARS_MEAN_RADIUS_M * centralAngle,
      initialBearingDeg: bearing,
      method: 'spherical_fallback',
    }
  }

  const uSq =
    (cosSqAlpha * (MARS_EQUATORIAL_RADIUS_M * MARS_EQUATORIAL_RADIUS_M - MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M)) /
    (MARS_POLAR_RADIUS_M * MARS_POLAR_RADIUS_M)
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
  return {
    distanceMeters,
    initialBearingDeg: (toDeg(fwdAz) + 360) % 360,
    method: 'vincenty_ellipsoid',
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
