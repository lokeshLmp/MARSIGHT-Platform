import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import { getMarsRegionById, type MarsRegionId, type ScienceTarget } from '../shared/marsRegions'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { EVIDENCE_CATEGORY_LABELS } from '../shared/scientificEvidence'
import { DISTANCE_UNAVAILABLE_UNVERIFIED_MSG } from './scienceTargetIntelligence'
import { MarsightMark } from '../shared/ui/MarsightMark'
import type { MarsLayerDefinition } from './marsBasemaps'
import type { ExplorationLevelId } from './marsExplorationLevels'
import {
  buildUnifiedMissionContext,
  formatMissionBriefingJson,
  formatMissionBriefingMarkdown,
  SIM3292_SAFETY_DISCLAIMER,
  type EvidenceSourceStatus,
} from './missionBriefing'
import type { RouteWaypoint } from './MissionPlanner'
import {
  formatEffortStatusLabel,
  formatLegCoverageBreakdown,
  formatLegDtmLabel,
  formatMeasuredEffortDisplay,
  formatStacCandidateStatLine,
} from './missionState'
import type {
  ElevationProfile,
  GeologyIdentifyResult,
  MarsEphemerisResult,
  MarsSolCurveResult,
  RouteEvaluationResult,
  TerrainWindowAnalysis,
} from './terrainApi'
import type { CogAnalysisTarget } from './TerrainExplorer'
import { streamIntelligenceQuery, type IntelligenceStreamEvent } from './intelligenceApi'
import {
  buildScientificContext,
  createNewConversation,
  formatResponseAsMarkdown,
  getSuggestedResearchQuestions,
  loadSavedConversations,
  MAX_MESSAGES_PER_CONVERSATION,
  saveConversations,
  type IntelligenceConversation,
  type IntelligenceQueryResponse,
  type StoredIntelligenceMessage,
} from './intelligenceStore'
import {
  formatExtremumCount,
  formatRefinementTruncationDisclosure,
  ILLUMINATION_REGIME_LABELS,
} from './solCurveFormatting'
import { SafeMarkdown } from './SafeMarkdown'
import { ActiveMissionsPanel } from './ActiveMissionsPanel'
import { MissionArchivesPanel } from './MissionArchivesPanel'
import { MarsEnvironmentPanel } from './MarsEnvironmentPanel'
import './mars-intelligence-workspace.css'

interface MarsIntelligenceWorkspaceProps {
  connectivity: ConnectivitySnapshot & { retry: () => void }
  activeRegionId?: MarsRegionId
  selectedCoord: MarsCoordinate | null
  explorationLevel: ExplorationLevelId
  cameraAltitudeKm: number
  activeLayer: MarsLayerDefinition
  selectedCogTarget: CogAnalysisTarget | null
  latestTerrainWindow: TerrainWindowAnalysis | null
  latestProfile: ElevationProfile | null
  routeWaypoints: RouteWaypoint[]
  selectedScienceTarget?: ScienceTarget | null
  discoveredItemIds: string[]
  routeEvaluation?: RouteEvaluationResult | null
  routeEvaluationError?: string | null
  routeEvaluationRegionId?: MarsRegionId | null
  routeEvaluationWaypointKey?: string | null
  routeEvaluationDtmKey?: string | null
  activeDtmKey?: string | null
  geologyResult?: GeologyIdentifyResult | null
  geologyError?: string | null
  geologyRegionId?: MarsRegionId | null
  ephemResult?: MarsEphemerisResult | null
  ephemError?: string | null
  ephemRegionId?: MarsRegionId | null
  solCurve?: MarsSolCurveResult | null
  solCurveError?: string | null
  solCurveRegionId?: MarsRegionId | null
  onOpenView: (view: 'map' | 'terrain' | 'planner' | 'resources') => void
}

function evidenceStatusLabel(status: EvidenceSourceStatus): string {
  if (status === 'available') return 'Available'
  if (status === 'partial') return 'Partial'
  if (status === 'error') return 'Error'
  if (status === 'stale') return 'Stale'
  return 'Unavailable'
}

function downloadBriefingFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

interface ProgressStep {
  id: string
  label: string
  status: 'running' | 'ok' | 'unavailable' | 'skipped'
  detail?: string
}

