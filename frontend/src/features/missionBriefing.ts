import type { MarsRegionConfig, MarsRegionId, RegionDtmRef, ScienceTarget } from '../shared/marsRegions'
import {
  isVerifiedGeographicCoord,
  marsGeodesicSolveVerified,
  type AnyTypedMarsCoord,
} from '../shared/planetaryMath.ts'
import {
  EVIDENCE_CATEGORY_LABELS,
  type EvidenceCategory,
  type ScientificEvidenceRecord,
} from '../shared/scientificEvidence.ts'
import {
  resolveEnvironmentalProvenance,
  type EnvironmentalProvenanceClass,
} from '../shared/environmentalProvenance.ts'

export interface ResolvedBriefingEnvironmentalProvenance {
  parameter: string
  legacyClassification: string
  provenanceClass: EnvironmentalProvenanceClass
  provenanceLabel: string
  canonicalEvidenceCategory: EvidenceCategory | null
  canonicalEvidenceLabel: string | null
  rationale: string
}
import { formatSolCurveBriefingLines } from './solCurveFormatting.ts'
import {
  buildTargetEvidenceRecord,
  computeTargetDistanceOutcome,
  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
  TARGET_CATEGORY_LABELS,
  type TargetDistanceOutcome,
  type TypedTargetLike,
  type TypedWaypointLike,
} from './scienceTargetIntelligence.ts'
import {
  computeCanonicalWaypointKey,
  evaluateRouteEvalEligibility,
  formatEffortStatusLabel,
  formatLegCoverageBreakdown,
  formatLegDtmLabel,
  formatMeasuredEffortDisplay,
  formatStacCandidateStatLine,
  getDistinctEvaluationDtms,
  type DistinctRouteDtm,
} from './missionState.ts'
import type {
  ElevationProfile,
  GeologyIdentifyResult,
  LegEvaluation,
  MarsEphemerisResult,
  MarsSolCurveResult,
  RouteEvaluationResult,
  TerrainWindowAnalysis,
} from './terrainApi'

export const MISSION_BRIEFING_SCHEMA_VERSION = 'marsight-mission-briefing/1.0' as const

export const SIM3292_SAFETY_DISCLAIMER =
  'Geological mapping provides regional scientific context. It is not a local-scale terrain hazard assessment or a guarantee of surface safety.'

export const SELECTION_POLICY_NOTE =
  '95% whole-route HiRISE coherence and 75% per-leg HiRISE/CTX fallback thresholds are deterministic software selection policies, NOT scientific accuracy guarantees. Automatic remote sampling is capped at 2 distinct COGs per route. STAC footprint intersection measures polygon overlap only and does not guarantee valid (non-NoData) elevation pixels.'

export const EXPLICITLY_UNAVAILABLE_CAPABILITIES: readonly string[] = [
  'Live Mars weather telemetry (temperature, pressure, wind)',
  'Live dust-storm and atmospheric opacity telemetry',
  'Live surface radiation telemetry (GCR / SEP alerts)',
  'Live rover positioning and in-situ navigation-camera meshes',
  'CRISM mineralogical spectral cubes',
  'Earth–Mars distance and one-way communication light time (not computed by Mars24)',
  'Sub-pixel boulder abundance and regolith bearing-strength measurements',
]

export type EvidenceSourceStatus = 'available' | 'partial' | 'unavailable' | 'error' | 'stale'

export interface EvidenceCompletenessEntry {
  id:
    | 'route_evaluation'
    | 'geology_sim3292'
    | 'mars24_ephemeris'
    | 'terrain_window'
    | 'elevation_profile'
    | 'regional_climatology'
    | 'eva_assumptions'
  label: string
  status: EvidenceSourceStatus
  evidence_category: EvidenceCategory
  source: string
  timestamp: string | null
  summary: string
  note: string | null
}

export interface BriefingWaypoint {
  id?: string | null
  label: string
  latDeg: number
  lonDeg: number
  targetId?: string | null
  latitudeType?: 'planetocentric' | 'planetodetic' | 'unknown' | null
  coordinate?: AnyTypedMarsCoord | null
}

export interface EvaBriefingAssumptions {
  speedKmh: number
  shiftHours: number
  reservePct: number
  slopeConcernDeg: number
  distanceKm?: number
  rawHours?: number
  effectiveHours?: number
  solsRequired?: number
}

export interface UnifiedMissionContextInput {
  region: MarsRegionConfig
  waypoints: BriefingWaypoint[]
  selectedScienceTarget?: ScienceTarget | null
  routeEvaluation: RouteEvaluationResult | null
  routeEvaluationError?: string | null
  routeEvaluationRegionId?: string | null
  routeEvaluationWaypointKey?: string | null
  routeEvaluationDtmKey?: string | null
  activeDtmKey?: string | null
  geologyResult: GeologyIdentifyResult | null
  geologyError?: string | null
  geologyRegionId?: MarsRegionId | null
  geologyCoord?: { latDeg: number; lonDeg: number } | null
  ephemResult: MarsEphemerisResult | null
  ephemError?: string | null
  ephemRegionId?: MarsRegionId | null
  solCurve?: MarsSolCurveResult | null
  solCurveError?: string | null
  solCurveRegionId?: MarsRegionId | null
  solCurveTargetId?: string | null
  solCurveStale?: boolean
  latestTerrainWindow?: TerrainWindowAnalysis | null
  latestProfile?: ElevationProfile | null
  selectedDtm?: RegionDtmRef | null
  evaAssumptions?: EvaBriefingAssumptions | null
  apiStatus?: {
    phase: string
    targetApiBase: string
    claudeEnabled: boolean
  }
  generatedAt?: string
}

export interface UnifiedRouteEvidenceSummary {
  status: EvidenceSourceStatus
  route_name: string
  overall_classification: RouteEvaluationResult['overall_classification']
  distinct_dtms: DistinctRouteDtm[]
  total_distance_m: number
  sampled_valid_coverage_fraction: number
  valid_samples: number | null
  requested_samples: number | null
  nodata_samples: number | null
  out_of_coverage_samples: number | null
  route_totals_comparable: boolean | null
  non_comparable_reason: string | null
  elevation_gain_m: number | null
  elevation_loss_m: number | null
  mean_slope_deg: number | null
  max_slope_deg: number | null
  effort_status: RouteEvaluationResult['effort_status'] | null
  measured_terrain_effort_index: number | null
  slope_impedance_multiplier: number | null
  legs: LegEvaluation[]
  dataset_transitions: NonNullable<RouteEvaluationResult['dataset_transitions']>
  stac_candidate_stats: NonNullable<RouteEvaluationResult['stac_candidate_stats']>
  dtm_cap_skipped_candidates: string[]
  selection_policy_note: string
  limitations: string[]
  processed_at: string
}

export interface UnifiedGeologySummary {
  status: EvidenceSourceStatus
  found: boolean
  lon_deg: number
  lat_deg: number
  unit_code: string | null
  unit_description: string | null
  unit_age_note: string
  spherical_area_km2: number | null
  source_scale: string
  citation: string
  source_url: string
  crs_queried: string
  retrieved_at: string
  evidence_basis: EvidenceCategory
  limitations: string[]
  disclaimer: string
}

