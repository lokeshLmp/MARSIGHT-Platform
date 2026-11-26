/** Shared API origin and URL construction for all browser-to-backend features. */
const env = import.meta as ImportMeta & { env?: { VITE_MARSIGHT_API_URL?: string } }

const configuredApiBase = env.env?.VITE_MARSIGHT_API_URL || 'http://localhost:8000'

export function apiUrl(path: string, base = configuredApiBase): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}
