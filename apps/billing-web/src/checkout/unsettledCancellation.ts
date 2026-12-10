import { shallowRef } from 'vue'

import type { BillingOperationState } from '@comfyorg/account-core/billing'

export function cancellationSettled(operation: BillingOperationState) {
  return operation.phase === 'failed' || operation.phase === 'succeeded'
}

/** An unanswered cancel belongs to the billed workspace and survives a reload in this tab. */
export function useUnsettledCancellation(workspace: string | undefined) {
  const key = workspace
    ? 'comfy.billing-web.unsettled-cancel:' + workspace
    : undefined
  const operationId = shallowRef<string>()
  try {
    if (key !== undefined)
      operationId.value = sessionStorage.getItem(key) ?? undefined
  } catch {
    // The mounted checkout still holds the cancellation.
  }

  function update(id: string | undefined) {
    operationId.value = id
    if (key === undefined) return
    try {
      if (id === undefined) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, id)
    } catch {
      // The mounted checkout still holds the cancellation.
    }
  }

  return {
    operationId,
    remember: (id: string) => update(id),
    clear(id: string) {
      if (operationId.value === id) update(undefined)
    }
  }
}
