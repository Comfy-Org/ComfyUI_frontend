import type { BillingPresentation } from './operationState'
import type { BillingStatusData } from './status'

export interface PresentationRoutingInput {
  readonly embeddedCheckoutAvailable: boolean
  readonly billingRail: BillingStatusData['billing_rail']
  readonly hostedUrl?: string
  readonly clientSecret?: string
}

export function selectBillingPresentation(
  input: PresentationRoutingInput,
): BillingPresentation {
  const backendChoseHostedPage =
    input.hostedUrl !== undefined && input.clientSecret === undefined
  if (backendChoseHostedPage) return 'hosted'
  if (!input.embeddedCheckoutAvailable) return 'hosted'
  return input.billingRail === 'stripe' ? 'embedded' : 'hosted'
}
