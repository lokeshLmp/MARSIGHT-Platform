import type { MarsRegionConfig, ScienceTarget } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { EVIDENCE_CATEGORY_LABELS } from '../shared/scientificEvidence'
import type { DatasetsResponse } from './resourceCatalogueApi'
import {
  classifyStacProductKind,
  computeCoordinateDistanceOutcome,
  computeTargetDistanceOutcome,
  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG,
  evaluateTargetFootprintRelations,
  formatRouteRelationshipHeader,
  formatTargetDistance,
  isSlotFreshFor,
  matchTargetProductRefs,
  summarizeFootprintRelations,
  TARGET_CATEGORY_LABELS,
  TARGET_OBSERVATION_LABELS,
  type CoordinateDistanceOutcome,
  type CorrelatedSlot,
  type TargetDistanceOutcome,
  type TargetWaypointLike,
  type TypedTargetLike,
} from './scienceTargetIntelligence'
import type { GeologyIdentifyResult, MarsEphemerisResult, MarsSolCurveResult, SolCurveMode } from './terrainApi'
import { SolElevationChart } from './SolElevationChart'
import { SIM3292_SAFETY_DISCLAIMER } from './missionBriefing'

export interface ScienceTargetCorrelationState {
  stac: CorrelatedSlot<DatasetsResponse>
  geology: CorrelatedSlot<GeologyIdentifyResult>
  ephemeris: CorrelatedSlot<MarsEphemerisResult>
  solCurve?: CorrelatedSlot<MarsSolCurveResult>
}

export interface ScienceTargetInspectorProps {
  target: ScienceTarget
  region: MarsRegionConfig
  waypoints: ReadonlyArray<TargetWaypointLike>
  selectedCoord: MarsCoordinate | null
  correlation: ScienceTargetCorrelationState
  solCurveMode?: SolCurveMode
  onSolCurveModeChange?: (mode: SolCurveMode) => void
  onComputeSolCurve?: (target: ScienceTarget, mode: SolCurveMode) => void
  onClose: () => void
  onRefreshLiveEvidence: (target: ScienceTarget) => void
  onFlyToTarget?: (target: ScienceTarget) => void
  onAddWaypoint?: (target: ScienceTarget) => void
  onAnalyzeDtmInTerrain?: (item: { itemId: string; collection: string; bbox: number[] | null }) => void
}

function statusPillLabel(status: string): string {
  if (status === 'loading') return 'LOADING'
  if (status === 'success') return 'VERIFIED'
  if (status === 'partial') return 'PARTIAL'
  if (status === 'error') return 'ERROR'
  if (status === 'stale') return 'STALE'
  if (status === 'unavailable') return 'UNAVAILABLE'
  return 'NOT QUERIED'
}

