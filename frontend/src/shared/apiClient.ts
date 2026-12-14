/** Shared API origin, typed fetch wrapper, timeout handling, and health contract. */

function readViteApiUrl(): string | undefined {
  try {
    // Direct property access allows Vite to statically inline VITE_MARSIGHT_API_URL in production builds.
    return import.meta.env?.VITE_MARSIGHT_API_URL
  } catch {
    return undefined
  }
}

export function resolveApiBase(
  envApiUrl = readViteApiUrl(),
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): string {
  const trimmed = envApiUrl?.trim()
  if (trimmed) return trimmed.replace(/\/+$/, '')
  if (hostname === 'marsight-platform-web.onrender.com') {
    return 'https://marsight-platform-api.onrender.com'
  }
  return 'http://localhost:8000'
}

export function getApiBase(): string {
  return resolveApiBase()
}

export function apiUrl(path: string, base = getApiBase()): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export class ApiError extends Error {
  readonly status: number | null
  readonly detail: string | null
  readonly isNetworkError: boolean
  readonly isTimeout: boolean

  constructor(
    message: string,
    options: { status?: number | null; detail?: string | null; isNetworkError?: boolean; isTimeout?: boolean } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = options.status ?? null
    this.detail = options.detail ?? null
    this.isNetworkError = Boolean(options.isNetworkError)
    this.isTimeout = Boolean(options.isTimeout)
  }
}

export type BackendHealth = {
  status: string
  service: string
  version: string
  datasets?: {
    stac_configured: boolean
    stac_url: string
    collections: string[]
  }
  raster?: {
    registered_items: string[]
    configured: boolean
    status: string
    detail: string
  }
  ai: {
    enabled: boolean
    provider_requests_enabled: boolean
    flag_enabled?: boolean
    api_key_configured?: boolean
    sdk_available?: boolean
    project_cap_usd: number
    model: string
  }
}

export type ApiRequestOptions = {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
  statusMessages?: Record<number, string>
  networkErrorMessage?: string
}

type TransportObserver = (outcome: { ok: boolean; isNetworkFailure?: boolean }) => void
const transportObservers = new Set<TransportObserver>()

export function subscribeApiTransport(observer: TransportObserver): () => void {
  transportObservers.add(observer)
  return () => {
    transportObservers.delete(observer)
  }
}

function notifyTransport(outcome: { ok: boolean; isNetworkFailure?: boolean }): void {
  for (const observer of transportObservers) observer(outcome)
}

export async function apiFetchJson<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    timeoutMs = 28_000,
    signal,
    statusMessages = {},
    networkErrorMessage = 'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
  } = options

  const controller = new AbortController()
  let timedOut = false
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const onExternalAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId)
      throw new DOMException('Aborted', 'AbortError')
    }
    signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  let response: Response
  try {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    response = await fetch(apiUrl(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    notifyTransport({ ok: false, isNetworkFailure: true })
    if (timedOut) {
      throw new ApiError(
        'The MARSIGHT API request timed out while waiting for the server. Wait a moment and retry.',
        { isTimeout: true, isNetworkError: true },
      )
    }
    throw new ApiError(networkErrorMessage, { isNetworkError: true })
  } finally {
    globalThis.clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onExternalAbort)
  }

  notifyTransport({ ok: true })

  if (!response.ok) {
    let detail: string | null = null
    try {
      const payload = (await response.json()) as { detail?: unknown }
      if (typeof payload?.detail === 'string') detail = payload.detail
    } catch {
      /* Ignore non-JSON error bodies. */
    }
    const fallback = statusMessages[response.status] || detail || `The service returned HTTP ${response.status}.`
    throw new ApiError(fallback, { status: response.status, detail })
  }

  return response.json() as Promise<T>
}

export function getBackendHealth(signal?: AbortSignal, timeoutMs = 15_000): Promise<BackendHealth> {
  return apiFetchJson<BackendHealth>('/health', {
    signal,
    timeoutMs,
    networkErrorMessage:
      'The MARSIGHT API is currently unavailable. Terrain processing and metadata services cannot be reached.',
  })
}
