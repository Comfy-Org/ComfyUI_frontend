import { computed } from 'vue'
import type { Ref } from 'vue'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { getPlanCreditGrant } from '@/platform/billing/subscription/utils/planCreditGrant'
import { deriveCreditsCard } from '@/platform/billing/legacy160/platform/billing/components/billingTab/creditsCard'
import type { PlanRowState } from '@/platform/billing/legacy160/platform/billing/components/billingTab/planRow'

export function useBillingCreditsCard(planRow: Ref<PlanRowState>) {
  const {
    balance,
    billingStatus,
    subscription,
    currentTeamCreditStop,
    nextCreditRefillAt,
    periodCreditGrant,
  } = useBillingContext()

  const planPoolCredits = computed(
    () =>
      getPlanCreditGrant({
        tier: subscription.value?.tier,
        duration: subscription.value?.duration,
        teamMonthlyCredits: currentTeamCreditStop.value?.credits_monthly,
      })?.credits ?? null,
  )

  const state = computed(() =>
    deriveCreditsCard({
      balance: balance.value,
      planKind: planRow.value.kind,
      billingStatus: billingStatus.value,
      periodCreditGrant: periodCreditGrant.value,
      planPoolCredits: planPoolCredits.value,
      nextCreditRefillAt: nextCreditRefillAt.value,
      endDate: planRow.value.kind === 'ending' ? planRow.value.endsAt : null,
    }),
  )

  return { state }
}
