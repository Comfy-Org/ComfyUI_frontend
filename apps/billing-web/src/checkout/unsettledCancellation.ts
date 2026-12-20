import { shallowRef } from 'vue'

import type { BillingOperationState } from '@comfyorg/account-core/billing'

export function cancellationSettled(operation: BillingOperationState) {
  return operation.phase === 'failed' || operation.phase === 'succeeded'
}

function trySessionStorage<T>(access: (storage: Storage) => T): T | undefined {
  try {
    return access(sessionStorage)
  } catch {
    return undefined
  }
}

export function useUnsettledCancellation(workspace: string | undefined) {
  const key = workspace
    ? 'comfy.billing-web.unsettled-cancel:' + workspace
    : undefined
  const operationId = shallowRef(
    key === undefined
      ? undefined
      : (trySessionStorage((storage) => storage.getItem(key)) ?? undefined),
  )

  function update(id: string | undefined) {
    operationId.value = id
    if (key === undefined) return
    trySessionStorage((storage) => {
      if (id === undefined) storage.removeItem(key)
      else storage.setItem(key, id)
    })
  }

  return {
    operationId,
    remember: (id: string) => update(id),
    clear(id: string) {
      if (operationId.value === id) update(undefined)
    },
  }
}
