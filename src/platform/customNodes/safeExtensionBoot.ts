const SAFE_BOOT_PARAM = 'safe'

export function isSafeExtensionBoot(search: string): boolean {
  const value = new URLSearchParams(search).get(SAFE_BOOT_PARAM)
  return value === '' || value === '1' || value === 'true'
}

let safeBootCaptured = false

/** Takes `?safe` out of the URL before the router reads it, so it covers this load only. */
export function captureSafeExtensionBoot(): void {
  const url = new URL(globalThis.location.href)
  safeBootCaptured = isSafeExtensionBoot(url.search)
  if (!safeBootCaptured) return
  url.searchParams.delete(SAFE_BOOT_PARAM)
  globalThis.history.replaceState(globalThis.history.state, '', url)
}

/** Whether this load skips every custom extension. */
export function isSafeExtensionBootActive(): boolean {
  return safeBootCaptured
}

/** Reloads the current page with the same custom extension boot mode. */
export function reloadPreservingSafeExtensionBoot(): void {
  if (isSafeExtensionBootActive()) {
    const url = new URL(globalThis.location.href)
    url.searchParams.set(SAFE_BOOT_PARAM, '1')
    globalThis.history.replaceState(globalThis.history.state, '', url)
  }
  globalThis.location.reload()
}
