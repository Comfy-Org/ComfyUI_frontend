const SAFE_EXTERNAL_URL_SCHEMES = new Set(['http:', 'https:'])

export function parseUrl(url: string, base?: string): URL | null {
  try {
    return new URL(url, base)
  } catch {
    return null
  }
}

export function isSafeExternalUrl(url: string): boolean {
  try {
    return SAFE_EXTERNAL_URL_SCHEMES.has(new URL(url).protocol)
  } catch {
    return false
  }
}
