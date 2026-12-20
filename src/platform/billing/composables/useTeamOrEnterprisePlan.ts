import { computed } from 'vue'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'

export function useTeamOrEnterprisePlan() {
  const { isTeamPlan, tier } = useBillingContext()
  return computed(() =>
    pendingServerFact(
      'BE-28181',
      isTeamPlan.value || tier.value === 'TEAM' || tier.value === 'ENTERPRISE',
    ),
  )
}
