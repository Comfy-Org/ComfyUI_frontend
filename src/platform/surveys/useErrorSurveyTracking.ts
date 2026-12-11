import { watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'

import { useSurveyFeatureTracking } from './useSurveyFeatureTracking'

const FEATURE_ID = 'error-panel'

/**
 * Counts error panel occurrences for nightly survey eligibility.
 * Each transition of the viewed root graph into an error state increments
 * the counter, including a workflow that loads already in an error state.
 */
export function useErrorSurveyTracking() {
  const { trackFeatureUsed } = useSurveyFeatureTracking(FEATURE_ID)
  const executionErrorStore = useExecutionErrorStore()
  const workflowStore = useWorkflowStore()

  watch(
    () => {
      const root = workflowStore.activeWorkflow?.graph ?? undefined
      return {
        rootGraphId: root?.id,
        hasAnyError: root
          ? executionErrorStore.diagnosticsFor(root).hasAnyError
          : false
      }
    },
    (next, prev) => {
      const enteredError =
        !prev?.hasAnyError || prev.rootGraphId !== next.rootGraphId
      if (next.hasAnyError && enteredError) trackFeatureUsed()
    },
    { immediate: true }
  )
}
