import { computed } from 'vue'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useTeamPlan } from '@/platform/billing/composables/useTeamPlan'
import { isSalesManagedTier } from '@/platform/billing/subscription/constants/tierPricing'

export function usePlanEnded() {
  const { subscription, subscriptionStatus, canAccessSubscriptionFeatures } =
    useBillingContext()
  const { hasTeamPlan } = useTeamPlan()

  const isPlanTerminal = computed(
    () =>
      subscriptionStatus.value === 'ended' ||
      (subscriptionStatus.value === 'canceled' &&
        !canAccessSubscriptionFeatures.value),
  )
  const isPlanEnded = computed(() => {
    if (!isPlanTerminal.value) return false
    if (hasTeamPlan.value) return true
    const tier = subscription.value?.tier
    return tier != null && isSalesManagedTier(tier)
  })
  const isSalesManagedPlan = computed(() => {
    const tier = subscription.value?.tier
    return tier == null ? true : isSalesManagedTier(tier)
  })
  const isEnterprisePlan = computed(
    () => subscription.value?.tier === 'ENTERPRISE',
  )

  return { isPlanEnded, isPlanTerminal, isSalesManagedPlan, isEnterprisePlan }
}
