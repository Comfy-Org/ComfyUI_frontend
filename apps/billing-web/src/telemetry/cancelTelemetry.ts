import type {
  BillingPlansData,
  BillingTelemetryEvent,
  SubscriptionCommandResult,
} from '@comfyorg/account-core/billing'
import { isAnnualDuration } from '@comfyorg/account-ui/billing/checkout'

import { outcomeOfCommandResult } from '@/telemetry/attemptTelemetry'
import { billingWebTelemetry } from '@/telemetry/billingWebTelemetry'
import { checkoutTierOf } from '@/telemetry/subscriptionCheckoutTelemetry'

export type CanceledPlan = Pick<
  BillingPlansData['plans'][number],
  'tier' | 'duration'
>

export function createCancelFlowTelemetry({
  plan,
  track = billingWebTelemetry.trackBillingEvent,
}: {
  readonly plan: () => CanceledPlan | undefined
  readonly track?: (event: BillingTelemetryEvent) => void
}) {
  let open = false

  function describe() {
    const current = plan()
    return {
      operation: 'cancel',
      billing_client: 'sdk',
      current_tier: current && checkoutTierOf(current.tier),
      cycle:
        current && (isAnnualDuration(current.duration) ? 'yearly' : 'monthly'),
    } as const
  }

  return {
    intent() {
      if (open) return
      open = true
      track({ ...describe(), stage: 'intent', outcome: 'pending' })
    },
    abandoned() {
      if (!open) return
      open = false
      track({ ...describe(), stage: 'abandoned', outcome: 'pending' })
    },
    async confirm(
      command: () => Promise<SubscriptionCommandResult>,
    ): Promise<SubscriptionCommandResult> {
      open = false
      const result = await command()
      const outcome = outcomeOfCommandResult(result)
      if (result.status === 'error' && outcome.kind === 'failed')
        track({
          ...describe(),
          stage: 'failed',
          outcome: 'failure',
          ...outcome.failure,
        })
      return result
    },
  }
}
