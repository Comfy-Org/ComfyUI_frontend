import { computed } from 'vue'

import { useDeploymentSwitcherOffered } from '@/platform/workspace/composables/useDeploymentSwitcherOffered'
import { nodesNeedingDeployment } from '@/platform/workspace/missingForDeployment'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { viewedMissingNodeTypes } from '@/platform/workspace/viewedMissingNodeTypes'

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
