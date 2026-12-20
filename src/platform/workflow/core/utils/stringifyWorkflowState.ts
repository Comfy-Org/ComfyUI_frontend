import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

const reportedSites = new Set<string>()

export function stringifyWorkflowState(
  state: unknown,
  site: string,
): string | undefined {
  try {
    return JSON.stringify(state)
  } catch (error) {
    if (!reportedSites.has(site)) {
      reportedSites.add(site)
      reportError(error, {
        surface: 'graph',
        errorType: 'failure_serializing_workflow_state',
        tags: { site, outcome: 'skipped' },
        context: { site },
      })
    }
    return undefined
  }
}

export function cloneWorkflowState(
  state: ComfyWorkflowJSON,
  site: string,
): ComfyWorkflowJSON | undefined {
  const json = stringifyWorkflowState(state, site)
  return json === undefined
    ? undefined
    : (JSON.parse(json) as ComfyWorkflowJSON)
}

export function resetWorkflowStateSerializationReports(): void {
  reportedSites.clear()
}