export interface UnifiedEphemerisSummary {
  status: EvidenceSourceStatus
  algorithm: string
  evidence_basis: EvidenceCategory
  timestamp_utc: string
  ls_deg: number
  season_label: string
  msd: number
  sol_number: number
  mst_hms: string
  lmst_hms: string
  ltst_hms: string
  solar_declination_deg: number
  subsolar_lat_deg: number
  subsolar_lon_east_deg: number
  subsolar_lon_west_deg: number
  longitude_input_east_deg: number
  longitude_input_west_deg: number
  latitude_input_deg: number | null
  solar_elevation_deg: number | null
  solar_zenith_deg: number | null
  solar_azimuth_deg: number | null
  coordinate_convention: string
  timestamp_assumption: string
  accuracy_note: string
  earth_mars_distance_status: MarsEphemerisResult['earth_mars_distance_status']
  earth_mars_light_time_status: MarsEphemerisResult['earth_mars_light_time_status']
  disclaimer: string
}

export interface UnifiedMissionContext {
  schema_version: typeof MISSION_BRIEFING_SCHEMA_VERSION
  generated_at: string
  api_status: {
    phase: string
    target_api_base: string
    claude_enabled: boolean
  }
  region: {
    id: MarsRegionId
    name: string
    short_name: string
    role: MarsRegionConfig['role']
    extent_label: string
    crs_reference: string
    primary_dtm_id: string
    primary_dtm_vertical_reference: string
    missing_data_summary: string[]
  }
  selected_targets: Array<{
    id: string
    name: string
    observation_status: string
    lat_deg: number
    lon_deg: number
    scientific_objective: string
    provenance_note: string
  }>
  selected_science_target: {
    id: string
    name: string
    region_id: MarsRegionId
    observation_status: string
    target_category: string
    evidence_category: EvidenceCategory
    lat_deg: number
    lon_deg: number
    in_active_route: boolean | null
    distance_to_route_m: number | null
    distance_status: TargetDistanceOutcome['status']
    distance_unavailable_reason: string | null
    observed_facts: string[]
    literature_claims: string[]
    external_references: Array<{ label: string; url: string }>
    limitations: string[]
    missing_data_state: string
    date_verified: boolean
  } | null
  nearby_reference_targets: Array<{
    id: string
    name: string
    observation_status: string
    target_category: string
    evidence_category: EvidenceCategory
    lat_deg: number
    lon_deg: number
    distance_to_route_m: number | null
    nearest_waypoint_label: string | null
    distance_status: TargetDistanceOutcome['status']
    distance_unavailable_reason: string | null
  }>
  route_waypoint_signature: string
  waypoints: Array<{ label: string; lat_deg: number; lon_deg: number; target_id: string | null }>
  geodesic_summary: {
    status: TargetDistanceOutcome['status']
    unavailable_reason: string | null
    total_distance_m: number | null
    direct_distance_m: number | null
    tortuosity_ratio: number | null
    leg_count: number
  }
  route_evidence: UnifiedRouteEvidenceSummary | null
  geology_context: UnifiedGeologySummary | null
  solar_ephemeris: UnifiedEphemerisSummary | null
  sol_curve: MarsSolCurveResult | null
  sol_curve_status: EvidenceSourceStatus
  evidence_completeness: EvidenceCompletenessEntry[]
  unavailable_capabilities: string[]
  scientific_records: ScientificEvidenceRecord[]
  selected_dtm: RegionDtmRef | null
  latest_terrain_window: TerrainWindowAnalysis | null
  latest_profile: ElevationProfile | null
  eva_assumptions: EvaBriefingAssumptions | null
  raw_route_evaluation: RouteEvaluationResult | null
  raw_geology_result: GeologyIdentifyResult | null
  raw_ephem_result: MarsEphemerisResult | null
  raw_sol_curve: MarsSolCurveResult | null
}

export { computeCanonicalWaypointKey as computeWaypointKey }

function formatDistanceMeters(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`
  return `${meters.toFixed(0)} m`
}

function isRouteEvalStale(input: UnifiedMissionContextInput, currentKey: string): boolean {
  if (!input.routeEvaluation) return false
  if (!input.routeEvaluationRegionId || input.routeEvaluationRegionId !== input.region.id) return true
  if (!input.routeEvaluationWaypointKey || input.routeEvaluationWaypointKey !== currentKey) return true
  if (input.activeDtmKey != null && (!input.routeEvaluationDtmKey || input.routeEvaluationDtmKey !== input.activeDtmKey)) {
    return true
  }
  return false
}

function isGeologyStale(input: UnifiedMissionContextInput): boolean {
  if (!input.geologyResult) return false
  if (input.geologyRegionId && input.geologyRegionId !== input.region.id) return true
  if (input.geologyCoord) {
    const dLat = Math.abs(input.geologyResult.lat_deg - input.geologyCoord.latDeg)
    const dLon = Math.abs(input.geologyResult.lon_deg - input.geologyCoord.lonDeg)
    if (dLat > 0.002 || dLon > 0.002) return true
  }
  return false
}

function isEphemerisStale(input: UnifiedMissionContextInput): boolean {
  if (!input.ephemResult) return false
  if (input.ephemRegionId && input.ephemRegionId !== input.region.id) return true
  return false
}

function dedupeScientificRecords(records: ScientificEvidenceRecord[]): ScientificEvidenceRecord[] {
  const seen = new Set<string>()
  const out: ScientificEvidenceRecord[] = []
  for (const rec of records) {
    const key = `${rec.category}|${rec.source}|${rec.product_or_collection_id ?? ''}|${rec.date_value ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(rec)
  }
  return out
}

function computeVerifiedGeodesicSummary(
  waypoints: ReadonlyArray<BriefingWaypoint>,
): UnifiedMissionContext['geodesic_summary'] {
  if (waypoints.length < 2) {
    return {
      status: 'unavailable_no_waypoints',
      unavailable_reason: 'Add ≥2 waypoints to calculate geodesic legs.',
      total_distance_m: null,
      direct_distance_m: null,
      tortuosity_ratio: null,
      leg_count: 0,
    }
  }
  const verifiedCoords = waypoints.map((w) => w.coordinate)
  if (!verifiedCoords.every((c) => isVerifiedGeographicCoord(c))) {
    return {
      status: 'unavailable_unverified_convention',
      unavailable_reason: DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
      total_distance_m: null,
      direct_distance_m: null,
      tortuosity_ratio: null,
      leg_count: 0,
    }
  }
  let totalDistanceMeters = 0
  for (let i = 0; i < verifiedCoords.length - 1; i += 1) {
    totalDistanceMeters += marsGeodesicSolveVerified(verifiedCoords[i], verifiedCoords[i + 1]).distanceMeters
  }
  const directDistanceMeters = marsGeodesicSolveVerified(
    verifiedCoords[0],
    verifiedCoords[verifiedCoords.length - 1],
  ).distanceMeters
  const tortuosityRatio = directDistanceMeters > 0 ? totalDistanceMeters / directDistanceMeters : null
  return {
    status: 'ok',
    unavailable_reason: null,
    total_distance_m: totalDistanceMeters,
    direct_distance_m: directDistanceMeters,
    tortuosity_ratio: tortuosityRatio,
    leg_count: verifiedCoords.length - 1,
  }
}