export function MarsIntelligenceWorkspace({
  connectivity,
  activeRegionId = 'jezero',
  selectedCoord,
  explorationLevel,
  cameraAltitudeKm,
  activeLayer,
  selectedCogTarget,
  latestTerrainWindow,
  latestProfile,
  routeWaypoints,
  selectedScienceTarget = null,
  discoveredItemIds,
  routeEvaluation = null,
  routeEvaluationError = null,
  routeEvaluationRegionId = null,
  routeEvaluationWaypointKey = null,
  routeEvaluationDtmKey = null,
  activeDtmKey = null,
  geologyResult = null,
  geologyError = null,
  geologyRegionId = null,
  ephemResult = null,
  ephemError = null,
  ephemRegionId = null,
  solCurve = null,
  solCurveError = null,
  solCurveRegionId = null,
  onOpenView,
}: MarsIntelligenceWorkspaceProps) {
  const activeRegion = useMemo(() => getMarsRegionById(activeRegionId), [activeRegionId])
  const suggestedQuestions = useMemo(() => getSuggestedResearchQuestions(activeRegion), [activeRegion])
  const [workspaceTab, setWorkspaceTab] = useState<'research' | 'missions' | 'archives' | 'environment'>('research')
  const [showBriefingPreview, setShowBriefingPreview] = useState(false)
  const [briefingCopied, setBriefingCopied] = useState(false)
  const [conversations, setConversations] = useState<IntelligenceConversation[]>(() => loadSavedConversations())
  const [activeConversationId, setActiveConversationId] = useState<string>(() => loadSavedConversations()[0]?.id ?? '')
  const [draft, setDraft] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([])
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const abortRef = useRef<AbortController | null>(null)
  const messagesScrollRef = useRef<HTMLDivElement | null>(null)

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? conversations[0],
    [conversations, activeConversationId],
  )

  useEffect(() => {
    saveConversations(conversations)
  }, [conversations])

  useEffect(() => {
    const el = messagesScrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [activeConversation?.messages.length, progressSteps.length])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const contextPayload = useMemo(
    () =>
      buildScientificContext({
        selectedCoord,
        explorationLevel,
        cameraAltitudeKm,
        activeLayer,
        selectedItemId:
          selectedCogTarget?.itemId ??
          latestTerrainWindow?.product?.item_id ??
          latestTerrainWindow?.item_id ??
          latestProfile?.product?.item_id ??
          latestProfile?.item_id ??
          null,
        selectedCollection:
          selectedCogTarget?.collection ??
          latestTerrainWindow?.product?.collection ??
          latestTerrainWindow?.collection ??
          latestProfile?.product?.collection ??
          latestProfile?.collection ??
          null,
        terrainWindow: latestTerrainWindow,
        elevationProfile: latestProfile,
        waypoints: routeWaypoints,
        discoveredItemIds,
      }),
    [
      selectedCoord,
      explorationLevel,
      cameraAltitudeKm,
      activeLayer,
      selectedCogTarget,
      latestTerrainWindow,
      latestProfile,
      routeWaypoints,
      discoveredItemIds,
    ],
  )

  const apiOnline = connectivity.phase === 'online' || connectivity.phase === 'degraded'
  const claudeEnabled = Boolean(connectivity.health?.ai?.enabled)

  const missionContext = useMemo(
    () =>
      buildUnifiedMissionContext({
        region: activeRegion,
        waypoints: routeWaypoints,
        selectedScienceTarget,
        routeEvaluation,
        routeEvaluationError,
        routeEvaluationRegionId,
        routeEvaluationWaypointKey,
        routeEvaluationDtmKey,
        activeDtmKey,
        geologyResult,
        geologyError,
        geologyRegionId,
        geologyCoord: selectedCoord,
        ephemResult,
        ephemError,
        ephemRegionId,
        solCurve,
        solCurveError,
        solCurveRegionId,
        latestTerrainWindow,
        latestProfile,
        apiStatus: {
          phase: connectivity.phase,
          targetApiBase: connectivity.targetApiBase,
          claudeEnabled,
        },
      }),
    [
      activeRegion,
      routeWaypoints,
      selectedScienceTarget,
      routeEvaluation,
      routeEvaluationError,
      routeEvaluationRegionId,
      routeEvaluationWaypointKey,
      routeEvaluationDtmKey,
      activeDtmKey,
      geologyResult,
      geologyError,
      geologyRegionId,
      selectedCoord,
      ephemResult,
      ephemError,
      ephemRegionId,
      solCurve,
      solCurveError,
      solCurveRegionId,
      latestTerrainWindow,
      latestProfile,
      connectivity.phase,
      connectivity.targetApiBase,
      claudeEnabled,
    ],
  )

  const briefingMarkdown = useMemo(
    () =>
      formatMissionBriefingMarkdown(missionContext, {
        environmentProfile: activeRegion.environmentProfile,
      }),
    [missionContext, activeRegion.environmentProfile],
  )

  const handleCopyMissionBriefing = async () => {
    try {
      await navigator.clipboard.writeText(briefingMarkdown)
      setBriefingCopied(true)
      globalThis.setTimeout(() => setBriefingCopied(false), 2200)
    } catch {
      /* Clipboard unavailable in non-secure context. */
    }
  }

  const handleNewConversation = useCallback(() => {
    if (isStreaming) {
      abortRef.current?.abort()
    }
    const created = createNewConversation()
    setConversations((prev) => [created, ...prev])
    setActiveConversationId(created.id)
    setProgressSteps([])
    setStatusMessage(null)
  }, [isStreaming])

  const handleClearCurrentConversation = useCallback(() => {
    if (isStreaming || !activeConversation) return
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConversation.id
          ? { ...c, title: 'New research session', updatedAt: new Date().toISOString(), messages: [] }
          : c,
      ),
    )
    setProgressSteps([])
    setStatusMessage(null)
  }, [activeConversation, isStreaming])

  const handleDeleteConversation = useCallback(
    (id: string) => {
      if (isStreaming) return
      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== id)
        if (remaining.length === 0) {
          const fresh = createNewConversation()
          setActiveConversationId(fresh.id)
          return [fresh]
        }
        if (id === activeConversation?.id) {
          setActiveConversationId(remaining[0].id)
        }
        return remaining
      })
    },
    [activeConversation?.id, isStreaming],
  )

  const handleStreamEvent = useCallback((event: IntelligenceStreamEvent) => {
    if (event.type === 'status') {
      setStatusMessage(event.message)
    } else if (event.type === 'tool_start') {
      setProgressSteps((prev) => [
        ...prev,
        { id: event.tool, label: event.label, status: 'running' },
      ])
    } else if (event.type === 'tool_result') {
      setProgressSteps((prev) => {
        const exists = prev.some((p) => p.id === event.tool)
        if (!exists) {
          return [
            ...prev,
            {
              id: event.tool,
              label: `${event.tool} (${event.elapsed_ms.toFixed(0)} ms)`,
              status: event.status,
              detail: event.summary,
            },
          ]
        }
        return prev.map((p) =>
          p.id === event.tool
            ? {
                ...p,
                label: `${event.tool} (${event.elapsed_ms.toFixed(0)} ms)`,
                status: event.status,
                detail: event.summary,
              }
            : p,
        )
      })
    }
  }, [])

  const submitQuestion = useCallback(
    async (rawText: string) => {
      const question = rawText.trim()
      if (!question || isStreaming || !activeConversation) return

      const targetConvId = activeConversation.id
      const userMsg: StoredIntelligenceMessage = {
        id: `msg-${Date.now()}-u`,
        role: 'user',
        content: question,
        createdAt: new Date().toISOString(),
      }

      const priorHistory = activeConversation.messages
        .filter((m) => !m.error)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 1800) }))

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                title: c.messages.length === 0 ? question.slice(0, 56) : c.title,
                updatedAt: new Date().toISOString(),
                messages: [...c.messages, userMsg].slice(-MAX_MESSAGES_PER_CONVERSATION),
              }
            : c,
        ),
      )

      setDraft('')
      setIsStreaming(true)
      setProgressSteps([])
      setStatusMessage('Initializing scientific tool selection…')

      const controller = new AbortController()
      abortRef.current = controller

      try {
        const result: IntelligenceQueryResponse = await streamIntelligenceQuery(
          {
            question,
            conversation_id: targetConvId,
            history: priorHistory,
            context: contextPayload,
          },
          {
            signal: controller.signal,
            onEvent: handleStreamEvent,
          },
        )

        const assistantMsg: StoredIntelligenceMessage = {
          id: `msg-${Date.now()}-a`,
          role: 'assistant',
          content: result.structured.direct_answer,
          createdAt: new Date().toISOString(),
          response: result,
        }

        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  updatedAt: new Date().toISOString(),
                  messages: [...c.messages, assistantMsg].slice(-MAX_MESSAGES_PER_CONVERSATION),
                }
              : c,
          ),
        )
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          const cancelledMsg: StoredIntelligenceMessage = {
            id: `msg-${Date.now()}-c`,
            role: 'assistant',
            content: 'Query cancelled before completion.',
            createdAt: new Date().toISOString(),
            error: 'Request cancelled by researcher.',
          }
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvId
                ? { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages, cancelledMsg] }
                : c,
            ),
          )
        } else {
          const message = err instanceof Error ? err.message : 'Unable to complete the intelligence query.'
          const errMsg: StoredIntelligenceMessage = {
            id: `msg-${Date.now()}-e`,
            role: 'assistant',
            content: message,
            createdAt: new Date().toISOString(),
            error: message,
          }
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvId
                ? { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages, errMsg] }
                : c,
            ),
          )
        }
      } finally {
        abortRef.current = null
        setIsStreaming(false)
        setStatusMessage(null)
      }
    },
    [activeConversation, contextPayload, handleStreamEvent, isStreaming],
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void submitQuestion(draft)
    }
  }

  const handleCopyResponse = async (msg: StoredIntelligenceMessage) => {
    if (!msg.response) return
    const text = formatResponseAsMarkdown(msg.response.structured, msg.response.citations, msg.response.verification_notice)
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(msg.id)
      globalThis.setTimeout(() => setCopiedId((curr) => (curr === msg.id ? null : curr)), 2200)
    } catch {
      /* Clipboard unavailable in non-secure context. */
    }
  }

  return (
    <div className="intel-workspace" aria-label="MARSIGHT Intelligence workspace">
      <div className="intel-ws-header">
        <div className="intel-ws-titleblock">
          <div className="intel-ws-brandrow">
            <MarsightMark size={30} className="intel-ws-mark" />
            <div>
              <span className="eyebrow warm">SCIENTIFIC INTELLIGENCE WORKSPACE</span>
              <h1>MARSIGHT Intelligence</h1>
            </div>
          </div>
          <p className="intel-ws-subtitle">
            Tool-grounded planetary investigation backed by live USGS Astrogeology STAC discovery, remote COG
            headers/profiles, registered DTM provenance, and optional server-side Claude synthesis.
          </p>
        </div>

        <div className="intel-ws-actions">
          <span
            className={`intel-provider-badge ${claudeEnabled ? 'enabled' : 'disabled'}`}
            title={
              claudeEnabled
                ? `Server Claude model active: ${connectivity.health?.ai?.model}`
                : 'MARSIGHT_CLAUDE_ENABLED=false; executing deterministic STAC/COG retrieval and evidence structuring only.'
            }
          >
            <i />
            {claudeEnabled
              ? `CLAUDE ACTIVE · ${connectivity.health?.ai?.model}`
              : 'EVIDENCE ENGINE · CLAUDE DISABLED'}
          </span>
          {workspaceTab === 'research' && (
            <>
              <button type="button" className="secondary-action" onClick={handleNewConversation}>
                + New conversation
              </button>
              <button
                type="button"
                className="intel-clear-btn"
                onClick={handleClearCurrentConversation}
                disabled={isStreaming || !activeConversation?.messages.length}
              >
                Clear thread
              </button>
            </>
          )}
        </div>
      </div>

      <div className="workspace-mode-tabs" role="tablist" aria-label="Intelligence workspace mode">
        <button
          type="button"
          role="tab"
          id="ws-tab-research"
          aria-selected={workspaceTab === 'research'}
          aria-controls="ws-panel-research"
          tabIndex={workspaceTab === 'research' ? 0 : -1}
          className={`workspace-mode-tab ${workspaceTab === 'research' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('research')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              setWorkspaceTab('missions')
              document.getElementById('ws-tab-missions')?.focus()
            } else if (e.key === 'ArrowLeft' || e.key === 'End') {
              e.preventDefault()
              setWorkspaceTab('environment')
              document.getElementById('ws-tab-environment')?.focus()
            } else if (e.key === 'Home') {
              e.preventDefault()
              setWorkspaceTab('research')
            }
          }}
        >
          Mission Brief &amp; Research
        </button>
        <button
          type="button"
          role="tab"
          id="ws-tab-missions"
          aria-selected={workspaceTab === 'missions'}
          aria-controls="ws-panel-missions"
          tabIndex={workspaceTab === 'missions' ? 0 : -1}
          className={`workspace-mode-tab ${workspaceTab === 'missions' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('missions')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              setWorkspaceTab('archives')
              document.getElementById('ws-tab-archives')?.focus()
            } else if (e.key === 'ArrowLeft' || e.key === 'Home') {
              e.preventDefault()
              setWorkspaceTab('research')
              document.getElementById('ws-tab-research')?.focus()
            } else if (e.key === 'End') {
              e.preventDefault()
              setWorkspaceTab('environment')
              document.getElementById('ws-tab-environment')?.focus()
            }
          }}
        >
          Active Mars Missions
        </button>
        <button
          type="button"
          role="tab"
          id="ws-tab-archives"
          aria-selected={workspaceTab === 'archives'}
          aria-controls="ws-panel-archives"
          tabIndex={workspaceTab === 'archives' ? 0 : -1}
          className={`workspace-mode-tab ${workspaceTab === 'archives' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('archives')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'End') {
              e.preventDefault()
              setWorkspaceTab('environment')
              document.getElementById('ws-tab-environment')?.focus()
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault()
              setWorkspaceTab('missions')
              document.getElementById('ws-tab-missions')?.focus()
            } else if (e.key === 'Home') {
              e.preventDefault()
              setWorkspaceTab('research')
              document.getElementById('ws-tab-research')?.focus()
            }
          }}
        >
          Mission Archives
        </button>
        <button
          type="button"
          role="tab"
          id="ws-tab-environment"
          aria-selected={workspaceTab === 'environment'}
          aria-controls="ws-panel-environment"
          tabIndex={workspaceTab === 'environment' ? 0 : -1}
          className={`workspace-mode-tab ${workspaceTab === 'environment' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('environment')}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'Home') {
              e.preventDefault()
              setWorkspaceTab('research')
              document.getElementById('ws-tab-research')?.focus()
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault()
              setWorkspaceTab('archives')
              document.getElementById('ws-tab-archives')?.focus()
            } else if (e.key === 'End') {
              e.preventDefault()
              setWorkspaceTab('environment')
            }
          }}
        >
          Environment
        </button>
      </div>

      {!apiOnline && (
        <div className="intel-offline-banner" role="alert">
          <div>
            <strong>MARSIGHT Backend API unavailable</strong>
            <p>
              STAC dataset search, remote COG tools, active mission feeds, mission archives, and environment intelligence
              require the backend API ({connectivity.targetApiBase}). Core Mars globe exploration remains operational.
            </p>
          </div>
          <button type="button" className="secondary-action" onClick={connectivity.retry}>
            Reconnect API
          </button>
        </div>
      )}

      {workspaceTab === 'missions' ? (
        <div role="tabpanel" id="ws-panel-missions" aria-labelledby="ws-tab-missions">
          <ActiveMissionsPanel onOpenCatalogue={() => onOpenView('resources')} />
        </div>
      ) : workspaceTab === 'archives' ? (
        <div role="tabpanel" id="ws-panel-archives" aria-labelledby="ws-tab-archives">
          <MissionArchivesPanel
            onOpenActiveMissions={() => setWorkspaceTab('missions')}
            onOpenCatalogue={() => onOpenView('resources')}
          />
        </div>
      ) : workspaceTab === 'environment' ? (
        <div role="tabpanel" id="ws-panel-environment" aria-labelledby="ws-tab-environment">
          <MarsEnvironmentPanel
            onOpenActiveMissions={() => setWorkspaceTab('missions')}
            onOpenArchives={() => setWorkspaceTab('archives')}
            onOpenCatalogue={() => onOpenView('resources')}
          />
        </div>
      ) : (
        <div role="tabpanel" id="ws-panel-research" aria-labelledby="ws-tab-research">

      {/* P3-P0 Unified Mission Context (Route + Terrain + SIM 3292 Geology + Mars24 Ephemeris) */}
      <section className="mission-ctx-shell" aria-label="Unified mission intelligence context">
        <div className="mission-ctx-header">
          <div>
            <span className="eyebrow warm">UNIFIED MISSION CONTEXT · {activeRegion.shortName.toUpperCase()}</span>
            <h2>Integrated scientific evidence &amp; deterministic briefing</h2>
            <p className="mission-ctx-lead">
              Combines existing route evaluation, USGS SIM 3292 regional geology, and NASA GISS Mars24 solar geometry
              without duplicating calculations or inventing missing data.
            </p>
          </div>
          <div className="mission-ctx-actions">
            <button
              type="button"
              className="secondary-action"
              onClick={() => setShowBriefingPreview((prev) => !prev)}
            >
              {showBriefingPreview ? 'Hide briefing' : 'Preview .md'}
            </button>
            <button type="button" className="secondary-action" onClick={() => void handleCopyMissionBriefing()}>
              {briefingCopied ? 'Copied ✓' : 'Copy .md'}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() =>
                downloadBriefingFile(
                  `marsight-briefing-${activeRegion.id}.md`,
                  briefingMarkdown,
                  'text/markdown;charset=utf-8',
                )
              }
            >
              Download .md
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() =>
                downloadBriefingFile(
                  `marsight-briefing-${activeRegion.id}.json`,
                  formatMissionBriefingJson(missionContext, activeRegion.environmentProfile, routeWaypoints),
                  'application/json;charset=utf-8',
                )
              }
            >
              Export .json
            </button>
          </div>
        </div>

        <div className="mission-completeness-strip" role="list" aria-label="Evidence source completeness">
          {missionContext.evidence_completeness.slice(0, 5).map((entry) => (
            <span
              key={entry.id}
              role="listitem"
              className={`ev-pill ev-${entry.status}`}
              title={`${entry.label}: ${entry.summary}`}
            >
              <i aria-hidden="true" />
              <strong>{entry.label.split(' (')[0].replace('Route & DTM Terrain Evaluation', 'Route & DTM').replace('Geological Context', 'SIM 3292').replace('Solar & Seasonal Context', 'Mars24').replace('Terrain Explorer ', '')}</strong>
              <span>{evidenceStatusLabel(entry.status)}</span>
            </span>
          ))}
        </div>

        {missionContext.selected_science_target && (
          <p className="mission-ctx-meta" role="status" aria-label="Focused science target context">
            <strong>Focused inspector target:</strong> {missionContext.selected_science_target.name} (
            {EVIDENCE_CATEGORY_LABELS[missionContext.selected_science_target.evidence_category]}) ·{' '}
            {missionContext.selected_science_target.in_active_route === true
              ? 'Linked to active route'
              : missionContext.selected_science_target.in_active_route === false
                ? 'Reference only (NOT in active route)'
                : missionContext.selected_science_target.distance_unavailable_reason ??
                  DISTANCE_UNAVAILABLE_UNVERIFIED_MSG}
          </p>
        )}

        <div className="mission-ctx-grid">
          {/* 1. Route & Terrain Evidence */}
          <article className="mission-ctx-card">
            <div className="mission-ctx-card-head">
              <div>
                <span className="eyebrow">ROUTE &amp; TERRAIN EVIDENCE</span>
                <h3>
                  {missionContext.route_evidence
                    ? missionContext.route_evidence.route_name
                    : 'No active route evaluation'}
                </h3>
              </div>
              <span className={`ev-tag ev-${missionContext.evidence_completeness[0].status}`}>
                {evidenceStatusLabel(missionContext.evidence_completeness[0].status)}
              </span>
            </div>

            {missionContext.route_evidence ? (
              (() => {
                const re = missionContext.route_evidence
                return (
                  <div className="mission-ctx-body">
                    <div className="mission-ctx-kv">
                      <div>
                        <span>Classification</span>
                        <strong>{re.overall_classification}</strong>
                      </div>
                      <div>
                        <span>DTM Source</span>
                        <strong>
                          {re.distinct_dtms.length > 1
                            ? `Multiple DTMs (${re.distinct_dtms.length})`
                            : re.distinct_dtms[0]?.item_id ?? 'None'}
                        </strong>
                      </div>
                      <div>
                        <span>Sampled Valid Pixels</span>
                        <strong>
                          {(re.sampled_valid_coverage_fraction * 100).toFixed(1)}% ({re.valid_samples ?? 0}/
                          {re.requested_samples ?? 0})
                        </strong>
                      </div>
                      <div>
                        <span>Measured Effort</span>
                        <strong>{formatMeasuredEffortDisplay(re.measured_terrain_effort_index)}</strong>
                      </div>
                    </div>
                    <p className="mission-ctx-meta">
                      Effort status: <strong>{formatEffortStatusLabel(re.effort_status ?? undefined)}</strong> · NoData:{' '}
                      {re.nodata_samples ?? 0} · OOB: {re.out_of_coverage_samples ?? 0} (STAC footprint ≠ valid pixels)
                    </p>
                    {re.status === 'stale' && (
                      <p className="mission-ctx-warn" role="status">
                        Stale result: route waypoints or region changed since this evaluation ran.
                      </p>
                    )}
                    {re.route_totals_comparable === false && re.non_comparable_reason && (
                      <p className="mission-ctx-warn" role="note">
                        Cross-DTM route totals unavailable: {re.non_comparable_reason}
                      </p>
                    )}
                    <ul className="mission-ctx-legs">
                      {re.legs.map((leg) => {
                        const cov = formatLegCoverageBreakdown(leg)
                        return (
                          <li key={leg.leg_index}>
                            <strong>
                              Leg {leg.leg_index}: {leg.from_label} → {leg.to_label}
                            </strong>
                            <span>{formatLegDtmLabel(leg)}</span>
                            <small>
                              {cov.validLine} · {cov.footprintLine} · {cov.gapLine} · peak slope{' '}
                              {leg.max_slope_deg != null ? `${leg.max_slope_deg.toFixed(1)}°` : 'N/A'}
                            </small>
                          </li>
                        )
                      })}
                    </ul>
                    {(re.stac_candidate_stats.length > 0 ||
                      re.dtm_cap_skipped_candidates.length > 0 ||
                      re.dataset_transitions.length > 0) && (
                      <details className="mission-ctx-details">
                        <summary>
                          STAC stats, transitions &amp; policy
                          {re.stac_candidate_stats.some((s) => s.truncated) ? ' · TRUNCATED' : ''}
                        </summary>
                        <div className="mission-ctx-details-body">
                          {re.stac_candidate_stats.map((st) => (
                            <div key={st.collection}>{formatStacCandidateStatLine(st)}</div>
                          ))}
                          {re.dataset_transitions.map((tr, i) => (
                            <div key={i}>
                              Transition Leg {tr.between_legs[0]} → {tr.between_legs[1]}:{' '}
                              {tr.from_item_id ?? 'None'} → {tr.to_item_id ?? 'None'}
                            </div>
                          ))}
                          {re.dtm_cap_skipped_candidates.length > 0 && (
                            <div>2-COG cap skipped: {re.dtm_cap_skipped_candidates.join(', ')}</div>
                          )}
                          <div>{re.selection_policy_note}</div>
                        </div>
                      </details>
                    )}
                  </div>
                )
              })()
            ) : (
              <div className="mission-ctx-empty">
                <p>
                  {routeEvaluationError
                    ? `Route evaluation error: ${routeEvaluationError}`
                    : 'No route evaluation run yet for the active region and waypoints.'}
                </p>
                <button type="button" className="secondary-action" onClick={() => onOpenView('planner')}>
                  Evaluate route in Mission Planner
                </button>
              </div>
            )}
          </article>

          {/* 2. Geological Context (SIM 3292) */}
          <article className="mission-ctx-card">
            <div className="mission-ctx-card-head">
              <div>
                <span className="eyebrow">GEOLOGICAL CONTEXT · USGS SIM 3292</span>
                <h3>
                  {missionContext.geology_context?.found && missionContext.geology_context.unit_code
                    ? missionContext.geology_context.unit_code
                    : 'No unit queried'}
                </h3>
              </div>
              <span className={`ev-tag ev-${missionContext.evidence_completeness[1].status}`}>
                {evidenceStatusLabel(missionContext.evidence_completeness[1].status)}
              </span>
            </div>

            {missionContext.geology_context ? (
              <div className="mission-ctx-body">
                {missionContext.geology_context.found && missionContext.geology_context.unit_code ? (
                  <>
                    <p className="mission-ctx-highlight">
                      <strong>{missionContext.geology_context.unit_code}</strong>
                      {missionContext.geology_context.unit_description
                        ? ` — ${missionContext.geology_context.unit_description}`
                        : ''}
                    </p>
                    <div className="mission-ctx-kv">
                      <div>
                        <span>Map Scale</span>
                        <strong>{missionContext.geology_context.source_scale}</strong>
                      </div>
                      <div>
                        <span>Spherical Area</span>
                        <strong>
                          {missionContext.geology_context.spherical_area_km2 != null
                            ? `${missionContext.geology_context.spherical_area_km2.toFixed(1)} km²`
                            : 'N/A'}
                        </strong>
                      </div>
                      <div>
                        <span>Coordinate ({missionContext.geology_context.crs_queried})</span>
                        <strong>
                          {missionContext.geology_context.lat_deg.toFixed(3)}°,{' '}
                          {missionContext.geology_context.lon_deg.toFixed(3)}°
                        </strong>
                      </div>
                      <div>
                        <span>Evidence Category</span>
                        <strong>{EVIDENCE_CATEGORY_LABELS[missionContext.geology_context.evidence_basis]}</strong>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="mission-ctx-meta">
                    No SIM 3292 polygon returned at {missionContext.geology_context.lat_deg.toFixed(3)}°,{' '}
                    {missionContext.geology_context.lon_deg.toFixed(3)}°. Unavailable data does not imply absence of
                    geologic hazard.
                  </p>
                )}
                {missionContext.geology_context.status === 'stale' && (
                  <p className="mission-ctx-warn" role="status">
                    Stale result: selected coordinate or region changed since this query ran.
                  </p>
                )}
                <p className="mission-ctx-meta">{missionContext.geology_context.unit_age_note}</p>
                <p className="mission-ctx-disclaimer">{missionContext.geology_context.disclaimer}</p>
              </div>
            ) : (
              <div className="mission-ctx-empty">
                <p>
                  {geologyError
                    ? `SIM 3292 query error: ${geologyError}`
                    : 'No SIM 3292 unit identified yet. Missing geological context does not imply no concern exists.'}
                </p>
                <p className="mission-ctx-disclaimer">{SIM3292_SAFETY_DISCLAIMER}</p>
                <button type="button" className="secondary-action" onClick={() => onOpenView('map')}>
                  Identify unit on Mars Map
                </button>
              </div>
            )}
          </article>

          {/* 3. Solar & Seasonal Ephemeris (Mars24) */}
          <article className="mission-ctx-card">
            <div className="mission-ctx-card-head">
              <div>
                <span className="eyebrow">SOLAR &amp; SEASONAL · NASA GISS MARS24</span>
                <h3>
                  {missionContext.solar_ephemeris
                    ? `Ls ${missionContext.solar_ephemeris.ls_deg.toFixed(3)}° · Sol ${missionContext.solar_ephemeris.sol_number}`
                    : 'No ephemeris computed'}
                </h3>
              </div>
              <span className={`ev-tag ev-${missionContext.evidence_completeness[2].status}`}>
                {evidenceStatusLabel(missionContext.evidence_completeness[2].status)}
              </span>
            </div>

            {missionContext.solar_ephemeris ? (
              (() => {
                const se = missionContext.solar_ephemeris
                return (
                  <div className="mission-ctx-body">
                    <div className="mission-ctx-kv">
                      <div>
                        <span>Season</span>
                        <strong>{se.season_label}</strong>
                      </div>
                      <div>
                        <span>Mars Sol Date</span>
                        <strong>{se.msd.toFixed(3)}</strong>
                      </div>
                      <div>
                        <span>MST (Prime Meridian)</span>
                        <strong>{se.mst_hms}</strong>
                      </div>
                      <div>
                        <span>LMST (Local Mean)</span>
                        <strong>{se.lmst_hms}</strong>
                      </div>
                      <div>
                        <span>LTST (Local True)</span>
                        <strong>{se.ltst_hms}</strong>
                      </div>
                      <div>
                        <span>Declination (δs)</span>
                        <strong>{se.solar_declination_deg.toFixed(3)}°</strong>
                      </div>
                      <div>
                        <span>Subsolar Point</span>
                        <strong>
                          {se.subsolar_lat_deg.toFixed(2)}°, {se.subsolar_lon_east_deg.toFixed(2)}° E
                        </strong>
                      </div>
                      <div>
                        <span>Sun Elev / Zenith / Az</span>
                        <strong>
                          {se.solar_elevation_deg != null ? `${se.solar_elevation_deg.toFixed(1)}°` : 'N/A'} /{' '}
                          {se.solar_zenith_deg != null ? `${se.solar_zenith_deg.toFixed(1)}°` : 'N/A'} /{' '}
                          {se.solar_azimuth_deg != null ? `${se.solar_azimuth_deg.toFixed(1)}°` : 'N/A'}
                        </strong>
                      </div>
                    </div>
                    {se.status === 'stale' && (
                      <p className="mission-ctx-warn" role="status">
                        Stale result: active region changed since this calculation ran.
                      </p>
                    )}
                    <p className="mission-ctx-meta">
                      UTC <code>{se.timestamp_utc}</code> · Ref {se.latitude_input_deg?.toFixed(3) ?? 'N/A'}°,{' '}
                      {se.longitude_input_east_deg.toFixed(3)}° E ({se.longitude_input_west_deg.toFixed(3)}° W) ·{' '}
                      {se.timestamp_assumption}
                    </p>
                    <p className="mission-ctx-meta">
                      <strong>Earth–Mars distance &amp; light time:</strong> unavailable (not computed by Mars24).
                      Deterministic calculation — NOT live Mars weather or visibility telemetry.
                    </p>
                    {missionContext.sol_curve && (
                      <p className="mission-ctx-meta">
                        <strong>1-sol curve ({missionContext.sol_curve.mode}):</strong>{' '}
                        {ILLUMINATION_REGIME_LABELS[missionContext.sol_curve.illumination.illumination_regime]} ·{' '}
                        {missionContext.sol_curve.illumination.estimated_sun_above_ellipsoid_mars_hours.toFixed(2)} Mars
                        h
                        {missionContext.sol_curve.illumination.grazing_horizon_risk
                          ? ` · grazing: ${formatExtremumCount(missionContext.sol_curve.illumination.grazing_extremum_count)}`
                          : ''}
                        {missionContext.sol_curve_status === 'stale' ? ' · STALE' : ''}
                        {(() => {
                          const trunc = formatRefinementTruncationDisclosure(missionContext.sol_curve.illumination)
                          return trunc ? ` · ${trunc}` : ''
                        })()}
                      </p>
                    )}
                  </div>
                )
              })()
            ) : (
              <div className="mission-ctx-empty">
                <p>
                  {ephemError
                    ? `Mars24 ephemeris error: ${ephemError}`
                    : 'No Mars24 solar calculation executed yet for the active region.'}
                </p>
                <p className="mission-ctx-meta">
                  Deterministic ephemeris only (NOT live weather). Earth–Mars distance &amp; light time are not
                  computed.
                </p>
                {missionContext.sol_curve && (
                  <p className="mission-ctx-meta">
                    <strong>1-sol curve ({missionContext.sol_curve.mode}):</strong>{' '}
                    {ILLUMINATION_REGIME_LABELS[missionContext.sol_curve.illumination.illumination_regime]} ·{' '}
                    {missionContext.sol_curve.illumination.estimated_sun_above_ellipsoid_mars_hours.toFixed(2)} Mars h
                    {missionContext.sol_curve.illumination.grazing_horizon_risk
                      ? ` · grazing: ${formatExtremumCount(missionContext.sol_curve.illumination.grazing_extremum_count)}`
                      : ''}
                    {missionContext.sol_curve_status === 'stale' ? ' · STALE' : ''}
                    {(() => {
                      const trunc = formatRefinementTruncationDisclosure(missionContext.sol_curve.illumination)
                      return trunc ? ` · ${trunc}` : ''
                    })()}
                  </p>
                )}
                <button type="button" className="secondary-action" onClick={() => onOpenView('planner')}>
                  Compute Mars24 in Mission Planner
                </button>
              </div>
            )}
          </article>
        </div>

        <details className="mission-ctx-details">
          <summary>
            Evidence completeness matrix ({missionContext.evidence_completeness.length} sources) &amp; explicitly
            unavailable capabilities ({missionContext.unavailable_capabilities.length})
          </summary>
          <div className="mission-ctx-details-body">
            <div className="mission-matrix-wrap">
              <table className="mission-matrix-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Evidence Category</th>
                    <th>Timestamp</th>
                    <th>Summary &amp; Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {missionContext.evidence_completeness.map((entry) => (
                    <tr key={entry.id}>
                      <td data-label="Source">
                        <strong>{entry.label}</strong>
                        <small>{entry.source}</small>
                      </td>
                      <td data-label="Status">
                        <span className={`ev-tag ev-${entry.status}`}>{evidenceStatusLabel(entry.status)}</span>
                      </td>
                      <td data-label="Evidence Category">{EVIDENCE_CATEGORY_LABELS[entry.evidence_category]}</td>
                      <td data-label="Timestamp">{entry.timestamp ?? '—'}</td>
                      <td data-label="Summary & Notes">
                        {entry.summary}
                        {entry.note && <small>{entry.note}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mission-unavailable-box">
              <strong>Explicitly unavailable capabilities (not integrated)</strong>
              <ul>
                {missionContext.unavailable_capabilities.map((cap) => (
                  <li key={cap}>{cap}</li>
                ))}
              </ul>
            </div>
          </div>
        </details>

        {showBriefingPreview && (
          <pre className="mission-briefing-preview" aria-label="Deterministic Markdown mission briefing preview">
            {briefingMarkdown}
          </pre>
        )}
      </section>

      <div className="intel-ws-grid">
        {/* Left Context & Session Rail */}
        <aside className="intel-ws-rail" aria-label="Active scientific context and conversation history">
          <section className="intel-rail-card">
            <div className="intel-rail-head">
              <span className="eyebrow">ACTIVE SCIENTIFIC CONTEXT</span>
              <span className="intel-ctx-pill">{explorationLevel}</span>
            </div>

            <dl className="intel-ctx-list">
              <div>
                <dt>Mars Location</dt>
                <dd>
                  {selectedCoord ? (
                    `${selectedCoord.latDeg.toFixed(4)}°, ${selectedCoord.lonDeg.toFixed(4)}°`
                  ) : (
                    <span className="muted-note">No coordinate selected</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Camera Orbit &amp; Layer</dt>
                <dd>
                  {explorationLevel} ({Math.round(cameraAltitudeKm).toLocaleString()} km) · {activeLayer.shortLabel} (
                  {activeLayer.resolutionLabel})
                </dd>
              </div>
              <div>
                <dt>Selected Dataset / DTM</dt>
                <dd>
                  {contextPayload.selected_item_id ? (
                    <code>{contextPayload.selected_item_id}</code>
                  ) : (
                    <span className="muted-note">None active</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Terrain Analysis</dt>
                <dd>
                  {latestTerrainWindow ? (
                    `${latestTerrainWindow.valid_pixels.toLocaleString()} valid px · mean slope ${
                      latestTerrainWindow.slope_distribution?.mean_slope_deg?.toFixed(2) ?? 'N/A'
                    }°`
                  ) : (
                    <span className="muted-note">No computed window</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Elevation Profile</dt>
                <dd>
                  {latestProfile ? (
                    `${latestProfile.samples.filter((s) => s.elevation !== null).length}/${
                      latestProfile.samples.length
                    } valid samples`
                  ) : (
                    <span className="muted-note">No active transect</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Mission Waypoints</dt>
                <dd>{routeWaypoints.length > 0 ? `${routeWaypoints.length} waypoint(s)` : <span className="muted-note">None defined</span>}</dd>
              </div>
            </dl>

            <div className="intel-rail-links">
              <button type="button" onClick={() => onOpenView('map')}>
                Select region on Mars map
              </button>
              <button type="button" onClick={() => onOpenView('terrain')}>
                Open Terrain Explorer
              </button>
            </div>
          </section>

          <section className="intel-rail-card">
            <div className="intel-rail-head">
              <span className="eyebrow">CONVERSATIONS ({conversations.length})</span>
            </div>
            <ul className="intel-thread-list">
              {conversations.map((conv) => {
                const isSelected = conv.id === activeConversation?.id
                return (
                  <li key={conv.id} className={isSelected ? 'active' : ''}>
                    <button
                      type="button"
                      className="intel-thread-select"
                      onClick={() => setActiveConversationId(conv.id)}
                      aria-current={isSelected ? 'true' : undefined}
                    >
                      <strong>{conv.title}</strong>
                      <span>
                        {conv.messages.length} msg{conv.messages.length === 1 ? '' : 's'}
                      </span>
                    </button>
                    {conversations.length > 1 && (
                      <button
                        type="button"
                        className="intel-thread-delete"
                        aria-label={`Delete conversation ${conv.title}`}
                        onClick={() => handleDeleteConversation(conv.id)}
                        disabled={isStreaming}
                      >
                        ×
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        </aside>

        {/* Main Research Conversation Workspace */}
        <section className="intel-ws-main" aria-label="Research conversation">
          <div className="intel-suggestions-bar" aria-label="Suggested research questions">
            <span className="eyebrow">SUGGESTED RESEARCH QUESTIONS</span>
            <div className="intel-suggestion-chips">
              {suggestedQuestions.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="intel-suggestion-chip"
                  disabled={isStreaming}
                  onClick={() => void submitQuestion(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div ref={messagesScrollRef} className="intel-messages-scroll" role="log" aria-live="polite">
            {activeConversation && activeConversation.messages.length === 0 && !isStreaming && (
              <div className="intel-empty-state">
                <MarsightMark size={44} />
                <h2>Evidence-grounded Mars scientific inquiry</h2>
                <p>
                  Ask a question about Mars geology, compare USGS Astrogeology STAC observations over the active region,
                  interpret Terrain Explorer slope and elevation profiles, or inspect dataset resolution and CRS
                  limitations.
                </p>
                {!claudeEnabled && (
                  <p className="intel-empty-note">
                    <code>MARSIGHT_CLAUDE_ENABLED</code> is currently <code>false</code>: tool queries execute against
                    real MARSIGHT services and assemble structured citations without incurring Anthropic API charges.
                  </p>
                )}
              </div>
            )}

            {activeConversation?.messages.map((msg) =>
              msg.role === 'user' ? (
                <article key={msg.id} className="intel-msg intel-msg-user">
                  <header>
                    <span>RESEARCHER</span>
                    <time dateTime={msg.createdAt}>{new Date(msg.createdAt).toLocaleTimeString()}</time>
                  </header>
                  <p>{msg.content}</p>
                </article>
              ) : msg.error ? (
                <article key={msg.id} className="intel-msg intel-msg-error" role="alert">
                  <header>
                    <span>MARSIGHT INTELLIGENCE · ERROR</span>
                    <time dateTime={msg.createdAt}>{new Date(msg.createdAt).toLocaleTimeString()}</time>
                  </header>
                  <p>{msg.error}</p>
                </article>
              ) : (
                <article key={msg.id} className="intel-msg intel-msg-assistant">
                  {msg.response ? (
                    <>
                      <header className="intel-msg-head">
                        <div className="intel-msg-meta">
                          <span className="intel-role-tag">MARSIGHT INTELLIGENCE</span>
                          <span className="intel-mode-tag">{msg.response.evidence_mode.replace('_', ' ').toUpperCase()}</span>
                          <span className="intel-model-tag">{msg.response.model}</span>
                        </div>
                        <button
                          type="button"
                          className="intel-copy-btn"
                          onClick={() => void handleCopyResponse(msg)}
                        >
                          {copiedId === msg.id ? 'Copied ✓' : 'Copy response'}
                        </button>
                      </header>

                      <div className="intel-answer-block">
                        <span className="intel-section-label">1 · DIRECT ANSWER</span>
                        <SafeMarkdown text={msg.response.structured.direct_answer} />
                      </div>

                      <div className="intel-answer-block">
                        <span className="intel-section-label">2 · SCIENTIFIC EXPLANATION</span>
                        <SafeMarkdown text={msg.response.structured.scientific_explanation} />
                      </div>

                      {msg.response.tools_executed.length > 0 && (
                        <details className="intel-tools-trace">
                          <summary>
                            MARSIGHT Tools Executed ({msg.response.tools_executed.length})
                          </summary>
                          <ul>
                            {msg.response.tools_executed.map((t, idx) => (
                              <li key={`${t.tool}-${idx}`} className={`tool-${t.status}`}>
                                <strong>{t.tool}</strong>
                                <span>
                                  {t.status.toUpperCase()} · {t.elapsed_ms.toFixed(1)} ms
                                </span>
                                <p>{t.summary}</p>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}

                      <div className="intel-evidence-columns">
                        {msg.response.structured.supporting_observations.length > 0 && (
                          <section className="intel-subpanel">
                            <h3>3 · Supporting Observations</h3>
                            <ul>
                              {msg.response.structured.supporting_observations.map((obs, idx) => (
                                <li key={idx}>{obs}</li>
                              ))}
                            </ul>
                          </section>
                        )}

                        <section className="intel-subpanel">
                          <h3>4 · Relevant Measurements</h3>
                          <ul>
                            {msg.response.structured.relevant_measurements.map((m, idx) => (
                              <li key={idx}>{m}</li>
                            ))}
                          </ul>
                        </section>
                      </div>

                      <div className="intel-evidence-columns">
                        <section className="intel-subpanel">
                          <h3>5 · Data Provenance</h3>
                          <ul>
                            {msg.response.structured.data_provenance.map((p, idx) => (
                              <li key={idx}>{p}</li>
                            ))}
                          </ul>
                        </section>

                        <section className="intel-subpanel caution">
                          <h3>6 · Limitations &amp; Uncertainty</h3>
                          <ul>
                            {msg.response.structured.limitations_and_uncertainty.map((l, idx) => (
                              <li key={idx}>{l}</li>
                            ))}
                          </ul>
                        </section>
                      </div>

                      {msg.response.citations.length > 0 && (
                        <section className="intel-citations" aria-label="Source references">
                          <h3>Source References ({msg.response.citations.length})</h3>
                          <div className="intel-citation-grid">
                            {msg.response.citations.map((cit, idx) => (
                              <div key={`${cit.dataset_id}-${cit.observation_id ?? idx}`} className="intel-citation-card">
                                <div className="intel-citation-top">
                                  <strong>{cit.observation_id || cit.dataset_id}</strong>
                                  <span>{cit.dataset_id}</span>
                                </div>
                                <small>{cit.source_organization}</small>
                                <code>{cit.api_resource}</code>
                                {cit.note && <p>{cit.note}</p>}
                                {cit.source_url && (
                                  <a href={cit.source_url} target="_blank" rel="noreferrer">
                                    Inspect source record ↗
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        </section>
                      )}

                      {msg.response.structured.suggested_next_investigation.length > 0 && (
                        <div className="intel-next-steps">
                          <span>7 · SUGGESTED NEXT INVESTIGATION</span>
                          <div>
                            {msg.response.structured.suggested_next_investigation.map((step, idx) => (
                              <button
                                key={idx}
                                type="button"
                                disabled={isStreaming}
                                onClick={() => void submitQuestion(step)}
                              >
                                {step}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <p className="intel-verification-foot">{msg.response.verification_notice}</p>
                    </>
                  ) : (
                    <SafeMarkdown text={msg.content} />
                  )}
                </article>
              ),
            )}

            {isStreaming && (
              <div className="intel-streaming-box" role="status" aria-live="polite">
                <div className="intel-streaming-head">
                  <span className="intel-stream-pulse" aria-hidden="true" />
                  <strong>{statusMessage || 'Executing MARSIGHT scientific tools…'}</strong>
                </div>
                {progressSteps.length > 0 && (
                  <ul className="intel-progress-steps">
                    {progressSteps.map((step, idx) => (
                      <li key={`${step.id}-${idx}`} className={`step-${step.status}`}>
                        <span>
                          {step.status === 'running'
                            ? '◌'
                            : step.status === 'ok'
                              ? '✓'
                              : step.status === 'unavailable'
                                ? '!'
                                : '·'}
                        </span>
                        <div>
                          <strong>{step.label}</strong>
                          {step.detail && <small>{step.detail}</small>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div aria-hidden="true" />
          </div>

          <form
            className="intel-composer"
            onSubmit={(e) => {
              e.preventDefault()
              void submitQuestion(draft)
            }}
          >
            <label htmlFor="intel-question-input" className="sr-only">
              Ask MARSIGHT Intelligence a planetary science question
            </label>
            <textarea
              id="intel-question-input"
              rows={2}
              maxLength={1500}
              value={draft}
              disabled={isStreaming}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about Mars geology, STAC dataset coverage, elevation profiles, slope hazards, or dataset limitations… (Enter to send · Shift+Enter for new line)"
            />
            <div className="intel-composer-bar">
              <span className="intel-char-count">{draft.length} / 1500</span>
              <div className="intel-composer-buttons">
                {isStreaming ? (
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => abortRef.current?.abort()}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="primary-action"
                    disabled={!draft.trim()}
                  >
                    Send inquiry
                  </button>
                )}
              </div>
            </div>
          </form>
        </section>
      </div>
        </div>
      )}
    </div>
  )
}
