function hasUrlStrippedControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) <= 0x1f) return true
  }
  return false
}

export function safeInternalPath(
  raw: string | null | undefined,
  origin: string,
  fallback: string,
): string {
  if (
    typeof raw !== 'string' ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    raw.startsWith('/\\') ||
    hasUrlStrippedControlChar(raw)
  ) {
    return fallback
  }
  try {
    const resolved = new URL(raw, origin)
    if (resolved.origin !== origin || resolved.pathname.startsWith('//'))
      return fallback
    return resolved.pathname + resolved.search + resolved.hash
  } catch {
    return fallback
  }
}
