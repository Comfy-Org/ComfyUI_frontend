export function getDesktopInstallId(): string | null {
  try {
    return window.__comfyDesktop2?.getInstallId?.() ?? null
  } catch {
    return null
  }
}
