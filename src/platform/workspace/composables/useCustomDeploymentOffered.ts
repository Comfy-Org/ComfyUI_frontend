import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { computed } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

/**
 * Whether the open workflow needs a deployment: it lacks nodes with no
 * replacement, on a page booted on Comfy Cloud that was served the listing.
 */
export function useWorkflowNeedsDeployment() {
  const pickStore = useDeploymentPickStore()
  const missingNodesErrorStore = useMissingNodesErrorStore()
  const switcherOffered = useDeploymentSwitcherOffered()
  const workflowStore = useWorkflowStore()
  return computed(() => {
    const rootGraphId = workflowStore.activeWorkflow?.graph?.id
    return (
      switcherOffered.value &&
      pickStore.isVisible &&
      pickStore.bootDeployment === null &&
      rootGraphId !== undefined &&
      nodesNeedingDeployment(
        missingNodesErrorStore.missingNodesErrorFor(toRootGraphId(rootGraphId))
          ?.nodeTypes ?? []
      ).length > 0
    )
  })
}
