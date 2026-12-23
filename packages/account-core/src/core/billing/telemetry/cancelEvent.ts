import type { BillingFailed, BillingIntent } from './stages'
import type { BillingCycle, SubscriptionCheckoutTier } from './vocabulary'

type CancelAbandoned = {
  stage: 'abandoned'
  outcome: 'pending'
}

export type CancelBillingEvent = {
  operation: 'cancel'
  current_tier?: SubscriptionCheckoutTier
  cycle?: BillingCycle
} & (BillingIntent | CancelAbandoned | BillingFailed)
