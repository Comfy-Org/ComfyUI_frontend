import { ref, shallowReadonly } from 'vue'
import type { Ref } from 'vue'

import type {
  BillingEntry,
  BillingEntryErrorCode,
  BillingEntryResult,
} from '@comfyorg/billing-contract'

const entry = ref<BillingEntry | undefined>()
const error = ref<BillingEntryErrorCode | undefined>()

export interface BillingEntryState {
  readonly entry: Readonly<Ref<BillingEntry | undefined>>
  readonly error: Readonly<Ref<BillingEntryErrorCode | undefined>>
}

export function useBillingEntry(): BillingEntryState {
  return { entry: shallowReadonly(entry), error: shallowReadonly(error) }
}

export function recordBillingEntry(
  result: BillingEntryResult | undefined,
): void {
  entry.value = result?.status === 'ok' ? result.entry : undefined
  error.value = result?.status === 'error' ? result.code : undefined
}
