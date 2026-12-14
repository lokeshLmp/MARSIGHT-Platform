import { useEffect, useState } from 'react'
import { ApiError, getApiBase, getBackendHealth, subscribeApiTransport, type BackendHealth } from './apiClient'

export type ApiConnectionPhase = 'checking' | 'starting' | 'online' | 'degraded' | 'offline'

export type ConnectivitySnapshot = {
  phase: ApiConnectionPhase
  health: BackendHealth | null
  lastCheckedAt: string | null
  lastSuccessAt: string | null
  latencyMs: number | null
  retryAttempt: number
  message: string
  targetApiBase: string
}

const MAX_TRANSIENT_RETRIES = 2
const RETRY_TIMEOUTS_MS = [12_000, 22_000, 28_000]
const RETRY_BACKOFF_MS = [1_800, 3_000]

let snapshot: ConnectivitySnapshot = {
  phase: 'checking',
  health: null,
  lastCheckedAt: null,
  lastSuccessAt: null,
  latencyMs: null,
  retryAttempt: 0,
  message: 'Connecting to MARSIGHT API…',
  targetApiBase: getApiBase(),
}

const listeners = new Set<(next: ConnectivitySnapshot) => void>()
let inFlightCheck: Promise<ConnectivitySnapshot> | null = null
let transportSubscribed = false

function publish(next: ConnectivitySnapshot): ConnectivitySnapshot {
  snapshot = next
  for (const listener of listeners) listener(snapshot)
  return snapshot
}

function ensureTransportObserver(): void {
  if (transportSubscribed) return
  transportSubscribed = true
  subscribeApiTransport((outcome) => {
    if (outcome.ok && snapshot.phase === 'offline') {
      void checkApiConnectivity(true)
    }
  })
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

export async function checkApiConnectivity(force = false): Promise<ConnectivitySnapshot> {
  ensureTransportObserver()
  if (inFlightCheck && !force) return inFlightCheck
  if (inFlightCheck && force) return inFlightCheck

  const run = async (): Promise<ConnectivitySnapshot> => {
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
      publish({
        ...snapshot,
        phase: attempt === 0 ? 'checking' : 'starting',
        retryAttempt: attempt,
        targetApiBase: getApiBase(),
        message:
          attempt === 0
            ? 'Connecting to MARSIGHT API…'
            : `Waking MARSIGHT API service (attempt ${attempt + 1}/${MAX_TRANSIENT_RETRIES + 1})…`,
      })

      const started = performance.now()
      try {
        const health = await getBackendHealth(undefined, RETRY_TIMEOUTS_MS[attempt] ?? 25_000)
        const latencyMs = Math.round(performance.now() - started)
        const nowIso = new Date().toISOString()
        const stacOk = Boolean(health.datasets?.stac_configured)
        const phase: ApiConnectionPhase = health.status === 'ok' && stacOk ? 'online' : 'degraded'
        return publish({
          phase,
          health,
          lastCheckedAt: nowIso,
          lastSuccessAt: nowIso,
          latencyMs,
          retryAttempt: attempt,
          targetApiBase: getApiBase(),
          message:
            phase === 'online'
              ? `API online (${latencyMs} ms) · STAC ready`
              : 'API online in degraded mode · check dataset configuration',
        })
      } catch (error) {
        const isTransient = error instanceof ApiError ? error.isNetworkError || error.isTimeout : true
        const hasMoreRetries = isTransient && attempt < MAX_TRANSIENT_RETRIES
        if (hasMoreRetries) {
          await sleep(RETRY_BACKOFF_MS[attempt] ?? 2_000)
          continue
        }
        const nowIso = new Date().toISOString()
        const detail =
          error instanceof Error
            ? error.message
            : 'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.'
        return publish({
          ...snapshot,
          phase: 'offline',
          lastCheckedAt: nowIso,
          latencyMs: null,
          retryAttempt: attempt,
          targetApiBase: getApiBase(),
          message: detail,
        })
      }
    }
    return snapshot
  }

  inFlightCheck = run().finally(() => {
    inFlightCheck = null
  })
  return inFlightCheck
}

export function getConnectivitySnapshot(): ConnectivitySnapshot {
  return snapshot
}

export function useApiConnectivity(): ConnectivitySnapshot & { retry: () => void } {
  const [state, setState] = useState<ConnectivitySnapshot>(snapshot)

  useEffect(() => {
    ensureTransportObserver()
    listeners.add(setState)
    if (snapshot.phase === 'checking' && !snapshot.lastCheckedAt) {
      void checkApiConnectivity()
    }
    return () => {
      listeners.delete(setState)
    }
  }, [])

  return {
    ...state,
    retry: () => {
      void checkApiConnectivity(true)
    },
  }
}
