export function parseUrl(value: string | URL, base?: string): URL | undefined {
  try {
    return new URL(value instanceof URL ? value.href : value, base)
  } catch {
    return undefined
  }
}

export const CONTRACT_PARSE_BASE = 'https://billing.invalid/'
