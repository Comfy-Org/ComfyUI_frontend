import type { BillingFailed } from './stages'

export type BillingPortalTarget =
  | 'payment_methods'
  | 'invoices'
  | 'manage_subscription'
  | 'payment_recovery'

export type PortalBillingEvent = {
  operation: 'portal'
  target: BillingPortalTarget
} & (
  | { stage: 'opened'; outcome: 'pending' }
  | BillingFailed
  | { stage: 'returned'; outcome: 'pending' }
)
