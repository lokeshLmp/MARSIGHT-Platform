import { ApiError, apiFetchJson, apiUrl } from '../shared/apiClient'
import type {
  ConversationTurn,
  IntelligenceQueryResponse,
  ScientificContextPayload,
} from './intelligenceStore'

export type IntelligenceStreamEvent =
  | { type: 'status'; stage: string; message: string }
  | { type: 'tool_start'; tool: string; label: string }
  | { type: 'tool_result'; tool: string; status: 'ok' | 'unavailable' | 'skipped'; summary: string; elapsed_ms: number }
  | { type: 'result'; payload: IntelligenceQueryResponse }
  | { type: 'error'; status_code?: number; detail?: string }

export interface ToolDescriptor {
  name: string
  description: string
  backed_by: string
}

export function queryIntelligence(
  input: {
    question: string
    conversation_id?: string
    history?: ConversationTurn[]
    context?: ScientificContextPayload
  },
  signal?: AbortSignal,
): Promise<IntelligenceQueryResponse> {
  return apiFetchJson<IntelligenceQueryResponse>('/api/assistant/query', {
    method: 'POST',
    body: input,
    signal,
    timeoutMs: 42_000,
    networkErrorMessage: 'The MARSIGHT API is currently unavailable. Scientific intelligence tools cannot be reached.',
    statusMessages: {
      402: 'The Claude workspace reached a billing or usage limit.',
      422: 'The scientific query or context contained invalid parameters.',
      429: 'Intelligence request rate limit reached. Wait one minute before retrying.',
      502: 'The intelligence provider failed to return a valid structured response.',
      503: 'The AI intelligence provider is disabled or unavailable on the server.',
      504: 'The intelligence provider timed out waiting for an external service.',
    },
  })
}

export async function streamIntelligenceQuery(
  input: {
    question: string
    conversation_id?: string
    history?: ConversationTurn[]
    context?: ScientificContextPayload
  },
  options: {
    onEvent?: (event: IntelligenceStreamEvent) => void
    signal?: AbortSignal
  } = {},
): Promise<IntelligenceQueryResponse> {
  const controller = new AbortController()
  let timedOut = false
  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 45_000)

  const onAbort = () => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) {
      globalThis.clearTimeout(timeoutId)
      throw new DOMException('Aborted', 'AbortError')
    }
    options.signal.addEventListener('abort', onAbort, { once: true })
  }

  let response: Response
  try {
    response = await fetch(apiUrl('/api/assistant/query/stream'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify(input),
      signal: controller.signal,
    })
  } catch (err) {
    globalThis.clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', onAbort)
    if (options.signal?.aborted) throw err
    if (timedOut) {
      throw new ApiError('The intelligence request timed out waiting for tool retrieval.', {
        isTimeout: true,
        isNetworkError: true,
      })
    }
    throw new ApiError('The MARSIGHT API is currently unavailable. Scientific intelligence tools cannot be reached.', {
      isNetworkError: true,
    })
  }

  if (!response.ok) {
    globalThis.clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', onAbort)
    let detail = `The intelligence service returned HTTP ${response.status}.`
    try {
      const payload = (await response.json()) as { detail?: string }
      if (typeof payload?.detail === 'string') detail = payload.detail
    } catch {
      /* Ignore parse failure. */
    }
    throw new ApiError(detail, { status: response.status, detail })
  }

  if (!response.body) {
    globalThis.clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', onAbort)
    return queryIntelligence(input, options.signal)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalResult: IntelligenceQueryResponse | null = null

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() ?? ''

      for (const chunk of chunks) {
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue
          const rawJson = line.slice(6).trim()
          if (!rawJson) continue
          const parsed = JSON.parse(rawJson) as IntelligenceStreamEvent
          options.onEvent?.(parsed)
          if (parsed.type === 'error') {
            throw new ApiError(parsed.detail || 'Scientific intelligence error.', {
              status: parsed.status_code ?? 500,
              detail: parsed.detail ?? null,
            })
          }
          if (parsed.type === 'result') {
            finalResult = parsed.payload
          }
        }
      }
    }
  } finally {
    globalThis.clearTimeout(timeoutId)
    options.signal?.removeEventListener('abort', onAbort)
  }

  if (!finalResult) {
    throw new ApiError('Stream closed before returning a structured scientific response.')
  }
  return finalResult
}

export function fetchIntelligenceTools(signal?: AbortSignal): Promise<ToolDescriptor[]> {
  return apiFetchJson<ToolDescriptor[]>('/api/assistant/tools', { signal, timeoutMs: 12_000 })
}
