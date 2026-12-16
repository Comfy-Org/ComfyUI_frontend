import { api } from '@/scripts/api'

/**
 * Returns `url` only when it points at this app's own API (same origin, under
 * the API base path). Drag payloads are written by whatever page started the
 * drag, so anything else must not be fetched or rendered by the composer.
 */
export function ownApiUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url, location.href)
    const base = new URL(api.apiURL('/'), location.href)
    const sameApi =
      parsed.origin === location.origin &&
      parsed.origin === base.origin &&
      parsed.pathname.startsWith(base.pathname)
    return sameApi ? parsed.toString() : undefined
  } catch {
    return undefined
  }
}