export function buildUnifiedMissionContext(input: UnifiedMissionContextInput): UnifiedMissionContext {
  const generatedAt = input.generatedAt ?? new Date().toISOString()
  const waypointKey = computeCanonicalWaypointKey(input.waypoints)
  const geodesicSummary = computeVerifiedGeodesicSummary(input.waypoints)
  const selectedIds = new Set(input.waypoints.map((w) => w.targetId).filter(Boolean))
  const selectedTargets = input.region.scienceTargets
    .filter((t) => selectedIds.has(t.id))
    .map((t) => ({
      id: t.id,
      name: t.name,
      observation_status: t.observationStatus,
      lat_deg: t.latDeg,
      lon_deg: t.lonDeg,
      scientific_objective: t.scientificObjective,
      provenance_note: t.provenanceNote,
    }))

  const activeSelectedTarget =
    input.selectedScienceTarget && input.selectedScienceTarget.regionId === input.region.id
      ? input.selectedScienceTarget
      : null

  const resolveBriefingTargetOutcome = (target: ScienceTarget): TargetDistanceOutcome =>
    computeTargetDistanceOutcome(
      target as unknown as TypedTargetLike,
      input.waypoints as unknown as ReadonlyArray<TypedWaypointLike>,
    )

  const selectedTargetOutcome = activeSelectedTarget ? resolveBriefingTargetOutcome(activeSelectedTarget) : null

  const selectedScienceTargetSummary = activeSelectedTarget && selectedTargetOutcome
    ? {
        id: activeSelectedTarget.id,
        name: activeSelectedTarget.name,
        region_id: activeSelectedTarget.regionId,
        observation_status: activeSelectedTarget.observationStatus,
        target_category: TARGET_CATEGORY_LABELS[activeSelectedTarget.evidence.targetCategory],
        evidence_category: activeSelectedTarget.evidence.evidenceCategory,
        lat_deg: activeSelectedTarget.latDeg,
        lon_deg: activeSelectedTarget.lonDeg,
        in_active_route: selectedTargetOutcome.status === 'ok' ? selectedTargetOutcome.result.inActiveRoute : null,
        distance_to_route_m:
          selectedTargetOutcome.status === 'ok' ? selectedTargetOutcome.result.distanceToRouteMeters : null,
        distance_status: selectedTargetOutcome.status,
        distance_unavailable_reason: selectedTargetOutcome.status === 'ok' ? null : selectedTargetOutcome.reason,
        observed_facts: [...activeSelectedTarget.evidence.observedFacts],
        literature_claims: [...activeSelectedTarget.evidence.literatureClaims],
        external_references: activeSelectedTarget.evidence.externalReferences.map((r) => ({
          label: r.label,
          url: r.url,
        })),
        limitations: [...activeSelectedTarget.evidence.limitations],
        missing_data_state: activeSelectedTarget.evidence.missingDataState,
        date_verified: activeSelectedTarget.evidence.dateVerified,
      }
    : null

  const nearbyReferenceTargets = input.region.scienceTargets
    .filter((t) => !selectedIds.has(t.id))
    .map((t) => {
      const outcome = resolveBriefingTargetOutcome(t)
      return {
        id: t.id,
        name: t.name,
        observation_status: t.observationStatus,
        target_category: TARGET_CATEGORY_LABELS[t.evidence.targetCategory],
        evidence_category: t.evidence.evidenceCategory,
        lat_deg: t.latDeg,
        lon_deg: t.lonDeg,
        distance_to_route_m: outcome.status === 'ok' ? outcome.result.distanceToRouteMeters : null,
        nearest_waypoint_label: outcome.status === 'ok' ? outcome.result.nearestWaypoint.label : null,
        distance_status: outcome.status,
        distance_unavailable_reason: outcome.status === 'ok' ? null : outcome.reason,
      }
    })

  const routeStale = isRouteEvalStale(input, waypointKey)
  const geoStale = isGeologyStale(input)
  const ephemStale = isEphemerisStale(input)
  const solCurveStale = Boolean(
    input.solCurve &&
      (input.solCurveStale ||
        (input.solCurveRegionId && input.solCurveRegionId !== input.region.id) ||
        (input.solCurveTargetId && input.solCurveTargetId !== activeSelectedTarget?.id)),
  )
  const solCurveStatus: EvidenceSourceStatus = input.solCurve
    ? solCurveStale
      ? 'stale'
      : 'available'
    : input.solCurveError
      ? 'error'
      : 'unavailable'

  // Route evaluation summary (preserve exact backend values; never coerce null -> 0)
  let routeEvidence: UnifiedRouteEvidenceSummary | null = null
  let routeStatus: EvidenceSourceStatus = input.routeEvaluationError ? 'error' : 'unavailable'
  let routeCategory: EvidenceCategory = 'unavailable'
  if (input.routeEvaluation) {
    const ev = input.routeEvaluation
    const distinct = getDistinctEvaluationDtms(ev)
    const measured = ev.cost_breakdown.measured_terrain
    const derived = ev.cost_breakdown.derived_terrain
    const validSamples = typeof measured.valid_samples === 'number' ? measured.valid_samples : null
    const requestedSamples = typeof measured.requested_samples === 'number' ? measured.requested_samples : null
    const hasTruncated = (ev.stac_candidate_stats ?? []).some((s) => s.truncated)
    const hasGaps =
      ev.coverage_fraction < 0.999 ||
      ev.route_totals_comparable === false ||
      (ev.dtm_cap_skipped_candidates ?? []).length > 0 ||
      hasTruncated
    routeStatus = routeStale
      ? 'stale'
      : validSamples === 0
        ? 'unavailable'
        : hasGaps
          ? 'partial'
          : 'available'
    routeCategory = ev.evidence_basis ?? (validSamples === 0 ? 'unavailable' : 'derived_terrain_measurement')
    routeEvidence = {
      status: routeStatus,
      route_name: ev.route_name,
      overall_classification: ev.overall_classification,
      distinct_dtms: distinct,
      total_distance_m: ev.total_distance_m,
      sampled_valid_coverage_fraction: ev.coverage_fraction,
      valid_samples: validSamples,
      requested_samples: requestedSamples,
      nodata_samples: typeof measured.nodata_samples === 'number' ? measured.nodata_samples : null,
      out_of_coverage_samples:
        typeof measured.out_of_coverage_samples === 'number' ? measured.out_of_coverage_samples : null,
      route_totals_comparable: ev.route_totals_comparable ?? null,
      non_comparable_reason: ev.non_comparable_reason ?? null,
      elevation_gain_m: measured.elevation_gain_m ?? null,
      elevation_loss_m: measured.elevation_loss_m ?? null,
      mean_slope_deg: measured.mean_slope_deg ?? null,
      max_slope_deg: measured.max_slope_deg ?? null,
      effort_status: ev.effort_status ?? null,
      measured_terrain_effort_index: ev.measured_terrain_effort_index ?? null,
      slope_impedance_multiplier: derived.slope_impedance_multiplier ?? null,
      legs: ev.legs,
      dataset_transitions: ev.dataset_transitions ?? [],
      stac_candidate_stats: ev.stac_candidate_stats ?? [],
      dtm_cap_skipped_candidates: ev.dtm_cap_skipped_candidates ?? [],
      selection_policy_note: SELECTION_POLICY_NOTE,
      limitations: ev.limitations,
      processed_at: ev.processed_at,
    }
  }

  // Geology context (SIM 3292 — never invent age or local hazard classification)
  let geologyContext: UnifiedGeologySummary | null = null
  let geoStatus: EvidenceSourceStatus = input.geologyError ? 'error' : 'unavailable'
  let geoCategory: EvidenceCategory = 'unavailable'
  if (input.geologyResult) {
    const g = input.geologyResult
    geoStatus = geoStale ? 'stale' : g.found && g.unit_code ? 'available' : 'unavailable'
    geoCategory = g.evidence_basis
    geologyContext = {
      status: geoStatus,
      found: g.found,
      lon_deg: g.lon_deg,
      lat_deg: g.lat_deg,
      unit_code: g.unit_code,
      unit_description: g.unit_description,
      unit_age_note:
        'Era/period prefix is encoded in the SIM 3292 unit code (e.g. N/H/A); no separate parsed age field is returned by /api/v1/geology/identify.',
      spherical_area_km2: g.spherical_area_km2,
      source_scale: g.source_scale,
      citation: g.citation,
      source_url: g.source_url,
      crs_queried: g.crs_queried,
      retrieved_at: g.retrieved_at,
      evidence_basis: g.evidence_basis,
      limitations: g.limitations,
      disclaimer: SIM3292_SAFETY_DISCLAIMER,
    }
  }

  // Mars24 solar & seasonal ephemeris (deterministic calculation, not live weather)
  let solarEphemeris: UnifiedEphemerisSummary | null = null
  let ephemStatus: EvidenceSourceStatus = input.ephemError ? 'error' : 'unavailable'
  let ephemCategory: EvidenceCategory = 'unavailable'
  if (input.ephemResult) {
    const e = input.ephemResult
    ephemStatus = ephemStale ? 'stale' : 'available'
    ephemCategory = e.evidence_basis
    solarEphemeris = {
      status: ephemStatus,
      algorithm: e.algorithm,
      evidence_basis: e.evidence_basis,
      timestamp_utc: e.timestamp_utc,
      ls_deg: e.ls_deg,
      season_label: e.season_label,
      msd: e.msd,
      sol_number: e.sol_number,
      mst_hms: e.mst_hms,
      lmst_hms: e.lmst_hms,
      ltst_hms: e.ltst_hms,
      solar_declination_deg: e.solar_declination_deg,
      subsolar_lat_deg: e.subsolar_lat_deg,
      subsolar_lon_east_deg: e.subsolar_lon_east_deg,
      subsolar_lon_west_deg: e.subsolar_lon_west_deg,
      longitude_input_east_deg: e.longitude_input_east_deg,
      longitude_input_west_deg: e.longitude_input_west_deg,
      latitude_input_deg: e.latitude_input_deg,
      solar_elevation_deg: e.solar_elevation_deg,
      solar_zenith_deg: e.solar_zenith_deg,
      solar_azimuth_deg: e.solar_azimuth_deg,
      coordinate_convention: e.coordinate_convention,
      timestamp_assumption: e.timestamp_assumption,
      accuracy_note: e.accuracy_note,
      earth_mars_distance_status: e.earth_mars_distance_status,
      earth_mars_light_time_status: e.earth_mars_light_time_status,
      disclaimer:
        'Deterministic NASA GISS Mars24 solar geometry calculation — NOT live Mars weather, atmospheric visibility, surface temperature, or operational safety telemetry. Earth–Mars distance and one-way light time are unavailable (not computed).',
    }
  }

  // Terrain Explorer window & profile status
  const winItemId = input.latestTerrainWindow?.item_id ?? input.latestTerrainWindow?.product?.item_id ?? null
  const winStatus: EvidenceSourceStatus = input.latestTerrainWindow
    ? input.latestTerrainWindow.nodata_pixels > 0
      ? 'partial'
      : 'available'
    : 'unavailable'
  const profValid = input.latestProfile?.samples.filter((s) => s.elevation !== null).length ?? 0
  const profTotal = input.latestProfile?.samples.length ?? 0
  const profStatus: EvidenceSourceStatus = input.latestProfile
    ? profValid === 0
      ? 'unavailable'
      : profValid < profTotal
        ? 'partial'
        : 'available'
    : 'unavailable'

  const completeness: EvidenceCompletenessEntry[] = [
    {
      id: 'route_evaluation',
      label: 'Route & DTM Terrain Evaluation',
      status: routeStatus,
      evidence_category: routeCategory,
      source: routeEvidence
        ? routeEvidence.distinct_dtms.length > 1
          ? `Multiple DTMs (${routeEvidence.distinct_dtms.length})`
          : routeEvidence.distinct_dtms[0]?.item_id ?? 'USGS STAC DTM evaluation'
        : 'USGS STAC / remote COG',
      timestamp: routeEvidence?.processed_at ?? null,
      summary: routeEvidence
        ? `${routeEvidence.overall_classification} · Sampled valid ${(routeEvidence.sampled_valid_coverage_fraction * 100).toFixed(1)}% (${routeEvidence.valid_samples ?? 0}/${routeEvidence.requested_samples ?? 0})`
        : input.routeEvaluationError ?? 'Not evaluated yet for the active route.',
      note: routeStale
        ? 'Stale: route waypoints or region changed after evaluation.'
        : routeEvidence?.route_totals_comparable === false
          ? 'Cross-DTM route-level totals unavailable; inspect per-leg metrics.'
          : null,
    },
    {
      id: 'geology_sim3292',
      label: 'Geological Context (USGS SIM 3292)',
      status: geoStatus,
      evidence_category: geoCategory,
      source: 'USGS SIM 3292 (1:20,000,000)',
      timestamp: geologyContext?.retrieved_at ?? null,
      summary: geologyContext
        ? geologyContext.found && geologyContext.unit_code
          ? `${geologyContext.unit_code}${geologyContext.unit_description ? ` — ${geologyContext.unit_description}` : ''}`
          : 'No SIM 3292 polygon returned at queried coordinate.'
        : input.geologyError ?? 'Not queried yet (missing result does not imply absence of geologic hazard).',
      note: geoStale
        ? 'Stale: selected coordinate or region changed after query.'
        : 'Regional mapping context only; not a local hazard assessment.',
    },
    {
      id: 'mars24_ephemeris',
      label: 'Solar & Seasonal Context (Mars24)',
      status: ephemStatus,
      evidence_category: ephemCategory,
      source: 'NASA GISS Mars24 AM2000 (2015-rev)',
      timestamp: solarEphemeris?.timestamp_utc ?? null,
      summary: solarEphemeris
        ? `Ls ${solarEphemeris.ls_deg.toFixed(3)}° · ${solarEphemeris.season_label} · Sol ${solarEphemeris.sol_number} · LTST ${solarEphemeris.ltst_hms}`
        : input.ephemError ?? 'Not computed yet for the active region.',
      note: ephemStale
        ? 'Stale: region changed after ephemeris calculation.'
        : 'Deterministic calculation; NOT live weather or light-time telemetry.',
    },
    {
      id: 'terrain_window',
      label: 'Terrain Explorer Window',
      status: winStatus,
      evidence_category: input.latestTerrainWindow ? 'derived_terrain_measurement' : 'unavailable',
      source: winItemId ?? 'USGS remote COG window',
      timestamp: input.latestTerrainWindow?.provenance?.processed_at ?? null,
      summary: input.latestTerrainWindow
        ? `${input.latestTerrainWindow.valid_pixels} valid px (${input.latestTerrainWindow.nodata_pixels} NoData) · max slope ${input.latestTerrainWindow.slope_distribution?.max_slope_deg?.toFixed(2) ?? 'N/A'}°`
        : 'No terrain window sampled in this session.',
      note: null,
    },
    {
      id: 'elevation_profile',
      label: 'Terrain Explorer Profile',
      status: profStatus,
      evidence_category: input.latestProfile ? 'measured_terrain_product' : 'unavailable',
      source: input.latestProfile?.item_id ?? input.latestProfile?.product?.item_id ?? 'USGS remote COG profile',
      timestamp: input.latestProfile?.provenance?.processed_at ?? null,
      summary: input.latestProfile
        ? `${profValid}/${profTotal} valid elevation samples`
        : 'No elevation transect sampled in this session.',
      note: null,
    },
    {
      id: 'regional_climatology',
      label: 'Regional Environmental Context',
      status: 'available',
      evidence_category: 'climatological_range',
      source: `Static published profile (${input.region.shortName})`,
      timestamp: null,
      summary: `${input.region.environmentProfile.factors.length} documented reference/climatological/assumption items`,
      note: 'Published static reference ranges — NOT live Mars sensor feeds.',
    },
    {
      id: 'eva_assumptions',
      label: 'EVA Timing & Reserve Parameters',
      status: input.evaAssumptions ? 'available' : 'unavailable',
      evidence_category: input.evaAssumptions ? 'engineering_assumption' : 'unavailable',
      source: 'User-configured mission planning parameters',
      timestamp: null,
      summary: input.evaAssumptions
        ? `${input.evaAssumptions.speedKmh} km/h · ${input.evaAssumptions.shiftHours} h/sol · ${input.evaAssumptions.reservePct}% reserve`
        : 'No active EVA timing configuration supplied.',
      note: 'Illustrative assumptions only; never certifies crew safety or physiology.',
    },
  ]

  const records: ScientificEvidenceRecord[] = []
  if (input.routeEvaluation?.scientific_records) {
    records.push(...input.routeEvaluation.scientific_records)
  }
  if (input.geologyResult?.provenance) {
    records.push(input.geologyResult.provenance)
  }
  if (input.ephemResult?.provenance) {
    records.push(input.ephemResult.provenance)
  }
  if (input.solCurve?.provenance) {
    records.push(input.solCurve.provenance)
  }

  if (activeSelectedTarget) {
    records.push(buildTargetEvidenceRecord(activeSelectedTarget, input.region.name))
  }

  // Single authoritative fail-closed rule: never trust caller-injected EVA distance/duration fields
  // and never short-circuit on `geodesicSummary.status === 'ok'` alone.
  const evaEligible =
    !routeStale &&
    evaluateRouteEvalEligibility({
      routeEvaluation: input.routeEvaluation,
      evalMeta: {
        regionId: input.routeEvaluationRegionId ?? undefined,
        dtmKey: input.routeEvaluationDtmKey ?? undefined,
        waypointKey: input.routeEvaluationWaypointKey ?? undefined,
      },
      regionId: input.region.id,
      dtmKey: input.activeDtmKey,
      waypointKey,
    })

  let sanitizedEvaAssumptions: EvaBriefingAssumptions | null = null
  if (input.evaAssumptions) {
    const speedKmh = Math.max(0.1, Math.min(20, Number(input.evaAssumptions.speedKmh) || 1.8))
    const shiftHours = Math.max(0.5, Math.min(16, Number(input.evaAssumptions.shiftHours) || 6.0))
    const reservePct = Math.max(0, Math.min(80, Number(input.evaAssumptions.reservePct) || 25))
    const slopeConcernDeg = Number(input.evaAssumptions.slopeConcernDeg) || 15
    if (evaEligible && input.routeEvaluation) {
      const distanceKm = input.routeEvaluation.total_distance_m / 1000
      const rawHours = distanceKm / speedKmh
      const effectiveHours = input.routeEvaluation.estimated_eva.with_contingency_h
      const solsRequired = Math.max(1, Math.ceil(effectiveHours / shiftHours))
      sanitizedEvaAssumptions = {
        speedKmh,
        shiftHours,
        reservePct,
        slopeConcernDeg,
        distanceKm,
        rawHours,
        effectiveHours,
        solsRequired,
      }
    } else {
      sanitizedEvaAssumptions = {
        speedKmh,
        shiftHours,
        reservePct,
        slopeConcernDeg,
      }
    }
  }

  return {
    schema_version: MISSION_BRIEFING_SCHEMA_VERSION,
    generated_at: generatedAt,
    api_status: {
      phase: input.apiStatus?.phase ?? 'unknown',
      target_api_base: input.apiStatus?.targetApiBase ?? '',
      claude_enabled: Boolean(input.apiStatus?.claudeEnabled),
    },
    region: {
      id: input.region.id,
      name: input.region.name,
      short_name: input.region.shortName,
      role: input.region.role,
      extent_label: input.region.extentLabel,
      crs_reference: input.region.crsReference,
      primary_dtm_id: input.region.primaryDtm.itemId,
      primary_dtm_vertical_reference: input.region.primaryDtm.verticalReference,
      missing_data_summary: [...input.region.missingDataSummary],
    },
    selected_targets: selectedTargets,
    selected_science_target: selectedScienceTargetSummary,
    nearby_reference_targets: nearbyReferenceTargets,
    route_waypoint_signature: waypointKey,
    waypoints: input.waypoints.map((w) => ({
      label: w.label,
      lat_deg: w.latDeg,
      lon_deg: w.lonDeg,
      target_id: w.targetId ?? null,
    })),
    geodesic_summary: geodesicSummary,
    route_evidence: routeEvidence,
    geology_context: geologyContext,
    solar_ephemeris: solarEphemeris,
    sol_curve: input.solCurve ?? null,
    sol_curve_status: solCurveStatus,
    evidence_completeness: completeness,
    unavailable_capabilities: [...EXPLICITLY_UNAVAILABLE_CAPABILITIES],
    scientific_records: dedupeScientificRecords(records),
    selected_dtm: input.selectedDtm ?? null,
    latest_terrain_window: input.latestTerrainWindow ?? null,
    latest_profile: input.latestProfile ?? null,
    eva_assumptions: sanitizedEvaAssumptions,
    raw_route_evaluation: input.routeEvaluation,
    raw_geology_result: input.geologyResult,
    raw_ephem_result: input.ephemResult,
    raw_sol_curve: input.solCurve ?? null,
  }
}

