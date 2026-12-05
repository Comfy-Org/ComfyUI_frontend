import { onScopeDispose } from 'vue'

import { createBoundedOperation } from '@comfyorg/account-core/boundedOperation'
import type { BoundedOperation } from '@comfyorg/account-core/boundedOperation'

export function useGenerationGuard(): BoundedOperation {
  const operation = createBoundedOperation()
  onScopeDispose(operation.abandon)
  return operation
}
