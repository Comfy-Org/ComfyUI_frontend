export type AutoTopUpCardAction = 'turn_on' | 'manage' | 'update_payment'

export type PlatformHandoffDestination =
  | { target: 'auto_top_up'; action: AutoTopUpCardAction }
  | { target: 'plans' | 'open_billing' | 'usage' | 'budgets' }

export type PlatformHandoffBillingEvent = {
  operation: 'platform_handoff'
  stage: 'opened'
  outcome: 'pending'
  correlation_id: string
} & PlatformHandoffDestination
