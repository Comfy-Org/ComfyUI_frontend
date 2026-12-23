import type {
  BillingDeclineReason,
  BillingOperationKind,
  BillingPresentation,
} from '#/core/billing/operationState'

export type CheckoutChallengeBillingEvent = {
  operation: 'checkout'
  outcome: 'pending'
  billing_op_id: string
  operation_type: BillingOperationKind
  presentation: BillingPresentation
  resumed?: boolean
} & (
  | { stage: 'challenge_required' }
  | { stage: 'challenge_completed' }
  | { stage: 'challenge_failed'; decline_reason?: BillingDeclineReason }
)
