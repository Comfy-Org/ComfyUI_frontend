import { reportError } from '@comfyorg/telemetry/reportError'

/** Runs a step that only feeds the highlight; its errors are reported, never thrown. */
export function attemptAgentEditReport<T>(step: () => T): T | undefined {
  try {
    return step()
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'failure_reporting_agent_edit',
    })
    return undefined
  }
}
