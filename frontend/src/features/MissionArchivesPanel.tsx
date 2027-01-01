import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ARCHIVE_ACCESS_LABELS,
  ARCHIVE_CATEGORY_LABELS,
  ARCHIVE_EVIDENCE_LABELS,
  ARCHIVE_MILESTONE_LABELS,
  ARCHIVE_MISSION_STATUS_LABELS,
  ARCHIVE_MISSION_STATUS_SYMBOLS,
  ARCHIVE_RELIABILITY_LABELS,
  fetchArchiveDatasets,
  fetchArchiveInstruments,
  fetchArchiveMissionDetail,
  fetchArchiveMissions,
  fetchArchivesOverview,
  formatArchiveRetrievalMode,
  isSafeArchiveUrl,
  searchArchiveMedia,
  type ArchiveDatasetRecord,
  type ArchiveInstrument,
  type ArchiveMediaSearchResponse,
  type ArchiveMissionDetailResponse,
  type ArchiveMissionRecord,
  type ArchiveOverviewResponse,
  type ArchiveProductCategory,
} from './archivesApi'
import { createRequestSequence, isAbortError } from './missionState'
import './mission-archives.css'

interface MissionArchivesPanelProps {
  onOpenActiveMissions?: () => void
  onOpenCatalogue?: () => void
}

type ArchiveSubView = 'overview' | 'missions' | 'instruments' | 'datasets' | 'media'

function SafeArchiveImage({ url, alt }: { url: string | null; alt: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [url])

  if (!url || !isSafeArchiveUrl(url) || failed) {
    return (
      <div style={{ padding: 12, textAlign: 'center', fontSize: '0.73rem', color: 'var(--muted)' }} role="img" aria-label={alt}>
        {failed ? 'External image failed to load' : 'No thumbnail supplied'}
      </div>
    )
  }

  return (
    <img
      src={url}
      alt={alt}
      className="archives-media-thumb"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  )
}

function statusTone(status: ArchiveMissionRecord['mission_status']): string {
  if (status === 'extended_mission' || status === 'operational') return 'tone-active'
  if (status === 'failed_at_landing' || status === 'failed_after_landing') return 'tone-warn'
  return ''
}

