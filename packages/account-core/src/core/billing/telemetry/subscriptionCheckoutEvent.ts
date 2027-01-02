import type { SubscribeResponse } from '@comfyorg/ingest-types'

import type { BillingDeclineReason } from '#/core/billing/operationState'

import type {
  BillingCheckoutReceived,
  BillingFailed,
  BillingIntent,
  BillingRecoveredSucceeded,
  BillingRequestSent,
  BillingStarted,
  BillingTimedOut,
} from './stages'
import type {
  BillingCycle,
  PaymentIntentSource,
  SubscriptionCheckoutTier,
  SubscriptionCheckoutType,
} from './vocabulary'

export type SubscriptionCheckoutUi = 'embedded' | 'full_page'

export type SubscriptionCheckoutBillingEvent = {
  operation: 'subscription_checkout'
  billing_op_id?: string
  checkout_attempt_id?: string
  tier?: SubscriptionCheckoutTier
  cycle?: BillingCycle
  checkout_type?: SubscriptionCheckoutType
  checkout_ui?: SubscriptionCheckoutUi
  payment_intent_source?: PaymentIntentSource
  duration_ms?: number
} & (
  | BillingIntent
  | BillingCheckoutReceived<SubscribeResponse['status']>
  | BillingRequestSent
  | BillingStarted
  | BillingRecoveredSucceeded
  | (BillingFailed & { decline_reason?: BillingDeclineReason })
  | BillingTimedOut
)
