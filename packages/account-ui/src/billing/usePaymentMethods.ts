import { computed, ref, shallowReadonly } from 'vue'
import type { ComputedRef, Ref } from 'vue'

import type {
  BillingFailure,
  BillingResult,
  PaymentMethodsSnapshot,
  SavedPaymentMethod,
} from '@comfyorg/account-core/billing'

import type { BillingClient } from './billingClient'
import { useBillingClient } from './billingClient'

export interface PaymentMethodsOptions {
  readonly client?: Pick<BillingClient, 'paymentMethods'>
  readonly immediate?: boolean
}

export interface PaymentMethods {
  readonly methods: Readonly<Ref<readonly SavedPaymentMethod[] | undefined>>
  readonly defaultMethod: ComputedRef<SavedPaymentMethod | undefined>
  readonly loading: Readonly<Ref<boolean>>
  readonly failure: Readonly<Ref<BillingFailure | undefined>>
  readonly refresh: () => Promise<BillingResult<PaymentMethodsSnapshot>>
  readonly invalidateAndRefresh: () => Promise<
    BillingResult<PaymentMethodsSnapshot>
  >
}

export function usePaymentMethods(
  options: PaymentMethodsOptions = {},
): PaymentMethods {
  const { paymentMethods: reader } = useBillingClient(options.client)
  const { immediate = true } = options
  const methods = ref<readonly SavedPaymentMethod[] | undefined>(
    reader.getSnapshot()?.methods,
  )
  const loading = ref(false)
  const failure = ref<BillingFailure | undefined>()

  let latestAttempt = 0

  async function refresh() {
    const attempt = ++latestAttempt
    loading.value = true
    const result = await reader.read()
    if (attempt !== latestAttempt) return result
    loading.value = false
    if (result.status === 'ok') {
      methods.value = result.value.methods
      failure.value = undefined
    } else if (result.code === 'SUPERSEDED') {
      methods.value = undefined
      failure.value = undefined
    } else {
      failure.value = result
    }
    return result
  }

  function invalidateAndRefresh() {
    reader.invalidate()
    methods.value = undefined
    return refresh()
  }

  if (immediate) void refresh()

  return {
    methods: shallowReadonly(methods),
    defaultMethod: computed(() =>
      methods.value?.find((method) => method.is_default),
    ),
    loading: shallowReadonly(loading),
    failure: shallowReadonly(failure),
    refresh,
    invalidateAndRefresh,
  }
}
