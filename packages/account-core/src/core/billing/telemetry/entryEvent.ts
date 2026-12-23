import type {
  PaymentIntentSource,
  SubscriptionCheckoutTier,
} from './vocabulary'

export type EntryBillingEvent = {
  operation: 'entry'
  outcome: 'pending'
  payment_intent_source?: PaymentIntentSource
} & (
  | {
      stage: 'paywall_shown'
      current_tier?: SubscriptionCheckoutTier
    }
  | { stage: 'add_credits_clicked' }
  | {
      stage: 'pricing_link_refused'
      reason: 'pricing_surface_unavailable' | 'cannot_manage_subscription'
      phase: 'before_catalog_fetch' | 'after_catalog_fetch'
    }
)
