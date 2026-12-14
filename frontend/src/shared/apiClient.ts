/** Shared API origin, typed fetch wrapper, timeout handling, and health contract. */
const env = import.meta as ImportMeta & { env?: { VITE_MARSIGHT_API_URL?: string } }

const configuredApiBase = env.env?.VITE_MARSIGHT_API_URL || 'http://localhost:8000'

export function getApiBase(): string {
  return configuredApiBase.replace(/\/+$/, '')
}

export function apiUrl(path: string, base = configuredApiBase): string {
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

export async function apiFetchJson<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    timeoutMs = 25_000,
    signal,
    statusMessages = {},
    networkErrorMessage = 'The MARSIGHT API service could not be reached.',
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
    if (timedOut) {
      throw new ApiError(
        'The MARSIGHT API request timed out. If the server is waking from idle, wait a moment and retry.',
        { isTimeout: true, isNetworkError: true },
      )
    }
    throw new ApiError(networkErrorMessage, { isNetworkError: true })
  } finally {
    globalThis.clearTimeout(timeoutId)
    signal?.removeEventListener('abort', onExternalAbort)
  }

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

export function getBackendHealth(signal?: AbortSignal): Promise<BackendHealth> {
  return apiFetchJson<BackendHealth>('/health', {
    signal,
    timeoutMs: 28_000,
    networkErrorMessage: 'The MARSIGHT backend API could not be reached.',
  })
}
