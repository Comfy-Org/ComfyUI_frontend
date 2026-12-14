import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'

import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import { mergeNodeOutput } from '@/utils/nodeOutputUtil'

export function trackWorkflowOutputs() {
  api.addEventListener('executed', (e: CustomEvent<ExecutedWsMessage>) => {
    const detail = e.detail
    const workflow = useExecutionStore().outputOwnerFor(detail.prompt_id)
    if (!workflow) return
    const changeTracker = workflow.changeTracker
    if (!changeTracker) {
      void useWorkflowService()
        .loadWorkflowInBackground(workflow)
        .catch(() => undefined)
      return
    }
    changeTracker.nodeOutputs ??= {}
    const nodeOutputs = changeTracker.nodeOutputs
    const output = nodeOutputs[detail.node]
    nodeOutputs[detail.node] =
      detail.merge && output
        ? mergeNodeOutput(output, detail.output)
        : detail.output
  })
}
