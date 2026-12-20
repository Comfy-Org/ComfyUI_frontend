import type { BillingAuthenticationState } from '@comfyorg/account-core/billing'

export interface CheckoutRecoveryState {
  readonly actionUrl: string | null
  readonly authenticationState: BillingAuthenticationState | null
  readonly reconciliationOperationId: string | null
  readonly embeddedCheckoutEnabled: boolean
}

export function isVerificationOffered({
  actionUrl,
  authenticationState,
}: CheckoutRecoveryState): boolean {
  return Boolean(actionUrl) && authenticationState !== 'failed_retryable'
}

export function isVerificationRecoveryActive(
  state: CheckoutRecoveryState,
): boolean {
  return (
    isVerificationOffered(state) ||
    (state.embeddedCheckoutEnabled &&
      (state.authenticationState === 'requires_action' ||
        state.authenticationState === 'failed_retryable' ||
        Boolean(state.reconciliationOperationId)))
  )
}

export type CheckoutPayAction = 'parked' | 'form' | 'pay' | 'subscribe'