export function formatMissionBriefingMarkdown(
  ctx: UnifiedMissionContext,
  options?: {
    coverageSummaryLine?: string
    selectedDtmLine?: string
    environmentFactors?: MarsRegionConfig['environmentProfile']['factors']
    environmentProfile?: MarsRegionConfig['environmentProfile']
  },
): string {
  const re = ctx.route_evidence
  const dtmAnalyzedLine = !re
    ? 'None (Not evaluated)'
    : re.distinct_dtms.length > 1
      ? `Multiple DTMs (${re.distinct_dtms.length}): ${re.distinct_dtms.map((d) => `${d.item_id} (${d.collection}, legs ${d.legs.join(',')})`).join('; ')}`
      : re.distinct_dtms[0]
        ? `${re.distinct_dtms[0].item_id} (${re.distinct_dtms[0].collection}, effective posting ~${re.distinct_dtms[0].resolution_m ?? 'unknown'} m)`
        : 'None (Not evaluated)'

  const lines: string[] = [
    '# MARSIGHT MISSION PLANNING BRIEFING (DETERMINISTIC · EXPERIMENTAL)',
    `Schema: ${ctx.schema_version}`,
    `Briefing Generated (UTC): ${ctx.generated_at}`,
    `Region: ${ctx.region.name} (${ctx.region.role})`,
    `Extent: ${ctx.region.extent_label}`,
    `CRS & Datum Reference: ${ctx.region.crs_reference}`,
    `API Status: ${ctx.api_status.phase.toUpperCase()} (${ctx.api_status.target_api_base || 'unspecified'}) · Claude AI: ${ctx.api_status.claude_enabled ? 'ENABLED' : 'DISABLED'}`,
    '',
    '## 1. Selected Science Targets & Objectives',
    '### Active Route Targets (explicitly linked to waypoints)',
    ctx.selected_targets.length > 0
      ? ctx.selected_targets
          .map(
            (t) =>
              `- **${t.name}** [${t.observation_status}] (${t.lat_deg.toFixed(4)}°, ${t.lon_deg.toFixed(4)}°): ${t.scientific_objective} (Source: ${t.provenance_note})`,
          )
          .join('\n')
      : '- No named region science targets added to active Marswalk yet.',
    '',
    '### Selected Science Target (Inspector Focus — Not an active waypoint unless listed above)',
    ctx.selected_science_target
      ? [
          `- **${ctx.selected_science_target.name}** [${ctx.selected_science_target.observation_status} · ${EVIDENCE_CATEGORY_LABELS[ctx.selected_science_target.evidence_category]}] (${ctx.selected_science_target.lat_deg.toFixed(4)}°, ${ctx.selected_science_target.lon_deg.toFixed(4)}°)`,
          `  * Status vs Route: ${
            ctx.selected_science_target.in_active_route === true
              ? 'Linked to active route'
              : ctx.selected_science_target.in_active_route === false
                ? `Reference only (NOT a waypoint)${ctx.selected_science_target.distance_to_route_m != null ? ` · ${formatDistanceMeters(ctx.selected_science_target.distance_to_route_m)} from route` : ''}`
                : ctx.selected_science_target.distance_unavailable_reason ?? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG
          }`,
          `  * Observed in MARSIGHT: ${ctx.selected_science_target.observed_facts.join(' | ')}`,
          `  * External Literature References: ${ctx.selected_science_target.literature_claims.join(' | ')}`,
          `  * Missing Data / Date Verified: ${ctx.selected_science_target.missing_data_state} · date_verified=${ctx.selected_science_target.date_verified}`,
        ].join('\n')
      : '- No science target currently focused in inspector.',
    '',
    '### Nearby Reference Targets (NOT in active route)',
    ctx.nearby_reference_targets.length > 0
      ? ctx.nearby_reference_targets
          .map(
            (t) =>
              `- **${t.name}** [${t.observation_status} · ${t.target_category} · ${EVIDENCE_CATEGORY_LABELS[t.evidence_category]}] (${t.lat_deg.toFixed(4)}°, ${t.lon_deg.toFixed(4)}°)${
                t.distance_status === 'ok' && t.distance_to_route_m != null
                  ? ` — ${formatDistanceMeters(t.distance_to_route_m)} from route (nearest WP: ${t.nearest_waypoint_label ?? '—'})`
                  : t.distance_status === 'unavailable_unverified_convention'
                    ? ` — ${t.distance_unavailable_reason ?? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}`
                    : ' — no active route'
              }`,
          )
          .join('\n')
      : '- All regional science targets are already linked to active route waypoints.',
    '',
    '## 2. Planned Marswalk Traverse (Mars 2000 Ellipsoid · 3,396.19 × 3,376.20 km)',
    ctx.waypoints.length === 0
      ? '- No waypoints defined yet.'
      : ctx.waypoints
          .map((w, i) => `- WP ${i + 1} (${w.label}): ${w.lat_deg.toFixed(4)}° N, ${w.lon_deg.toFixed(4)}° E`)
          .join('\n'),
    ctx.geodesic_summary.status === 'ok' &&
    ctx.geodesic_summary.leg_count > 0 &&
    ctx.geodesic_summary.total_distance_m != null &&
    ctx.geodesic_summary.direct_distance_m != null
      ? `- Total Vincenty Geodesic Distance: ${formatDistanceMeters(ctx.geodesic_summary.total_distance_m)}\n- Direct Geodesic: ${formatDistanceMeters(ctx.geodesic_summary.direct_distance_m)}\n- Tortuosity Ratio: ${ctx.geodesic_summary.tortuosity_ratio?.toFixed(3) ?? '—'}`
      : ctx.geodesic_summary.status === 'unavailable_unverified_convention'
        ? `- Geodesic Distance: ${ctx.geodesic_summary.unavailable_reason ?? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}`
        : '- Add ≥2 waypoints to calculate geodesic legs.',
    '',
    '## 3. Terrain-Informed Route Evaluation & Coverage Evidence',
    re
      ? [
          ...(re.status === 'stale' ? ['- **STATUS WARNING: STALE** — route or region changed after this evaluation.'] : []),
          `- Overall Classification: **${re.overall_classification}**`,
          `- DTM Analyzed: ${dtmAnalyzedLine}`,
          `- Sampled Valid-Pixel Coverage: ${(re.sampled_valid_coverage_fraction * 100).toFixed(1)}% (${re.valid_samples ?? 0}/${re.requested_samples ?? 0} samples; NoData: ${re.nodata_samples ?? 0}, OOB: ${re.out_of_coverage_samples ?? 0} · distinct from STAC footprint intersection and continuous corridor coverage)`,
          `- Route Totals Comparable: ${re.route_totals_comparable === false ? `NO — ${re.non_comparable_reason ?? 'Cross-DTM or unavailable data'}` : re.route_totals_comparable === true ? 'YES (single DTM)' : 'UNKNOWN (not reported)'}`,
          `- Elevation Gain / Loss: ${re.elevation_gain_m != null ? `${re.elevation_gain_m} m` : 'N/A'} gain / ${re.elevation_loss_m != null ? `${re.elevation_loss_m} m` : 'N/A'} loss`,
          `- Slope Range: mean ${re.mean_slope_deg != null ? `${re.mean_slope_deg}°` : 'N/A'} · peak ${re.max_slope_deg != null ? `${re.max_slope_deg}°` : 'N/A'}`,
          `- Effort Status: ${formatEffortStatusLabel(re.effort_status ?? undefined)}`,
          `- Measured Terrain Effort Index: ${formatMeasuredEffortDisplay(re.measured_terrain_effort_index)}`,
          ...re.legs.map((l) => {
            const cov = formatLegCoverageBreakdown(l)
            return `  * Leg ${l.leg_index} (${l.from_label} → ${l.to_label}): ${l.classification} · ${formatLegDtmLabel(l)} · ${formatDistanceMeters(l.distance_m)} · ${cov.validLine} · ${cov.footprintLine} · ${cov.gapLine} · gain/loss ${l.elevation_gain_m != null ? `+${l.elevation_gain_m.toFixed(0)}/-${l.elevation_loss_m?.toFixed(0) ?? 'N/A'} m` : 'N/A'} · peak slope ${l.max_slope_deg != null ? `${l.max_slope_deg.toFixed(1)}°` : 'N/A'}`
          }),
          `- Selection Policy Note: ${re.selection_policy_note}`,
          ...re.dataset_transitions.map(
            (tr) =>
              `  * Transition Leg ${tr.between_legs[0]} → ${tr.between_legs[1]}: ${tr.from_item_id ?? 'None'} → ${tr.to_item_id ?? 'None'} (${tr.note})`,
          ),
          ...re.stac_candidate_stats.map((st) => `  * STAC ${formatStacCandidateStatLine(st)}`),
          ...(re.dtm_cap_skipped_candidates.length > 0
            ? [`  * 2-COG Cap Skipped: ${re.dtm_cap_skipped_candidates.join(', ')}`]
            : []),
        ].join('\n')
      : options?.coverageSummaryLine ?? '- Live COG terrain evaluation has not yet been executed for the active waypoints.',
    '',
    '## 4. Geological Context — USGS SIM 3292 (Regional Interpretation)',
    ctx.geology_context
      ? [
          ...(ctx.geology_context.status === 'stale' ? ['- **STATUS WARNING: STALE** — coordinate or region changed after query.'] : []),
          `- Queried Coordinate: ${ctx.geology_context.lat_deg.toFixed(4)}° N, ${ctx.geology_context.lon_deg.toFixed(4)}° E (${ctx.geology_context.crs_queried})`,
          ctx.geology_context.found && ctx.geology_context.unit_code
            ? `- Unit: **${ctx.geology_context.unit_code}**${ctx.geology_context.unit_description ? ` — ${ctx.geology_context.unit_description}` : ''}`
            : '- Unit: Unavailable (no SIM 3292 polygon returned at queried coordinate; missing result does not indicate absence of hazard).',
          `- Spherical Area: ${ctx.geology_context.spherical_area_km2 != null ? `${ctx.geology_context.spherical_area_km2.toFixed(1)} km²` : 'N/A'}`,
          `- Age Field Note: ${ctx.geology_context.unit_age_note}`,
          `- Map Scale & Source: ${ctx.geology_context.source_scale} · ${ctx.geology_context.citation} (${ctx.geology_context.source_url})`,
          `- Evidence Category: ${EVIDENCE_CATEGORY_LABELS[ctx.geology_context.evidence_basis]}`,
          `- Retrieved At: ${ctx.geology_context.retrieved_at}`,
          `- Disclaimer: **${ctx.geology_context.disclaimer}**`,
        ].join('\n')
      : `- Unavailable (SIM 3292 not queried yet; missing geological data is not evidence of safety).\n- Disclaimer: **${SIM3292_SAFETY_DISCLAIMER}**`,
    '',
    '## 5. Mars24 Solar & Seasonal Ephemeris (Deterministic Calculation)',
    ctx.solar_ephemeris
      ? [
          ...(ctx.solar_ephemeris.status === 'stale' ? ['- **STATUS WARNING: STALE** — region changed after calculation.'] : []),
          `- Algorithm: ${ctx.solar_ephemeris.algorithm}`,
          `- Timestamp (UTC): ${ctx.solar_ephemeris.timestamp_utc}`,
          `- Reference Location: ${ctx.solar_ephemeris.latitude_input_deg != null ? `${ctx.solar_ephemeris.latitude_input_deg.toFixed(4)}°` : 'N/A'} lat, ${ctx.solar_ephemeris.longitude_input_east_deg.toFixed(4)}° E (${ctx.solar_ephemeris.longitude_input_west_deg.toFixed(4)}° W)`,
          `- Solar Longitude (Ls): ${ctx.solar_ephemeris.ls_deg.toFixed(3)}° (${ctx.solar_ephemeris.season_label})`,
          `- Mars Sol Date / Sol: ${ctx.solar_ephemeris.msd.toFixed(3)} · Sol ${ctx.solar_ephemeris.sol_number}`,
          `- Mars Solar Times: MST (Prime Meridian) ${ctx.solar_ephemeris.mst_hms} · LMST (Local Mean) ${ctx.solar_ephemeris.lmst_hms} · LTST (Local True) ${ctx.solar_ephemeris.ltst_hms}`,
          `- Solar Declination (δs): ${ctx.solar_ephemeris.solar_declination_deg.toFixed(3)}°`,
          `- Subsolar Point: ${ctx.solar_ephemeris.subsolar_lat_deg.toFixed(3)}° lat, ${ctx.solar_ephemeris.subsolar_lon_east_deg.toFixed(3)}° E (${ctx.solar_ephemeris.subsolar_lon_west_deg.toFixed(3)}° W)`,
          `- Local Sun Geometry: Elevation ${ctx.solar_ephemeris.solar_elevation_deg != null ? `${ctx.solar_ephemeris.solar_elevation_deg.toFixed(1)}°` : 'N/A'} · Zenith ${ctx.solar_ephemeris.solar_zenith_deg != null ? `${ctx.solar_ephemeris.solar_zenith_deg.toFixed(1)}°` : 'N/A'} · Azimuth ${ctx.solar_ephemeris.solar_azimuth_deg != null ? `${ctx.solar_ephemeris.solar_azimuth_deg.toFixed(1)}°` : 'N/A'}`,
          `- Conventions & Assumptions: ${ctx.solar_ephemeris.coordinate_convention} ${ctx.solar_ephemeris.timestamp_assumption}`,
          `- Earth–Mars Distance & One-Way Light Time: unavailable (${ctx.solar_ephemeris.earth_mars_distance_status})`,
          `- Note: ${ctx.solar_ephemeris.disclaimer}`,
        ].join('\n')
      : '- Unavailable (Mars24 ephemeris has not been computed yet; Earth–Mars distance & light time are not computed).',
    ...(ctx.sol_curve
      ? formatSolCurveBriefingLines(ctx.sol_curve, ctx.sol_curve_status === 'stale')
      : ['- Sol Elevation Curve: Not computed yet (on-demand via /api/v1/environment/ephemeris/sol-curve).']),
    '',
    '## 6. Evidence Completeness & Provenance',
    ...ctx.evidence_completeness.map(
      (entry) =>
        `- **${entry.label}**: ${entry.status.toUpperCase()} [${EVIDENCE_CATEGORY_LABELS[entry.evidence_category]}] — ${entry.summary} (Source: ${entry.source}${entry.timestamp ? ` · ${entry.timestamp}` : ''})${entry.note ? ` — ${entry.note}` : ''}`,
    ),
    '',
    '## 7. Explicitly Unavailable Capabilities & Regional Gaps',
    ...ctx.unavailable_capabilities.map((item) => `- UNAVAILABLE: ${item}`),
    ...ctx.region.missing_data_summary.map((gap) => `- REGIONAL GAP: ${gap}`),
  ]

  if (options?.environmentProfile) {
    lines.push(
      '',
      '## 8. Regional Environmental Context (Static Published Reference)',
      `- Climate Overview: ${options.environmentProfile.climateSummary}`,
      `- Solar & Seasonality: ${options.environmentProfile.seasonAndSolarNote}`,
      `- Dust & Atmosphere: ${options.environmentProfile.dustContext}`,
      `- Communications: ${options.environmentProfile.commGeometryNote}`,
      ...options.environmentProfile.factors.map((f) => {
        const prov = resolveEnvironmentalProvenance(options.environmentProfile!.regionId, f.parameter)
        const canonicalPart = prov.canonicalEvidenceCategory
          ? ` · ${EVIDENCE_CATEGORY_LABELS[prov.canonicalEvidenceCategory]}`
          : ''
        const lightTimeDisclosure =
          prov.provenanceClass === 'orbital_geometry_reference_range'
            ? ' — Static orbital range only; instantaneous Mars24 Earth–Mars distance & light time remain unavailable_not_computed.'
            : ''
        return `- **${f.parameter}** [${f.classification} · ${prov.label} (\`${prov.provenanceClass}\`)${canonicalPart}]: ${f.value} (${f.source})${lightTimeDisclosure}`
      }),
    )
  }

  lines.push(
    '',
    `## ${options?.environmentProfile ? '9' : '8'}. Modelled EVA Effort (Illustrative · Non-Validated)`,
    ctx.eva_assumptions
      ? [
          `- Parameters: ${ctx.eva_assumptions.speedKmh} km/h nominal speed, ${ctx.eva_assumptions.reservePct}% contingency, ${ctx.eva_assumptions.shiftHours} h/sol EVA shift, ${ctx.eva_assumptions.slopeConcernDeg}° concern threshold.`,
          (ctx.eva_assumptions.distanceKm ?? 0) > 0 && ctx.eva_assumptions.effectiveHours != null
            ? `- Estimated Traverse Duration: ${ctx.eva_assumptions.effectiveHours.toFixed(2)} h (${ctx.eva_assumptions.solsRequired ?? 0} EVA sol(s)). ${ctx.raw_route_evaluation ? ctx.raw_route_evaluation.estimated_eva.note : 'Verified route geodesic distance assumption.'}`
            : ctx.geodesic_summary.status === 'unavailable_unverified_convention'
              ? `- Estimated Traverse Duration: Unavailable — ${ctx.geodesic_summary.unavailable_reason ?? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}.`
              : '- Add ≥2 waypoints to compute illustrative EVA timing.',
        ].join('\n')
      : '- No EVA timing assumptions supplied.',
    '',
    `## ${options?.environmentProfile ? '10' : '9'}. Provenance & Operational Disclaimers`,
    ...(options?.selectedDtmLine ? [options.selectedDtmLine] : []),
    `- Primary Reference DTM: ${ctx.region.primary_dtm_id} (${ctx.region.primary_dtm_vertical_reference})`,
    `- Latest Terrain Explorer Window: ${ctx.latest_terrain_window ? `${ctx.latest_terrain_window.item_id ?? ctx.latest_terrain_window.product?.item_id} (max slope ${ctx.latest_terrain_window.slope_distribution?.max_slope_deg?.toFixed(2) ?? 'N/A'}°)` : 'None sampled'}`,
    '- Not an operational NASA navigation, hazard-clearance, or astronaut life-support certification product.',
  )

  return lines.join('\n')
}

