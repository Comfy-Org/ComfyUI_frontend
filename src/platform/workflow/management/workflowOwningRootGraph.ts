import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

/** The open workflow whose live graph is the root graph `rootGraphId`. */
export function findWorkflowOwningRootGraph(
  rootGraphId: RootGraphId
): ComfyWorkflow | undefined {
  return useWorkflowStore().openWorkflows.find(
    (workflow) => workflow.graph?.id === rootGraphId
  )
}