export function ScienceTargetInspector({
  target,
  region,
  waypoints,
  selectedCoord,
  correlation,
  solCurveMode = 'local_sol',
  onSolCurveModeChange,
  onComputeSolCurve,
  onClose,
  onRefreshLiveEvidence,
  onFlyToTarget,
  onAddWaypoint,
  onAnalyzeDtmInTerrain,
}: ScienceTargetInspectorProps) {
  const ev = target.evidence
  const isObserved = target.observationStatus === 'observed_in_dtm_or_mosaic'

  const stacFresh = isSlotFreshFor(correlation.stac, target.id, region.id)
  const geoFresh = isSlotFreshFor(correlation.geology, target.id, region.id)
  const ephemFresh = isSlotFreshFor(correlation.ephemeris, target.id, region.id)

  const stacSlot = stacFresh ? correlation.stac : null
  const geoSlot = geoFresh ? correlation.geology : null
  const ephemSlot = ephemFresh ? correlation.ephemeris : null
  const solCurveFresh = correlation.solCurve ? isSlotFreshFor(correlation.solCurve, target.id, region.id) : false
  const solCurveSlot = solCurveFresh && correlation.solCurve ? correlation.solCurve : null

  const stacStatus = stacSlot?.status ?? 'idle'
  const geoStatus = geoSlot?.status ?? 'idle'
  const ephemStatus = ephemSlot?.status ?? 'idle'
  const solCurveStatus = solCurveSlot?.status ?? 'idle'

  const stacItems = stacSlot?.data?.items ?? null
  const stacTruncatedCollections = (stacSlot?.data?.collections ?? []).filter(
    (c) => c.status === 'ok' && c.matched != null && c.matched > c.returned,
  )
  const stacUnavailableCollections = (stacSlot?.data?.collections ?? []).filter((c) => c.status === 'unavailable')

  const productMatches = matchTargetProductRefs(target, stacItems, stacStatus)
  const footprintRelations = stacItems ? evaluateTargetFootprintRelations(target, stacItems) : []
  const footprintSummary = summarizeFootprintRelations(footprintRelations)
  const targetTyped: TypedTargetLike = target
  const targetDistanceOutcome: TargetDistanceOutcome = computeTargetDistanceOutcome(targetTyped, waypoints)
  const routeRel = targetDistanceOutcome.status === 'ok' ? targetDistanceOutcome.result : null
  const coordDistOutcome: CoordinateDistanceOutcome = computeCoordinateDistanceOutcome(
    targetTyped,
    selectedCoord ? { coordinate: null } : null,
  )
  const anyLoading = stacStatus === 'loading' || geoStatus === 'loading' || ephemStatus === 'loading'

  return (
    <aside
      className="sti-panel"
      role="region"
      aria-label={`Science target evidence inspector for ${target.name}`}
    >
      <div className="sti-header">
        <div className="sti-title-wrap">
          <span className="eyebrow">SCIENCE TARGET EVIDENCE INSPECTOR · {region.shortName.toUpperCase()}</span>
          <h3>{target.name}</h3>
          <div className="sti-badges">
            <span className={`sti-badge ${isObserved ? 'is-observed' : 'is-candidate'}`}>
              {isObserved ? '●' : '◇'} {TARGET_OBSERVATION_LABELS[target.observationStatus]}
            </span>
            <span className="sti-badge is-category">{TARGET_CATEGORY_LABELS[ev.targetCategory]}</span>
            <span className="sti-badge is-evidence">{EVIDENCE_CATEGORY_LABELS[ev.evidenceCategory]}</span>
            {routeRel?.inActiveRoute && <span className="sti-badge is-in-route">IN ACTIVE ROUTE</span>}
          </div>
        </div>
        <button
          type="button"
          className="route-cov-close sti-close"
          aria-label="Dismiss science target evidence inspector"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="sti-actions">
        <button
          type="button"
          className="secondary-action"
          disabled={anyLoading}
          onClick={() => onRefreshLiveEvidence(target)}
        >
          {anyLoading ? 'Querying live sources…' : 'Query / refresh live evidence'}
        </button>
        {onFlyToTarget && (
          <button type="button" className="secondary-action" onClick={() => onFlyToTarget(target)}>
            Fly to target
          </button>
        )}
        {onAddWaypoint && (
          <button type="button" className="secondary-action" onClick={() => onAddWaypoint(target)}>
            + Add to Marswalk
          </button>
        )}
      </div>

      <div className="sti-grid">
        {/* A. Target Identity */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>A · Target Identity</span>
            <small>{target.id}</small>
          </div>
          <dl className="sti-dl">
            <div>
              <dt>Region</dt>
              <dd>{region.name}</dd>
            </div>
            <div>
              <dt>Coordinates (east-positive)</dt>
              <dd>
                {target.latDeg.toFixed(4)}°, {target.lonDeg.toFixed(4)}°
              </dd>
            </div>
            <div>
              <dt>Feature type</dt>
              <dd>{target.featureType}</dd>
            </div>
            <div>
              <dt>Scientific objective</dt>
              <dd>{target.scientificObjective}</dd>
            </div>
          </dl>
        </section>

        {/* B. Observed in MARSIGHT */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>B · Observed in MARSIGHT</span>
            <span className={`sti-status status-${stacStatus}`}>STAC: {statusPillLabel(stacStatus)}</span>
          </div>
          <ul className="sti-list">
            {ev.observedFacts.map((fact, idx) => (
              <li key={idx}>{fact}</li>
            ))}
          </ul>

          <div className="sti-subhead">Supporting Product References ({productMatches.overallState.toUpperCase()})</div>
          <ul className="sti-ref-list">
            {productMatches.results.map((row) => (
              <li key={row.ref.refId} className={`sti-ref-item state-${row.state}`}>
                <div>
                  <strong>{row.ref.label}</strong>
                  <small>
                    {row.ref.resolutionLabel ? `${row.ref.resolutionLabel} · ` : ''}
                    {row.note}
                  </small>
                </div>
                <span className="sti-ref-state">{row.state.toUpperCase()}</span>
              </li>
            ))}
          </ul>

          {stacStatus === 'error' && (
            <p className="sti-callout is-error">
              {stacSlot?.error ?? 'STAC discovery failed.'} A service error is NOT evidence of absent orbital data.
            </p>
          )}
          {stacTruncatedCollections.length > 0 && (
            <p className="sti-callout is-warn">
              Partial/truncated STAC results:{' '}
              {stacTruncatedCollections.map((c) => `${c.collection} (${c.returned}/${c.matched})`).join(', ')}.
            </p>
          )}
          {stacUnavailableCollections.length > 0 && (
            <p className="sti-callout is-warn">
              Unavailable STAC collections: {stacUnavailableCollections.map((c) => c.collection).join(', ')}.
            </p>
          )}
          {stacItems && stacItems.length > 0 && (
            <>
              <div className="sti-subhead">
                Nearby Live STAC Items ({stacItems.length} returned)
              </div>
              <div className="sti-stac-list">
                {stacItems.slice(0, 6).map((item) => {
                  const rel = footprintRelations.find(
                    (r) => r.itemId === item.item_id && r.collection === item.collection,
                  )
                  const productKind = rel ? rel.productKind : classifyStacProductKind(item)
                  const isDtm = productKind === 'dtm'
                  const kindLabel =
                    productKind === 'dtm'
                      ? 'DTM'
                      : productKind === 'optical_observation'
                        ? 'Optical'
                        : productKind === 'thermal_mosaic'
                          ? 'Thermal mosaic'
                          : 'Unknown type'
                  return (
                    <div key={`${item.collection}:${item.item_id}`} className="sti-stac-row">
                      <div>
                        <strong>{item.item_id}</strong>
                        <small>
                          {kindLabel} · {item.collection}
                          {item.resolution_m != null ? ` · ${item.resolution_m.toFixed(2)} m` : ''}
                          {rel ? ` · Footprint: ${rel.state.toUpperCase()}` : ''}
                        </small>
                      </div>
                      {isDtm && onAnalyzeDtmInTerrain && (
                        <button
                          type="button"
                          className="secondary-action sti-mini-btn"
                          onClick={() =>
                            onAnalyzeDtmInTerrain({
                              itemId: item.item_id,
                              collection: item.collection,
                              bbox: item.bbox,
                            })
                          }
                        >
                          Terrain
                        </button>
                      )}
                    </div>
                  )
                })}
                {stacItems.length > 6 && (
                  <small className="sti-muted">+{stacItems.length - 6} additional STAC item(s) returned.</small>
                )}
              </div>
            </>
          )}
          <p className="sti-note">{productMatches.caveat}</p>
        </section>

        {/* C. Geological Context (SIM 3292) */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>C · Geological Context (SIM 3292)</span>
            <span className={`sti-status status-${geoStatus}`}>{statusPillLabel(geoStatus)}</span>
          </div>
          {geoStatus === 'loading' && <p className="sti-muted">Querying USGS SIM 3292 point identify…</p>}
          {geoStatus === 'error' && (
            <p className="sti-callout is-error">
              {geoSlot?.error ?? 'SIM 3292 identify request failed.'} Missing response does not imply absence of
              geologic units or hazards.
            </p>
          )}
          {geoStatus === 'idle' && (
            <p className="sti-muted">Not queried for this target yet. Click “Query / refresh live evidence”.</p>
          )}
          {geoSlot?.data && (
            <dl className="sti-dl">
              <div>
                <dt>Query location ({geoSlot.data.crs_queried})</dt>
                <dd>
                  {geoSlot.data.lat_deg.toFixed(4)}°, {geoSlot.data.lon_deg.toFixed(4)}°
                </dd>
              </div>
              <div>
                <dt>Mapped unit</dt>
                <dd>
                  {geoSlot.data.found && geoSlot.data.unit_code
                    ? `${geoSlot.data.unit_code}${geoSlot.data.unit_description ? ` — ${geoSlot.data.unit_description}` : ''}`
                    : 'No SIM 3292 polygon returned at this coordinate.'}
                </dd>
              </div>
              <div>
                <dt>Scale &amp; source</dt>
                <dd>
                  {geoSlot.data.source_scale} · {geoSlot.data.citation}
                </dd>
              </div>
              <div>
                <dt>Evidence basis</dt>
                <dd>{EVIDENCE_CATEGORY_LABELS[geoSlot.data.evidence_basis]}</dd>
              </div>
            </dl>
          )}
          <p className="sti-note">{SIM3292_SAFETY_DISCLAIMER}</p>
        </section>

        {/* D. Solar Geometry (Mars24) */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>D · Solar Geometry (Mars24)</span>
            <span className={`sti-status status-${ephemStatus}`}>{statusPillLabel(ephemStatus)}</span>
          </div>
          {ephemStatus === 'loading' && <p className="sti-muted">Computing deterministic Mars24 ephemeris…</p>}
          {ephemStatus === 'error' && (
            <p className="sti-callout is-error">
              {ephemSlot?.error ?? 'Mars24 ephemeris request failed.'}
            </p>
          )}
          {ephemStatus === 'idle' && (
            <p className="sti-muted">Not computed for this target yet. Click “Query / refresh live evidence”.</p>
          )}
          {ephemSlot?.data && (
            <dl className="sti-dl">
              <div>
                <dt>Reference UTC</dt>
                <dd>{ephemSlot.data.timestamp_utc}</dd>
              </div>
              <div>
                <dt>Ls / Season / Sol</dt>
                <dd>
                  {ephemSlot.data.ls_deg.toFixed(2)}° ({ephemSlot.data.season_label}) · Sol {ephemSlot.data.sol_number}
                </dd>
              </div>
              <div>
                <dt>Local solar times</dt>
                <dd>
                  LTST {ephemSlot.data.ltst_hms} · LMST {ephemSlot.data.lmst_hms} · MST {ephemSlot.data.mst_hms}
                </dd>
              </div>
              <div>
                <dt>Sun elevation / azimuth</dt>
                <dd>
                  {ephemSlot.data.solar_elevation_deg != null
                    ? `${ephemSlot.data.solar_elevation_deg.toFixed(1)}°`
                    : 'Unavailable'}{' '}
                  /{' '}
                  {ephemSlot.data.solar_azimuth_deg != null
                    ? `${ephemSlot.data.solar_azimuth_deg.toFixed(1)}°`
                    : 'Unavailable'}
                </dd>
              </div>
            </dl>
          )}
          <p className="sti-note">
            Deterministic orbital calculation (NASA GISS Mars24) — NOT live weather, dust, or temperature telemetry.
            Earth–Mars distance and one-way light time are not computed here.
          </p>
          <SolElevationChart
            compact
            title={`1-Sol Solar Curve · ${target.name.split('(')[0].trim()}`}
            curve={solCurveSlot?.data ?? null}
            loading={solCurveStatus === 'loading'}
            error={solCurveStatus === 'error' ? solCurveSlot?.error ?? 'Sol-curve request failed.' : null}
            stale={Boolean(solCurveSlot?.data && solCurveSlot.data.mode !== solCurveMode)}
            mode={solCurveMode}
            onModeChange={onSolCurveModeChange}
            onCompute={onComputeSolCurve ? (nextMode) => onComputeSolCurve(target, nextMode) : undefined}
          />
        </section>

        {/* E. External Scientific References */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>E · External Scientific References</span>
            <small>Literature only — not MARSIGHT observations</small>
          </div>
          <ul className="sti-list">
            {ev.literatureClaims.map((claim, idx) => (
              <li key={idx}>{claim}</li>
            ))}
          </ul>
          <div className="sti-links">
            {ev.externalReferences.map((ref) => (
              <a key={ref.url + ref.label} href={ref.url} target="_blank" rel="noreferrer">
                {ref.label} ↗
              </a>
            ))}
          </div>
        </section>

        {/* F. Route Relationship */}
        <section className="sti-section">
          <div className="sti-section-head">
            <span>F · Route &amp; Footprint Relationship</span>
            <small>{formatRouteRelationshipHeader(targetDistanceOutcome)}</small>
          </div>
          <dl className="sti-dl">
            <div>
              <dt>Distance to active route</dt>
              <dd>
                {targetDistanceOutcome.status === 'unavailable_unverified_convention'
                  ? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG
                  : routeRel
                    ? `${formatTargetDistance(routeRel.distanceToRouteMeters)}${
                        routeRel.nearestLegIndex != null ? ` (Leg ${routeRel.nearestLegIndex})` : ''
                      }`
                    : 'No active route waypoints'}
              </dd>
            </div>
            <div>
              <dt>Nearest waypoint</dt>
              <dd>
                {targetDistanceOutcome.status === 'unavailable_unverified_convention'
                  ? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG
                  : routeRel
                    ? `WP${routeRel.nearestWaypoint.waypointIndex + 1} (${routeRel.nearestWaypoint.label}) · ${formatTargetDistance(routeRel.nearestWaypoint.distanceMeters)}`
                    : 'None'}
              </dd>
            </div>
            <div>
              <dt>Distance to selected cursor</dt>
              <dd>
                {coordDistOutcome.status === 'ok'
                  ? formatTargetDistance(coordDistOutcome.distanceMeters)
                  : coordDistOutcome.status === 'unavailable_unverified_convention'
                    ? DISTANCE_UNAVAILABLE_UNVERIFIED_MSG
                    : 'No cursor coordinate selected'}
              </dd>
            </div>
            <div>
              <dt>DTM footprint verification (elevation products only)</dt>
              <dd>
                {footprintRelations.length === 0
                  ? 'Not verified (query live STAC for GeoJSON polygon checks)'
                  : footprintSummary.dtm.total === 0
                    ? 'Unavailable (0 DTM items returned — optical strips do not provide elevation)'
                    : `${footprintSummary.dtm.inside} inside · ${footprintSummary.dtm.outside} outside · ${footprintSummary.dtm.unknown} unknown (polygon overlap ≠ valid pixels)`}
              </dd>
            </div>
            <div>
              <dt>Optical observation footprints (no elevation data)</dt>
              <dd>
                {footprintRelations.length === 0
                  ? 'Not verified (query live STAC for GeoJSON polygon checks)'
                  : footprintSummary.optical.total === 0
                    ? '0 optical observation items returned'
                    : `${footprintSummary.optical.inside} inside · ${footprintSummary.optical.outside} outside · ${footprintSummary.optical.unknown} unknown`}
              </dd>
            </div>
            {footprintSummary.unknown.total > 0 && (
              <div>
                <dt>Unknown / unverified product footprints (not counted as DTM)</dt>
                <dd>
                  {`${footprintSummary.unknown.inside} inside · ${footprintSummary.unknown.outside} outside · ${footprintSummary.unknown.unknown} unknown (metadata insufficient/conflicting — elevation capability unknown)`}
                </dd>
              </div>
            )}
          </dl>
        </section>

        {/* G. Limitations & Missing Evidence */}
        <section className="sti-section sti-section-wide">
          <div className="sti-section-head">
            <span>G · Limitations &amp; Missing Evidence</span>
            <small>Verification date: {ev.dateVerified && ev.verificationDate ? ev.verificationDate : 'Unverified'}</small>
          </div>
          <dl className="sti-dl">
            <div>
              <dt>CRS reference</dt>
              <dd>{ev.crsNote}</dd>
            </div>
            <div>
              <dt>Vertical reference</dt>
              <dd>{ev.verticalReference ?? 'Unavailable (no pinned verified DTM product)'}</dd>
            </div>
            <div>
              <dt>Missing-data state</dt>
              <dd>
                {ev.missingDataState
                  ? ev.missingDataState.replace(/_/g, ' ').replace(/^\w/, (ch) => ch.toUpperCase())
                  : 'None reported'}
              </dd>
            </div>
            <div>
              <dt>Verification timestamp</dt>
              <dd>{ev.verificationDateNote}</dd>
            </div>
          </dl>
          <ul className="sti-list sti-limitations">
            {ev.limitations.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
          <p className="sti-note">
            Missing datasets, NoData gaps, or out-of-coverage regions are NEVER evidence of flat terrain, safety, or
            absence of scientific features.
          </p>
        </section>
      </div>
    </aside>
  )
}
