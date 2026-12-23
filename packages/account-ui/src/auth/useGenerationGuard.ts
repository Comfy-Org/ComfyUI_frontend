import { createBoundedOperation } from '@comfyorg/account-core/boundedOperation'
import type { BoundedOperation } from '@comfyorg/account-core/boundedOperation'
import { onScopeDispose } from 'vue'

export function useGenerationGuard(): BoundedOperation {
  const operation = createBoundedOperation()
  onScopeDispose(operation.abandon)
  return operation
}