export interface MissionBriefingJsonPayload {
  schemaVersion: typeof MISSION_BRIEFING_SCHEMA_VERSION
  region: MarsRegionId
  waypoints: BriefingWaypoint[]
  routeEvaluation: RouteEvaluationResult | null
  geologyResult: GeologyIdentifyResult | null
  ephemResult: MarsEphemerisResult | null
  solCurve: MarsSolCurveResult | null
  environment: MarsRegionConfig['environmentProfile']
  environmentalProvenance: ResolvedBriefingEnvironmentalProvenance[]
  evaAssumptions: EvaBriefingAssumptions | null
  evidenceCompleteness: EvidenceCompletenessEntry[]
  unavailableCapabilities: string[]
  scientificRecords: ScientificEvidenceRecord[]
  missionContext: Omit<
    UnifiedMissionContext,
    'raw_route_evaluation' | 'raw_geology_result' | 'raw_ephem_result' | 'raw_sol_curve'
  >
  generatedAt: string
}

export function buildMissionBriefingJson(
  ctx: UnifiedMissionContext,
  environment: MarsRegionConfig['environmentProfile'],
  waypoints: BriefingWaypoint[],
): MissionBriefingJsonPayload {
  const {
    raw_route_evaluation: _r,
    raw_geology_result: _g,
    raw_ephem_result: _e,
    raw_sol_curve: _sc,
    ...slimContext
  } = ctx
  const environmentalProvenance: ResolvedBriefingEnvironmentalProvenance[] = environment.factors.map((f) => {
    const prov = resolveEnvironmentalProvenance(environment.regionId, f.parameter)
    return {
      parameter: f.parameter,
      legacyClassification: f.classification,
      provenanceClass: prov.provenanceClass,
      provenanceLabel: prov.label,
      canonicalEvidenceCategory: prov.canonicalEvidenceCategory,
      canonicalEvidenceLabel: prov.canonicalEvidenceCategory
        ? EVIDENCE_CATEGORY_LABELS[prov.canonicalEvidenceCategory]
        : null,
      rationale: prov.rationale,
    }
  })
  return {
    schemaVersion: ctx.schema_version,
    region: ctx.region.id,
    waypoints,
    routeEvaluation: ctx.raw_route_evaluation,
    geologyResult: ctx.raw_geology_result,
    ephemResult: ctx.raw_ephem_result,
    solCurve: ctx.raw_sol_curve,
    environment,
    environmentalProvenance,
    evaAssumptions: ctx.eva_assumptions,
    evidenceCompleteness: ctx.evidence_completeness,
    unavailableCapabilities: ctx.unavailable_capabilities,
    scientificRecords: ctx.scientific_records,
    missionContext: slimContext,
    generatedAt: ctx.generated_at,
  }
}

export function formatMissionBriefingJson(
  ctx: UnifiedMissionContext,
  environment: MarsRegionConfig['environmentProfile'],
  waypoints: BriefingWaypoint[],
): string {
  return JSON.stringify(buildMissionBriefingJson(ctx, environment, waypoints), null, 2)
}
