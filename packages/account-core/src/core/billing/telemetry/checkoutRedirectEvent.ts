import type {
  BillingOperationKind,
  BillingPresentation,
  HostedBillingDestination,
} from '#/core/billing/operationState'

import type { CheckoutMethodKind } from './checkoutJourney'

export type CheckoutHostedStep =
  | 'authentication'
  | 'payment_method'
  | 'invoice_payment'
  | 'checkout'

export type CheckoutRedirectNavigation = 'redirect' | 'new_tab'

export type CheckoutRedirectBillingEvent = {
  operation: 'checkout'
  outcome: 'pending'
  billing_op_id: string
  operation_type: BillingOperationKind
  presentation: BillingPresentation
  resumed?: boolean
  destination: HostedBillingDestination
  step: CheckoutHostedStep
  navigation: CheckoutRedirectNavigation
  method_kind?: CheckoutMethodKind
} & ({ stage: 'redirect_started' } | { stage: 'returned' })
