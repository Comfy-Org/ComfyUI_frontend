import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

export const graphsAwaitingNodeTypes = new WeakSet<LGraph>()

export function markOpenGraphsAwaitingNodeTypes({
  except,
}: { except?: LGraph } = {}): void {
  for (const workflow of useWorkflowStore().openWorkflows) {
    if (workflow.graph && workflow.graph !== except)
      graphsAwaitingNodeTypes.add(workflow.graph)
  }
}

export function nodeTypesMayStillArrive(): boolean {
  return useExtensionStore().areLateCustomNodesPending
}
