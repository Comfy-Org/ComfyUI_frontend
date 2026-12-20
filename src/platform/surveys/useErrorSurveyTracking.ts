import { watch } from 'vue'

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

  watch(
    () => {
      const diagnostics = executionErrorStore.viewedDiagnostics
      return {
        rootGraphId: diagnostics?.rootGraphId,
        hasAnyError: !!diagnostics?.hasAnyError,
      }
    },
    (next, prev) => {
      const enteredError =
        !prev?.hasAnyError || prev.rootGraphId !== next.rootGraphId
      if (next.hasAnyError && enteredError) trackFeatureUsed()
    },
    { immediate: true },
  )
}
