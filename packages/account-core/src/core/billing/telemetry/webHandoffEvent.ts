import type { HostedBillingIntent, PaymentIntentSource } from './vocabulary'

export type WebHandoffBillingEvent = {
  operation: 'web_handoff'
  stage: 'opened'
  outcome: 'pending'
  intent: HostedBillingIntent
  result: 'opened' | 'blocked'
  payment_intent_source?: PaymentIntentSource
  correlation_id: string
}
