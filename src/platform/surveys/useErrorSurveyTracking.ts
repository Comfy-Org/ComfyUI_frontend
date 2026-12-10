import { storeToRefs } from 'pinia'
import { watch } from 'vue'

import { useExecutionErrorStore } from '@/stores/executionErrorStore'

import { useSurveyFeatureTracking } from './useSurveyFeatureTracking'

const FEATURE_ID = 'error-panel'

export function useErrorSurveyTracking() {
  const { trackFeatureUsed } = useSurveyFeatureTracking(FEATURE_ID)
  const { hasAnyError } = storeToRefs(useExecutionErrorStore())

  watch(
    hasAnyError,
    (next, prev) => {
      if (!prev && next) trackFeatureUsed()
    },
    { immediate: true }
  )
}
