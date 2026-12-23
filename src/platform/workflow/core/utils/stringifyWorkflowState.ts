import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'

export function stringifyWorkflowState(
  state: unknown,
  site: string,
): string | undefined {
  try {
    return JSON.stringify(state)
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_serializing_workflow_state',
      oncePerPage: `failure_serializing_workflow_state:${site}`,
      tags: { site, outcome: 'skipped' },
      context: { site },
    })
    return undefined
  }
}

/** Deep-copies a serialized workflow through JSON; `undefined` when it cannot. */
export function cloneWorkflowState(
  state: ComfyWorkflowJSON,
  site: string,
): ComfyWorkflowJSON | undefined {
  const json = stringifyWorkflowState(state, site)
  return json === undefined
    ? undefined
    : (JSON.parse(json) as ComfyWorkflowJSON)
}
