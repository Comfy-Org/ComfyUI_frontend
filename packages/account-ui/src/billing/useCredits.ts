import { ref, shallowReadonly } from 'vue'
import type { Ref } from 'vue'

import type {
  BillingBalance,
  BillingFailure,
  BillingResult,
  CreditsSnapshot,
} from '@comfyorg/account-core/billing'

import type { BillingClient } from './billingClient'
import { useBillingClient } from './billingClient'

export interface CreditsOptions {
  readonly client?: Pick<BillingClient, 'credits'>
  readonly immediate?: boolean
}

export interface Credits {
  readonly balance: Readonly<Ref<BillingBalance | undefined>>
  readonly loading: Readonly<Ref<boolean>>
  readonly failure: Readonly<Ref<BillingFailure | undefined>>
  readonly refresh: () => Promise<BillingResult<CreditsSnapshot>>
}

export function useCredits(options: CreditsOptions = {}): Credits {
  const { credits } = useBillingClient(options.client)
  const { immediate = true } = options
  const balance = ref<BillingBalance | undefined>(
    credits.getSnapshot()?.balance,
  )
  const loading = ref(false)
  const failure = ref<BillingFailure | undefined>()

  let latest = 0

  async function refresh() {
    const attempt = ++latest
    loading.value = true
    const result = await credits.read()
    if (attempt !== latest) return result

    loading.value = false
    if (result.status === 'ok') {
      balance.value = result.value.balance
      failure.value = undefined
    } else if (result.code === 'SUPERSEDED') {
      balance.value = undefined
      failure.value = undefined
    } else {
      failure.value = result
    }
    return result
  }

  if (immediate) void refresh()

  return {
    balance: shallowReadonly(balance),
    loading: shallowReadonly(loading),
    failure: shallowReadonly(failure),
    refresh,
  }
}
