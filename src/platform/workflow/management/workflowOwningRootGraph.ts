import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

export function findWorkflowOwningRootGraph(
  rootGraphId: RootGraphId,
): ComfyWorkflow | undefined {
  return useWorkflowStore().openWorkflows.find(
    (workflow) => workflow.graph?.id === rootGraphId,
  )
}

export function findLiveRootGraph(
  rootGraphId: RootGraphId,
): LGraph | undefined {
  const appRoot = useApp().rootGraphOrUndefined
  if (appRoot?.id === rootGraphId) return appRoot
  return findWorkflowOwningRootGraph(rootGraphId)?.graph ?? undefined
}
