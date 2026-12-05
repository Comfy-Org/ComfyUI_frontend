import { reportError } from '@comfyorg/telemetry/reportError'

import { isCloud, isDesktop } from '@/platform/distribution/types'

/**
 * Desktop decides when the agent opens by itself; without its yes, it never
 * does. Covers the activation-visit panel open and the startup consent card.
 * Restoring a panel the user left open last session is not an automatic open
 * and is not gated here.
 */
export function hostAllowsAgentAutoOpen(): boolean {
  if (isCloud) return true
  const bridge = window.__comfyDesktop2
  if (!isDesktop && !bridge) return true
  try {
    if (bridge?.isRemote?.() ?? window.__comfyDesktop2Remote ?? false)
      return true
    return bridge?.shouldAutoOpenAgent?.() === true
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'desktop_auto_open_probe_failure',
      sentryMode: 'once_per_page'
    })
    return false
  }
}
