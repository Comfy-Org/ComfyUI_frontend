import type { CustomerActionHold } from '@comfyorg/account-core/billing'
import { isBlockedOnCustomerPhase } from '@comfyorg/account-core/billing'
import type {
  BillingAuthenticationState,
  BillingOperationPhase,
} from '@comfyorg/billing-core'

import type { ToastId } from '@/types/toastId'

export { isBlockedOnCustomerPhase }

type OperationStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'timeout'
  | 'reconciliation_needed'

interface CustomerAttentionOperation {
  readonly status: OperationStatus
  readonly actionUrl: string | null
  readonly authenticationState: BillingAuthenticationState | null
  readonly phase?: BillingOperationPhase | null
}

export function needsCustomerAttention(
  operation: CustomerAttentionOperation,
): boolean {
  return (
    operation.status === 'reconciliation_needed' ||
    (operation.status === 'pending' &&
      (operation.actionUrl !== null ||
        isBlockedOnCustomerPhase(operation.phase) ||
        operation.authenticationState === 'requires_action' ||
        operation.authenticationState === 'failed_retryable'))
  )
}

export type ProgressToastKind = 'processing' | 'action'

export interface ProgressToast {
  id: ToastId
  kind: ProgressToastKind
}

interface ProgressToastOperation {
  readonly actionUrl?: string | null
  readonly paymentMethodUrl?: string | null
  readonly phase?: BillingOperationPhase | null
}

export function isParkedCheckout(operation: ProgressToastOperation): boolean {
  return (
    operation.phase === 'awaiting_payment_method' &&
    (!operation.actionUrl || operation.actionUrl === operation.paymentMethodUrl)
  )
}

export function progressToastKind(
  operation: ProgressToastOperation,
): ProgressToastKind | undefined {
  if (operation.actionUrl) return 'action'
  if (isParkedCheckout(operation)) return undefined
  return 'processing'
}

interface LegacyActionOperation {
  readonly actionUrl: string | null
  readonly authenticationState: BillingAuthenticationState | null
  readonly isAuthenticating: boolean
}

export function legacyOperationActionHold(
  operation: LegacyActionOperation,
  holdsClientSecret: boolean,
): CustomerActionHold {
  return {
    authenticationState: operation.authenticationState,
    offersHostedPage: operation.actionUrl !== null,
    ...(holdsClientSecret && {
      challenge: operation.isAuthenticating ? 'in_progress' : 'required',
    }),
  }
}
