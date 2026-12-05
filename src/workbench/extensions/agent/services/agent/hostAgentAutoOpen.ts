import { isCloud, isDesktop } from '@/platform/distribution/types'

/** Desktop decides when the agent opens by itself; without its yes, it never does. */
export function hostAllowsAgentAutoOpen(): boolean {
  if (isCloud) return true
  const bridge = window.__comfyDesktop2
  if (!isDesktop && !bridge) return true
  try {
    if (bridge?.isRemote?.() ?? window.__comfyDesktop2Remote ?? false)
      return true
    return bridge?.shouldAutoOpenAgent?.() === true
  } catch {
    return false
  }
}
