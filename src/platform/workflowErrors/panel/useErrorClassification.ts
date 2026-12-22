import { computed } from 'vue'

import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { ErrorClassification } from '@/utils/errorSeverityClassification'

const NO_ERRORS: ErrorClassification = {
  promptError: null,
  executionError: null,
  nodeErrors: [],
  hasBlockingError: false,
}

export function useErrorClassification() {
  const executionErrorStore = useExecutionErrorStore()
  return computed(
    () =>
      executionErrorStore.viewedDiagnostics?.errorClassification ?? NO_ERRORS,
  )
}
