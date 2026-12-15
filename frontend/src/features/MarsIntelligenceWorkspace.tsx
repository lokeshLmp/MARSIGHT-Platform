import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { ConnectivitySnapshot } from '../shared/apiConnectivity'
import type { MarsCoordinate } from '../shared/planetaryMath'
import { MarsightMark } from '../shared/ui/MarsightMark'
import type { MarsLayerDefinition } from './marsBasemaps'
import type { ExplorationLevelId } from './marsExplorationLevels'
import type { RouteWaypoint } from './MissionPlanner'
import type { ElevationProfile, TerrainWindowAnalysis } from './terrainApi'
import type { CogAnalysisTarget } from './TerrainExplorer'
import { streamIntelligenceQuery, type IntelligenceStreamEvent } from './intelligenceApi'
import {
  buildScientificContext,
  createNewConversation,
  formatResponseAsMarkdown,
  loadSavedConversations,
  MAX_MESSAGES_PER_CONVERSATION,
  saveConversations,
  SUGGESTED_RESEARCH_QUESTIONS,
  type IntelligenceConversation,
  type IntelligenceQueryResponse,
  type StoredIntelligenceMessage,
} from './intelligenceStore'
import { SafeMarkdown } from './SafeMarkdown'
import './mars-intelligence-workspace.css'

interface MarsIntelligenceWorkspaceProps {
  connectivity: ConnectivitySnapshot & { retry: () => void }
  selectedCoord: MarsCoordinate | null
  explorationLevel: ExplorationLevelId
  cameraAltitudeKm: number
  activeLayer: MarsLayerDefinition
  selectedCogTarget: CogAnalysisTarget | null
  latestTerrainWindow: TerrainWindowAnalysis | null
  latestProfile: ElevationProfile | null
  routeWaypoints: RouteWaypoint[]
  discoveredItemIds: string[]
  onOpenView: (view: 'map' | 'terrain' | 'planner' | 'resources') => void
}

interface ProgressStep {
  id: string
  label: string
  status: 'running' | 'ok' | 'unavailable' | 'skipped'
  detail?: string
}

export function MarsIntelligenceWorkspace({
  connectivity,
  selectedCoord,
  explorationLevel,
  cameraAltitudeKm,
  activeLayer,
  selectedCogTarget,
  latestTerrainWindow,
  latestProfile,
  routeWaypoints,
  discoveredItemIds,
  onOpenView,
}: MarsIntelligenceWorkspaceProps) {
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
      <header className="intel-ws-header">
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
        </div>
      </header>

      {!apiOnline && (
        <div className="intel-offline-banner" role="alert">
          <div>
            <strong>MARSIGHT Backend API unavailable</strong>
            <p>
              STAC dataset search and remote COG tools require the backend API ({connectivity.targetApiBase}). Core Mars
              globe exploration remains operational.
            </p>
          </div>
          <button type="button" className="secondary-action" onClick={connectivity.retry}>
            Reconnect API
          </button>
        </div>
      )}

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
              {SUGGESTED_RESEARCH_QUESTIONS.map((q) => (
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
  )
}
