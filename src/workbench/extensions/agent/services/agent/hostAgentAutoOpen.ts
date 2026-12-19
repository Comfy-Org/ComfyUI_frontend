import { reportError } from '@comfyorg/telemetry/reportError'

import { isCloud, isDesktop } from '@/platform/distribution/types'

let reportedHookFailure = false

function reportHookFailureOnce(error: unknown): void {
  if (reportedHookFailure) return
  reportedHookFailure = true
  reportError(error, {
    errorType: 'failure_asking_desktop_agent_auto_open',
    surface: 'agent',
    level: 'warning',
  })
}

/** Desktop decides when the agent opens by itself; without its yes, it never does. */
export function hostAllowsAgentAutoOpen(): boolean {
  if (isCloud) return true
  const bridge = window.__comfyDesktop2
  if (!isDesktop && !bridge) return true
  if (bridge?.isRemote?.() ?? window.__comfyDesktop2Remote ?? false) return true
  try {
    return bridge?.shouldAutoOpenAgent?.() === true
  } catch (error) {
    reportHookFailureOnce(error)
    return false
  }
}
