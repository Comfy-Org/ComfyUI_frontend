import type {
  Plan,
  SubscriptionDuration,
  TeamCreditStops,
  TeamCreditStopSummary,
} from '@comfyorg/billing-core'
import { computed } from 'vue'

import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'

export interface NextInvoiceInputs {
  subscription: SubscriptionInfo | null
  planSlug: string | null
  plans: Plan[]
  teamCreditStops: TeamCreditStops | null
  currentTeamCreditStop: TeamCreditStopSummary | null
}

export interface NextInvoice {
  amountCents: number
  renewalDate: string | null
  duration: SubscriptionDuration
}

export function deriveNextInvoice({
  subscription,
  planSlug,
  plans,
  teamCreditStops,
  currentTeamCreditStop,
}: NextInvoiceInputs): NextInvoice | null {
  if (!subscription?.isActive || subscription.isCancelled) return null

  const duration = subscription.duration === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY'
  const stop = teamCreditStops?.stops.find(
    ({ id }) => id === currentTeamCreditStop?.id,
  )
  const plan = plans.find(
    (candidate) =>
      candidate.slug === planSlug && candidate.duration === duration,
  )
  const amountCents = stop
    ? duration === 'ANNUAL'
      ? stop.yearly.price_cents * 12
      : stop.monthly.price_cents
    : plan?.price_cents

  if (!amountCents || amountCents <= 0) return null

  return {
    amountCents,
    renewalDate: subscription.renewalDate,
    duration,
  }
}

export function useNextInvoice() {
  const {
    subscription,
    currentPlanSlug,
    plans,
    teamCreditStops,
    currentTeamCreditStop,
  } = useBillingContext()

  const nextInvoice = computed(() =>
    deriveNextInvoice({
      subscription: subscription.value,
      planSlug: currentPlanSlug.value,
      plans: plans.value,
      teamCreditStops: teamCreditStops.value,
      currentTeamCreditStop: currentTeamCreditStop.value,
    }),
  )

  return { nextInvoice }
}
