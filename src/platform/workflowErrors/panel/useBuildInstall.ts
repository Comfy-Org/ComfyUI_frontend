import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

import type { MissingPackGroup } from './useErrorGroups'

export function useBuildInstall(
  missingPackGroups: MaybeRefOrGetter<readonly MissingPackGroup[]>,
  missingModelGroups: MaybeRefOrGetter<readonly MissingModelGroup[]>,
) {
  const platformFrames = usePlatformFrameStore()
  const workflows = useWorkflowStore()
  const missingNodes = useMissingNodesErrorStore()
  const executionErrorStore = useExecutionErrorStore()

  const workflowLacksNodes = computed(() => {
    const viewedRootGraphId = executionErrorStore.viewedDiagnostics?.rootGraphId
    return (
      toValue(missingPackGroups).length > 0 ||
      (viewedRootGraphId !== undefined &&
        missingNodes.missingNodesErrorFor(viewedRootGraphId) !== null) ||
      !!workflows.activeWorkflow?.pendingWarnings?.missingNodeTypes?.length
    )
  })
  const lacksOnlyModels = computed(
    () => !workflowLacksNodes.value && toValue(missingModelGroups).length > 0,
  )
  const lacksNothing = computed(
    () => !workflowLacksNodes.value && toValue(missingModelGroups).length === 0,
  )
  const installsModelsInFrame = computed(
    () => lacksOnlyModels.value && platformFrames.isAvailable(),
  )

  return { lacksOnlyModels, lacksNothing, installsModelsInFrame }
}
