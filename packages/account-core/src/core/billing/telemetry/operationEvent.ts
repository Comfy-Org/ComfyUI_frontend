import type { BillingPresentation } from '#/core/billing/operationState'

import type { BillingOperationTerminal, BillingStarted } from './stages'
import type {
  BillingCycle,
  PaymentIntentSource,
  SubscriptionCheckoutTier,
  SubscriptionCheckoutType,
} from './vocabulary'

export type BillingOperationBillingEvent = {
  operation: 'operation'
  billing_op_id?: string
  operation_type: 'subscription' | 'topup' | 'cancel' | 'retention'
  presentation?: BillingPresentation
  resumed?: boolean
  tier?: SubscriptionCheckoutTier
  cycle?: BillingCycle
  checkout_type?: SubscriptionCheckoutType
  payment_intent_source?: PaymentIntentSource
  duration_ms?: number
} & (BillingStarted | BillingOperationTerminal)
