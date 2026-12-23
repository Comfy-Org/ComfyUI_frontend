import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import type { SubscriptionRail } from '@/platform/billing/sdk/subscriptionOperationView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'

export function useSubscriptionRail(): SubscriptionRail | null {
  const { flags } = useFeatureFlags()
  return flags.billingSdkRailEnabled ? useBillingSdkStore() : null
}

export function useSubscriptionOperationView() {
  const { flags } = useFeatureFlags()
  const sdkStore = flags.billingSdkRailEnabled ? useBillingSdkStore() : null
  const operationStore = useBillingOperationStore()

  const isSettingUp = computed(() =>
    sdkStore ? sdkStore.isSettingUp : operationStore.isSettingUp,
  )

  const subscriptionActionUrl = computed(
    () =>
      (sdkStore ?? operationStore).subscriptionActionOperation?.actionUrl ??
      null,
  )

  return { isSettingUp, subscriptionActionUrl }
}
