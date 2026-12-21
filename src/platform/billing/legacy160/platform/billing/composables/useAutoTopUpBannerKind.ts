import { computed, watch } from 'vue'

import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { usePausedBanner } from '@/platform/billing/composables/usePausedBanner'
import { deriveAutoTopUpBanner } from '@/platform/billing/legacy160/platform/billing/composables/deriveAutoTopUpBanner'
import { useBillingAutoTopUpCard } from '@/platform/billing/legacy160/platform/billing/composables/useBillingAutoTopUpCard'
import { isCloud } from '@/platform/distribution/types'

export function useAutoTopUpBannerKind() {
  const billing = useBillingContext()
  const { autoTopUpEnabled, canManageAutoTopUp } = useBillingCapabilities()
  const { isPaused } = usePausedBanner()

  const readEnabled = computed(() => {
    if (!autoTopUpEnabled.value) return false
    return canManageAutoTopUp.value
  })
  const { state, ensureRead } = useBillingAutoTopUpCard()
  watch(
    readEnabled,
    (enabled) => {
      if (enabled) ensureRead()
    },
    { immediate: true },
  )

  return computed(() => {
    const read = state.value
    const loaded = read.kind === 'loaded' ? read.settings : null
    return deriveAutoTopUpBanner({
      enabled: autoTopUpEnabled.value,
      canManageAutoTopUp: canManageAutoTopUp.value,
      isPaused: isPaused.value,
      hasActivePlan: !isCloud || billing.subscription.value?.isActive === true,
      status: loaded?.status ?? null,
      disabledReason: loaded?.disabled_reason ?? null,
    })
  })
}
