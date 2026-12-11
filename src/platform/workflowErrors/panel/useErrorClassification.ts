import { computed } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import type { ErrorClassification } from '@/utils/errorSeverityClassification'

const NO_ERRORS: ErrorClassification = {
  promptError: null,
  executionError: null,
  nodeErrors: [],
  hasBlockingError: false
}

export function useErrorClassification() {
  const executionErrorStore = useExecutionErrorStore()
  const workflowStore = useWorkflowStore()
  return computed(() => {
    const root = workflowStore.activeWorkflow?.graph ?? undefined
    return root
      ? executionErrorStore.diagnosticsFor(root).errorClassification
      : NO_ERRORS
  })
}
