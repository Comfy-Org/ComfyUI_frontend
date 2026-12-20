import { api } from '@/scripts/api'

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