export function MissionArchivesPanel({
  onOpenActiveMissions,
  onOpenCatalogue,
}: MissionArchivesPanelProps) {
  const [subView, setSubView] = useState<ArchiveSubView>('overview')

  const [overview, setOverview] = useState<ArchiveOverviewResponse | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<string | null>(null)

  const [missions, setMissions] = useState<ArchiveMissionRecord[]>([])
  const [missionsLoading, setMissionsLoading] = useState(false)
  const [missionsError, setMissionsError] = useState<string | null>(null)
  const [missionQuery, setMissionQuery] = useState('')
  const [agencyFilter, setAgencyFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [instrumentFilter, setInstrumentFilter] = useState('')
  const [availabilityFilter, setAvailabilityFilter] = useState('')
  const [selectedMissionDetail, setSelectedMissionDetail] = useState<ArchiveMissionDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const detailSeqRef = useRef(createRequestSequence())

  const [instruments, setInstruments] = useState<ArchiveInstrument[]>([])
  const [instrumentsLoading, setInstrumentsLoading] = useState(false)
  const [instrumentsError, setInstrumentsError] = useState<string | null>(null)
  const [instQuery, setInstQuery] = useState('')
  const [instMissionFilter, setInstMissionFilter] = useState('')
  const [instAvailFilter, setInstAvailFilter] = useState<'all' | 'true' | 'false'>('all')

  const [datasets, setDatasets] = useState<ArchiveDatasetRecord[]>([])
  const [datasetsLoading, setDatasetsLoading] = useState(false)
  const [datasetsError, setDatasetsError] = useState<string | null>(null)
  const [dsQuery, setDsQuery] = useState('')
  const [dsMissionFilter, setDsMissionFilter] = useState('')
  const [dsCategoryFilter, setDsCategoryFilter] = useState('')
  const [dsSourceFilter, setDsSourceFilter] = useState('')
  const [dsAccessFilter, setDsAccessFilter] = useState('')
  const [dsEvidenceFilter, setDsEvidenceFilter] = useState('')
  const [selectedDataset, setSelectedDataset] = useState<ArchiveDatasetRecord | null>(null)

  const [mediaQuery, setMediaQuery] = useState('Viking Mars lander')
  const [mediaResponse, setMediaResponse] = useState<ArchiveMediaSearchResponse | null>(null)
  const [mediaLoading, setMediaLoading] = useState(false)
  const [mediaError, setMediaError] = useState<string | null>(null)
  const mediaSeqRef = useRef(createRequestSequence())

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    setOverviewLoading(true)
    setOverviewError(null)
    try {
      const data = await fetchArchivesOverview(signal)
      setOverview(data)
    } catch (err) {
      if (isAbortError(err)) return
      setOverviewError(err instanceof Error ? err.message : 'Unable to load archive overview.')
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const loadMissions = useCallback(async () => {
    setMissionsLoading(true)
    setMissionsError(null)
    try {
      const res = await fetchArchiveMissions({
        q: missionQuery,
        agency: agencyFilter,
        missionType: typeFilter,
        missionStatus: statusFilter,
        instrument: instrumentFilter,
        availability: availabilityFilter,
        pageSize: 48,
      })
      setMissions(res.missions)
    } catch (err) {
      setMissionsError(err instanceof Error ? err.message : 'Unable to load mission archives.')
    } finally {
      setMissionsLoading(false)
    }
  }, [missionQuery, agencyFilter, typeFilter, statusFilter, instrumentFilter, availabilityFilter])

  const loadMissionDetail = useCallback(async (missionId: string) => {
    const token = detailSeqRef.current.next()
    setDetailLoading(true)
    try {
      const detail = await fetchArchiveMissionDetail(missionId)
      if (!detailSeqRef.current.isLatest(token)) return
      setSelectedMissionDetail(detail)
    } catch {
      if (!detailSeqRef.current.isLatest(token)) return
      setSelectedMissionDetail(null)
    } finally {
      if (detailSeqRef.current.isLatest(token)) {
        setDetailLoading(false)
      }
    }
  }, [])

  const loadInstruments = useCallback(async () => {
    setInstrumentsLoading(true)
    setInstrumentsError(null)
    try {
      const res = await fetchArchiveInstruments({
        q: instQuery,
        missionId: instMissionFilter,
        archiveAvailable: instAvailFilter === 'all' ? null : instAvailFilter === 'true',
        pageSize: 48,
      })
      setInstruments(res.instruments)
    } catch (err) {
      setInstrumentsError(err instanceof Error ? err.message : 'Unable to load archive instruments.')
    } finally {
      setInstrumentsLoading(false)
    }
  }, [instQuery, instMissionFilter, instAvailFilter])

  const loadDatasets = useCallback(async () => {
    setDatasetsLoading(true)
    setDatasetsError(null)
    try {
      const res = await fetchArchiveDatasets({
        q: dsQuery,
        missionId: dsMissionFilter,
        productCategory: dsCategoryFilter,
        sourceId: dsSourceFilter,
        accessStatus: dsAccessFilter,
        evidenceClassification: dsEvidenceFilter,
        pageSize: 48,
      })
      setDatasets(res.datasets)
    } catch (err) {
      setDatasetsError(err instanceof Error ? err.message : 'Unable to load archive datasets.')
    } finally {
      setDatasetsLoading(false)
    }
  }, [dsQuery, dsMissionFilter, dsCategoryFilter, dsSourceFilter, dsAccessFilter, dsEvidenceFilter])

  const runMediaSearch = useCallback(async (q: string) => {
    const trimmed = q.trim()
    if (trimmed.length < 2) {
      setMediaError('Enter at least 2 characters to search NASA Image and Video Library.')
      return
    }
    const token = mediaSeqRef.current.next()
    setMediaLoading(true)
    setMediaError(null)
    try {
      const res = await searchArchiveMedia(trimmed, { page: 0, pageSize: 12 })
      if (!mediaSeqRef.current.isLatest(token)) return
      setMediaResponse(res)
    } catch (err) {
      if (!mediaSeqRef.current.isLatest(token)) return
      setMediaResponse(null)
      setMediaError(err instanceof Error ? err.message : 'Unable to reach NASA Image Library API.')
    } finally {
      if (mediaSeqRef.current.isLatest(token)) {
        setMediaLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadOverview(controller.signal)
    void loadMissions()
    void loadInstruments()
    void loadDatasets()
    return () => controller.abort()
    // Initial catalogue bootstrap only; filter submits trigger subsequent reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const agencyOptions = useMemo(
    () => Object.keys(overview?.counts.missions_by_agency ?? {}),
    [overview],
  )

  return (
    <section className="archives-panel" aria-label="Mars mission archives intelligence">
      <div className="missions-intro">
        <div>
          <span className="eyebrow">G4-C · HISTORICAL &amp; ARCHIVAL INTELLIGENCE</span>
          <h2>Mars Mission Archives &amp; Provenance Explorer</h2>
          <p>
            Verified catalogue of historical, ended, failed, and extended Mars exploration missions linked directly to
            NASA PDS, ESA PSA, and USGS Astrogeology archive resources. Every displayed metric is derived from the
            verified catalogue — never hardcoded.
          </p>
        </div>
        <button type="button" className="secondary-action" onClick={() => void loadOverview()} disabled={overviewLoading}>
          {overviewLoading ? 'Refreshing…' : 'Refresh catalogue'}
        </button>
      </div>

      <p className="missions-disclaimer-bar" role="note">
        <strong>Scientific boundary:</strong>{' '}
        {overview?.disclaimer ??
          'Archived datasets are historical records — NOT live spacecraft telemetry. Mission completion or landing failure is tracked separately from archival record availability; an archive existing does NOT imply an instrument is currently operational.'}
        {overview?.catalogue_verified_date ? ` Catalogue verified: ${overview.catalogue_verified_date}.` : ''}
      </p>

      <div className="archives-subtabs" role="tablist" aria-label="Mission archive views">
        {([
          ['overview', 'Overview & Sources'],
          ['missions', 'Historical Missions'],
          ['instruments', 'Instruments'],
          ['datasets', 'Datasets & Provenance'],
          ['media', 'Historical Media (Secondary)'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={subView === key}
            className={`archives-subtab ${subView === key ? 'is-active' : ''}`}
            onClick={() => {
              setSubView(key)
              if (key === 'media' && !mediaResponse && !mediaLoading) {
                void runMediaSearch(mediaQuery)
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {overviewError && (
        <p className="obs-state-banner is-warn" role="alert">
          Unable to load mission archives API: {overviewError}
        </p>
      )}

      {/* OVERVIEW & SOURCES */}
      {subView === 'overview' && overview && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="archives-stat-grid" aria-label="Derived archive statistics">
            <div className="archives-stat-card">
              <span className="archives-stat-value">{overview.counts.total_missions}</span>
              <span className="archives-stat-label">Verified Mars missions</span>
            </div>
            <div className="archives-stat-card">
              <span className="archives-stat-value">{overview.counts.historical_or_ended_missions}</span>
              <span className="archives-stat-label">Completed / ended missions</span>
            </div>
            <div className="archives-stat-card">
              <span className="archives-stat-value">{overview.counts.active_extended_missions_with_archives}</span>
              <span className="archives-stat-label">Extended missions with archives</span>
            </div>
            <div className="archives-stat-card">
              <span className="archives-stat-value">{overview.counts.failed_missions_with_records}</span>
              <span className="archives-stat-label">Failed landings (records only)</span>
            </div>
            <div className="archives-stat-card">
              <span className="archives-stat-value">{overview.counts.total_datasets}</span>
              <span className="archives-stat-label">Catalogue dataset records</span>
            </div>
            <div className="archives-stat-card">
              <span className="archives-stat-value">
                {overview.counts.instruments_with_verified_archives} / {overview.counts.total_instruments}
              </span>
              <span className="archives-stat-label">Instruments with verified archives</span>
            </div>
          </div>

          <div className="archives-breakdown-grid">
            <div className="archives-box">
              <span className="eyebrow">DATASETS BY CATEGORY</span>
              <ul className="archives-kv-list">
                {Object.entries(overview.counts.datasets_by_category).map(([cat, count]) => (
                  <li key={cat}>
                    <span>{ARCHIVE_CATEGORY_LABELS[cat as ArchiveProductCategory] ?? cat}</span>
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            </div>
            <div className="archives-box">
              <span className="eyebrow">DATASETS BY ACCESS STATUS</span>
              <ul className="archives-kv-list">
                {Object.entries(overview.counts.datasets_by_access_status).map(([st, count]) => (
                  <li key={st}>
                    <span>{ARCHIVE_ACCESS_LABELS[st as keyof typeof ARCHIVE_ACCESS_LABELS] ?? st}</span>
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            </div>
            <div className="archives-box">
              <span className="eyebrow">MISSIONS BY AGENCY</span>
              <ul className="archives-kv-list">
                {Object.entries(overview.counts.missions_by_agency).map(([ag, count]) => (
                  <li key={ag}>
                    <span>{ag}</span>
                    <strong>{count}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="archives-box">
            <span className="eyebrow">VERIFIED ARCHIVE SOURCE ORGANIZATIONS ({overview.sources.length})</span>
            <div className="archives-grid">
              {overview.sources.map((src) => (
                <div key={src.source_id} className="mission-inst-card" style={{ gap: 6, padding: 12 }}>
                  <strong>{src.name}</strong>
                  <div className="archives-badge-row">
                    <span className="a-badge tone-active">{ARCHIVE_ACCESS_LABELS[src.access_status]}</span>
                    <span className="a-badge">{ARCHIVE_RELIABILITY_LABELS[src.evidence_reliability]}</span>
                  </div>
                  <small>{src.description}</small>
                  {isSafeArchiveUrl(src.base_url) && (
                    <a
                      href={src.base_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mission-ext-link"
                      style={{ width: 'fit-content', marginTop: 4 }}
                    >
                      Open {src.short_name} ↗
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* HISTORICAL MISSIONS */}
      {subView === 'missions' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <form
            className="archives-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void loadMissions()
            }}
          >
            <label>
              Search
              <input
                type="search"
                className="archives-input"
                placeholder="Mission or instrument…"
                value={missionQuery}
                onChange={(e) => setMissionQuery(e.target.value)}
              />
            </label>
            <label>
              Agency
              <select className="archives-select" value={agencyFilter} onChange={(e) => setAgencyFilter(e.target.value)}>
                <option value="">All agencies</option>
                {agencyOptions.map((ag) => (
                  <option key={ag} value={ag}>
                    {ag}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Type
              <select className="archives-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All types</option>
                <option value="orbiter">Orbiter</option>
                <option value="rover">Rover</option>
                <option value="lander">Lander</option>
                <option value="orbiter_lander">Orbiter &amp; lander</option>
                <option value="helicopter">Helicopter</option>
              </select>
            </label>
            <label>
              Status
              <select className="archives-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="completed">Completed</option>
                <option value="ended">Mission ended</option>
                <option value="failed_at_landing">Failed at landing</option>
                <option value="failed_after_landing">No signal after landing</option>
                <option value="extended_mission">Extended mission</option>
              </select>
            </label>
            <label>
              Instrument code
              <input
                type="text"
                className="archives-input"
                placeholder="e.g. MOLA, HiRISE"
                value={instrumentFilter}
                onChange={(e) => setInstrumentFilter(e.target.value)}
              />
            </label>
            <label>
              Archive availability
              <select
                className="archives-select"
                value={availabilityFilter}
                onChange={(e) => setAvailabilityFilter(e.target.value)}
              >
                <option value="">Any access</option>
                <option value="verified_api">Verified API</option>
                <option value="official_download_resource">External download</option>
                <option value="official_external_catalogue">External catalogue</option>
                <option value="historical_info_only">Historical docs only</option>
              </select>
            </label>
            <button type="submit" className="secondary-action" disabled={missionsLoading}>
              Apply
            </button>
          </form>

          {missionsLoading && <p className="obs-state-banner" role="status">Filtering Mars missions…</p>}
          {missionsError && <p className="obs-state-banner is-warn" role="alert">{missionsError}</p>}

          {!missionsLoading && missions.length === 0 && (
            <p className="obs-state-banner">No Mars missions matched the applied archive filters.</p>
          )}

          <div className="archives-grid" role="group" aria-label="Historical Mars missions">
            {missions.map((m) => {
              const isSelected = selectedMissionDetail?.mission.mission_id === m.mission_id
              return (
                <button
                  key={m.mission_id}
                  type="button"
                  className={`archives-card-btn ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => void loadMissionDetail(m.mission_id)}
                >
                  <span className="eyebrow">
                    {m.agency} · {m.launch_date?.slice(0, 4) ?? '—'}–{m.end_date?.slice(0, 4) ?? 'ongoing'}
                  </span>
                  <h3>{m.name}</h3>
                  <p className="archives-card-desc">{m.summary}</p>
                  <div className="archives-badge-row">
                    <span className={`a-badge ${statusTone(m.mission_status)}`}>
                      <span aria-hidden="true">{ARCHIVE_MISSION_STATUS_SYMBOLS[m.mission_status]}</span>
                      {ARCHIVE_MISSION_STATUS_LABELS[m.mission_status]}
                    </span>
                    <span className="a-badge">{m.dataset_ids.length} archive record(s)</span>
                  </div>
                </button>
              )
            })}
          </div>

          {detailLoading && <p className="obs-state-banner" role="status">Loading mission archive record…</p>}

          {selectedMissionDetail && !detailLoading && (
            <div className="archives-box" role="region" aria-label={`${selectedMissionDetail.mission.name} archive details`}>
              <div className="mission-detail-head">
                <div>
                  <span className="eyebrow">
                    {selectedMissionDetail.mission.agency} · {selectedMissionDetail.mission.spacecraft_name}
                  </span>
                  <h3 style={{ margin: '4px 0' }}>{selectedMissionDetail.mission.name}</h3>
                </div>
                <div className="archives-badge-row">
                  <span className={`a-badge ${statusTone(selectedMissionDetail.mission.mission_status)}`}>
                    <span aria-hidden="true">{ARCHIVE_MISSION_STATUS_SYMBOLS[selectedMissionDetail.mission.mission_status]}</span>
                    {ARCHIVE_MISSION_STATUS_LABELS[selectedMissionDetail.mission.mission_status]}
                  </span>
                  {selectedMissionDetail.mission.active_mission_ref && onOpenActiveMissions && (
                    <button type="button" className="secondary-action" onClick={onOpenActiveMissions}>
                      View in Active Missions
                    </button>
                  )}
                </div>
              </div>

              <p className="obs-state-banner">{selectedMissionDetail.mission.archive_outcome_note}</p>

              <dl className="mission-meta-dl">
                <div>
                  <dt>Location</dt>
                  <dd>{selectedMissionDetail.mission.location_label}</dd>
                </div>
                <div>
                  <dt>Timeline</dt>
                  <dd>
                    Launch {selectedMissionDetail.mission.launch_date ?? 'N/A'} · Arrival{' '}
                    {selectedMissionDetail.mission.arrival_date ?? 'N/A'}
                    {selectedMissionDetail.mission.end_date ? ` · End ${selectedMissionDetail.mission.end_date}` : ' · Ongoing'}
                  </dd>
                </div>
                <div>
                  <dt>Status verified</dt>
                  <dd>
                    {selectedMissionDetail.mission.status_verification_date}
                    {isSafeArchiveUrl(selectedMissionDetail.mission.status_source_url) && (
                      <>
                        {' · '}
                        <a
                          href={selectedMissionDetail.mission.status_source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mission-ext-link"
                          aria-label={`Official status source for ${selectedMissionDetail.mission.name} (opens in a new tab)`}
                        >
                          Status source ↗
                        </a>
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Attribution</dt>
                  <dd>{selectedMissionDetail.mission.attribution}</dd>
                </div>
              </dl>

              <div>
                <span className="eyebrow">VERIFIED HISTORICAL TIMELINE</span>
                <ol className="archives-timeline" style={{ marginTop: 8 }}>
                  {selectedMissionDetail.mission.milestones.map((ms) => (
                    <li key={`${ms.milestone_kind}-${ms.date_label}-${ms.title}`}>
                      <div className="archives-timeline-head">
                        <span className="a-badge">{ARCHIVE_MILESTONE_LABELS[ms.milestone_kind]}</span>
                        <strong>{ms.date_label}</strong>
                        <span>{ms.title}</span>
                      </div>
                      <small style={{ color: 'var(--muted)' }}>{ms.detail}</small>
                    </li>
                  ))}
                </ol>
              </div>

              <div>
                <span className="eyebrow">ASSOCIATED ARCHIVE DATASETS ({selectedMissionDetail.datasets.length})</span>
                <div className="archives-grid" style={{ marginTop: 8 }}>
                  {selectedMissionDetail.datasets.map((ds) => (
                    <div key={ds.archive_id} className="mission-inst-card" style={{ gap: 6, padding: 12 }}>
                      <strong>{ds.title}</strong>
                      <div className="archives-badge-row">
                        <span className="a-badge tone-active">{ARCHIVE_ACCESS_LABELS[ds.access_status]}</span>
                        <span className="a-badge">{ARCHIVE_EVIDENCE_LABELS[ds.evidence_classification]}</span>
                      </div>
                      <small>{ds.description}</small>
                      <small>Period: {ds.observation_period_label}</small>
                      <div className="mission-links-row">
                        {isSafeArchiveUrl(ds.external_url) && (
                          <a
                            href={ds.external_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mission-ext-link"
                          >
                            Open archive ↗
                          </a>
                        )}
                        {ds.marsight_catalogue_collection && onOpenCatalogue && (
                          <button type="button" className="secondary-action" onClick={onOpenCatalogue}>
                            Open in Resource Catalogue
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* INSTRUMENTS */}
      {subView === 'instruments' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <form
            className="archives-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void loadInstruments()
            }}
          >
            <label>
              Search instrument
              <input
                type="search"
                className="archives-input"
                placeholder="e.g. MOLA, CRISM, APXS…"
                value={instQuery}
                onChange={(e) => setInstQuery(e.target.value)}
              />
            </label>
            <label>
              Mission ID
              <input
                type="text"
                className="archives-input"
                placeholder="e.g. mro, phoenix"
                value={instMissionFilter}
                onChange={(e) => setInstMissionFilter(e.target.value)}
              />
            </label>
            <label>
              Archive available
              <select
                className="archives-select"
                value={instAvailFilter}
                onChange={(e) => setInstAvailFilter(e.target.value as 'all' | 'true' | 'false')}
              >
                <option value="all">All</option>
                <option value="true">Yes (archive verified)</option>
                <option value="false">No surface archive</option>
              </select>
            </label>
            <button type="submit" className="secondary-action" disabled={instrumentsLoading}>
              Apply
            </button>
          </form>

          {instrumentsLoading && <p className="obs-state-banner" role="status">Loading instruments…</p>}
          {instrumentsError && <p className="obs-state-banner is-warn" role="alert">{instrumentsError}</p>}

          <div className="archives-grid">
            {instruments.map((inst) => (
              <div key={inst.instrument_id} className="mission-inst-card" style={{ padding: 12, gap: 6 }}>
                <span className="eyebrow">{inst.mission_name}</span>
                <strong>
                  {inst.code} — {inst.name}
                </strong>
                <div className="archives-badge-row">
                  <span className="a-badge">{inst.instrument_type.replace(/_/g, ' ')}</span>
                  <span className={`a-badge ${inst.archive_available ? 'tone-active' : 'tone-warn'}`}>
                    {inst.archive_available ? 'Archive available' : 'No surface archive'}
                  </span>
                </div>
                <small>{inst.scientific_purpose}</small>
                {inst.note && <small style={{ fontStyle: 'italic' }}>{inst.note}</small>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DATASETS & PROVENANCE */}
      {subView === 'datasets' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <form
            className="archives-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void loadDatasets()
            }}
          >
            <label>
              Search dataset
              <input
                type="search"
                className="archives-input"
                placeholder="Title, dataset ID, mission…"
                value={dsQuery}
                onChange={(e) => setDsQuery(e.target.value)}
              />
            </label>
            <label>
              Category
              <select
                className="archives-select"
                value={dsCategoryFilter}
                onChange={(e) => setDsCategoryFilter(e.target.value)}
              >
                <option value="">All categories</option>
                {Object.entries(ARCHIVE_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Source org
              <select
                className="archives-select"
                value={dsSourceFilter}
                onChange={(e) => setDsSourceFilter(e.target.value)}
              >
                <option value="">All sources</option>
                {(overview?.sources ?? []).map((s) => (
                  <option key={s.source_id} value={s.source_id}>
                    {s.short_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Access status
              <select
                className="archives-select"
                value={dsAccessFilter}
                onChange={(e) => setDsAccessFilter(e.target.value)}
              >
                <option value="">All access</option>
                {Object.entries(ARCHIVE_ACCESS_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Evidence class
              <select
                className="archives-select"
                value={dsEvidenceFilter}
                onChange={(e) => setDsEvidenceFilter(e.target.value)}
              >
                <option value="">All classes</option>
                {Object.entries(ARCHIVE_EVIDENCE_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mission ID
              <input
                type="text"
                className="archives-input"
                placeholder="Optional ID"
                value={dsMissionFilter}
                onChange={(e) => setDsMissionFilter(e.target.value)}
              />
            </label>
            <button type="submit" className="secondary-action" disabled={datasetsLoading}>
              Apply
            </button>
          </form>

          {datasetsLoading && <p className="obs-state-banner" role="status">Loading archive datasets…</p>}
          {datasetsError && <p className="obs-state-banner is-warn" role="alert">{datasetsError}</p>}

          {!datasetsLoading && datasets.length === 0 && (
            <p className="obs-state-banner">No archive datasets matched the applied filters.</p>
          )}

          <div className="archives-grid" role="group" aria-label="Archive datasets">
            {datasets.map((ds) => {
              const isSelected = selectedDataset?.archive_id === ds.archive_id
              return (
                <button
                  key={ds.archive_id}
                  type="button"
                  className={`archives-card-btn ${isSelected ? 'is-selected' : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedDataset(ds)}
                >
                  <span className="eyebrow">
                    {ds.mission_name} · {ARCHIVE_CATEGORY_LABELS[ds.product_category]}
                  </span>
                  <h4>{ds.title}</h4>
                  <p className="archives-card-desc">{ds.description}</p>
                  <div className="archives-badge-row">
                    <span className="a-badge tone-active">{ARCHIVE_ACCESS_LABELS[ds.access_status]}</span>
                    <span className="a-badge">{ARCHIVE_EVIDENCE_LABELS[ds.evidence_classification]}</span>
                  </div>
                </button>
              )
            })}
          </div>

          {selectedDataset && (
            <div className="archives-box" role="region" aria-label={`Provenance for ${selectedDataset.title}`}>
              <div className="mission-detail-head">
                <div>
                  <span className="eyebrow">PROVENANCE &amp; VERIFICATION RECORD</span>
                  <h3 style={{ margin: '4px 0' }}>{selectedDataset.title}</h3>
                </div>
                <button type="button" className="secondary-action" onClick={() => setSelectedDataset(null)}>
                  Close provenance
                </button>
              </div>
              <dl className="mission-meta-dl">
                <div>
                  <dt>Dataset ID</dt>
                  <dd>{selectedDataset.dataset_id ?? 'Not assigned (documentation record)'}</dd>
                </div>
                <div>
                  <dt>Organisation</dt>
                  <dd>{selectedDataset.source_organization}</dd>
                </div>
                <div>
                  <dt>Observation period</dt>
                  <dd>{selectedDataset.observation_period_label}</dd>
                </div>
                <div>
                  <dt>Spatial coverage</dt>
                  <dd>{selectedDataset.spatial_coverage_label ?? 'Not specified / varies'}</dd>
                </div>
                <div>
                  <dt>Evidence classification</dt>
                  <dd>{ARCHIVE_EVIDENCE_LABELS[selectedDataset.evidence_classification]}</dd>
                </div>
                <div>
                  <dt>Limitations</dt>
                  <dd>{selectedDataset.limitations.join(' ')}</dd>
                </div>
              </dl>
              <div className="mission-links-row">
                {isSafeArchiveUrl(selectedDataset.external_url) && (
                  <a
                    href={selectedDataset.external_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mission-ext-link"
                  >
                    Open official archive ↗
                  </a>
                )}
                {isSafeArchiveUrl(selectedDataset.official_source_url) && (
                  <a
                    href={selectedDataset.official_source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mission-ext-link"
                  >
                    Official mission source ↗
                  </a>
                )}
                {selectedDataset.marsight_catalogue_collection && onOpenCatalogue && (
                  <button type="button" className="secondary-action" onClick={onOpenCatalogue}>
                    Open in Resource Catalogue
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECONDARY HISTORICAL MEDIA (NASA Image & Video Library API) */}
      {subView === 'media' && (
        <div style={{ display: 'grid', gap: 14 }}>
          <p className="obs-state-banner is-warn" role="note">
            <strong>Secondary historical media only:</strong> Results from NASA&apos;s Image and Video Library API are
            public-release / educational photographs — <strong>NOT</strong> calibrated PDS primary science data.
            Catalog dates reflect library ingestion, not necessarily Mars acquisition time.
          </p>

          <form
            className="archives-controls"
            onSubmit={(e) => {
              e.preventDefault()
              void runMediaSearch(mediaQuery)
            }}
          >
            <label>
              Search NASA Image &amp; Video Library
              <input
                type="search"
                className="archives-input"
                placeholder="e.g. Viking Lander, Sojourner, Phoenix…"
                value={mediaQuery}
                onChange={(e) => setMediaQuery(e.target.value)}
              />
            </label>
            <button type="submit" className="secondary-action" disabled={mediaLoading}>
              {mediaLoading ? 'Searching…' : 'Search media'}
            </button>
          </form>

          {mediaError && (
            <p className="obs-state-banner is-warn" role="alert">
              {mediaError}
            </p>
          )}

          {mediaResponse && !mediaLoading && (
            <>
              <p className={`obs-state-banner ${mediaResponse.is_stale_fallback || mediaResponse.access_status === 'temporarily_unavailable' ? 'is-warn' : ''}`} role="status">
                {formatArchiveRetrievalMode(mediaResponse.retrieval_mode)} · {mediaResponse.items.length} shown
                {mediaResponse.total_hits != null ? ` of ${mediaResponse.total_hits.toLocaleString()} library matches` : ''}
                {mediaResponse.retrieved_at_utc ? ` · Last retrieved: ${mediaResponse.retrieved_at_utc}` : ''}.{' '}
                {mediaResponse.evidence_note}
              </p>

              {mediaResponse.items.length === 0 && (
                <p className="obs-state-banner">No historical media items matched your search.</p>
              )}

              <div className="archives-media-grid">
                {mediaResponse.items.map((item) => (
                  <article key={item.nasa_id} className="archives-media-card">
                    <div className="archives-media-thumb-wrap">
                      <SafeArchiveImage url={item.thumbnail_url} alt={item.title} />
                    </div>
                    <div className="archives-media-body">
                      <strong>{item.title}</strong>
                      <span className="obs-card-id">NASA ID: {item.nasa_id}</span>
                      <span className="a-badge" style={{ width: 'fit-content' }}>
                        {ARCHIVE_EVIDENCE_LABELS[item.evidence_classification]}
                      </span>
                      <small>
                        Catalog date: {item.library_catalog_date_utc ?? item.library_catalog_date_raw ?? 'Unspecified'}
                      </small>
                      {item.center && <small>Center: {item.center}</small>}
                      {isSafeArchiveUrl(item.source_page_url) && (
                        <a
                          href={item.source_page_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mission-ext-link"
                          style={{ marginTop: 4, width: 'fit-content' }}
                        >
                          NASA Library record ↗
                        </a>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
