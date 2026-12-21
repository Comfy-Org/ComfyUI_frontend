import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'

type ExecutionErrorStore = ReturnType<typeof useExecutionErrorStore>

export function seedRequiredInputMissingNodeError(
  store: ExecutionErrorStore,
  rootGraphId: RootGraphId,
  executionId: NodeExecutionId,
  inputName: string,
): void {
  store.recordNodeErrors(rootGraphId, {
    [executionId]: nodeError(
      [validationError('required_input_missing', inputName, {}, 'Missing', '')],
      'TestNode',
    ),
  })
}
