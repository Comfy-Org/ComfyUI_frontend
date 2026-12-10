import type { BillingFailed, BillingStarted, BillingSucceeded } from './stages'
import type { BillingTierKey, PaymentIntentSource } from './vocabulary'

export type DowngradeToPersonalBillingEvent = {
  operation: 'downgrade_to_personal'
  member_removal_count: number
  member_removal_failures: number
  target_tier?: BillingTierKey
  payment_intent_source?: PaymentIntentSource
  duration_ms?: number
} & (BillingStarted | BillingSucceeded | BillingFailed)
