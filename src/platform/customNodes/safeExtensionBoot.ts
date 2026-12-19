const SAFE_BOOT_PARAM = 'safe'

export function isSafeExtensionBoot(search: string): boolean {
  const value = new URLSearchParams(search).get(SAFE_BOOT_PARAM)
  return value === '' || value === '1' || value === 'true'
}

let safeBootCaptured = false

export function captureSafeExtensionBoot(): void {
  const url = new URL(globalThis.location.href)
  safeBootCaptured = isSafeExtensionBoot(url.search)
  if (!safeBootCaptured) return
  url.searchParams.delete(SAFE_BOOT_PARAM)
  globalThis.history.replaceState(globalThis.history.state, '', url)
}

export function isSafeExtensionBootActive(): boolean {
  return safeBootCaptured
}

function safeExtensionBootUrl(destination: string): URL | undefined {
  if (!isSafeExtensionBootActive()) return
  const url = new URL(destination, globalThis.location.href)
  url.searchParams.set(SAFE_BOOT_PARAM, '1')
  return url
}

export function withSafeExtensionBoot(destination: string): string {
  return safeExtensionBootUrl(destination)?.href ?? destination
}

export function withSafeExtensionBootPath(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path
  const url = safeExtensionBootUrl(path)
  if (!url || url.origin !== globalThis.location.origin) return path
  return `${url.pathname}${url.search}${url.hash}`
}

export function reloadPreservingSafeExtensionBoot(): void {
  const currentUrl = globalThis.location.href
  const reloadUrl = withSafeExtensionBoot(currentUrl)
  if (reloadUrl !== currentUrl) {
    globalThis.history.replaceState(globalThis.history.state, '', reloadUrl)
  }
  globalThis.location.reload()
}
