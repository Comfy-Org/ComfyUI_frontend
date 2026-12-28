import { computed } from 'vue'

import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { viewedMissingNodeTypes } from '@/platform/workspace/viewedMissingNodeTypes'

/**
 * Whether the open workflow needs a deployment: it lacks nodes with no
 * replacement, on a page booted on Comfy Cloud that was served the listing.
 */
export function useWorkflowNeedsDeployment() {
  const pickStore = useDeploymentPickStore()
  const switcherOffered = useDeploymentSwitcherOffered()
  return computed(
    () =>
      switcherOffered.value &&
      pickStore.isVisible &&
      pickStore.bootDeployment === null &&
      nodesNeedingDeployment(viewedMissingNodeTypes()).length > 0,
  )
}
