import type {
  BillingDeclineReason,
  BillingOperationState,
  BillingRecoveryAction,
  PendingBillingOperation,
} from './operationState'

export type PaymentStep =
  | 'select'
  | 'preview'
  | 'verifying'
  | 'canceled'
  | 'declined'
  | 'processing_error'
  | 'payment_received_hold'
  | 'success'

export type HostPaymentStep = 'select' | 'preview' | 'canceled'

export type PaymentReasonKey =
  | BillingDeclineReason
  | 'checkout_expired'
  | 'generic'

export interface PaymentProjection {
  readonly step: PaymentStep
  readonly reasonKey?: PaymentReasonKey
  readonly recoveryAction?: BillingRecoveryAction
  readonly operationId?: string
  readonly noChargeConfirmed: boolean
}

const PROCESSING_REASONS: ReadonlySet<PaymentReasonKey> = new Set([
  'processing_error',
  'generic',
])

const RECOVERY_ACTIONS: Readonly<Record<BillingRecoveryAction, true>> = {
  retry: true,
  replace_payment_method: true,
  authenticate_payment: true,
  contact_support: true,
}

function knownRecoveryAction(
  action: string | undefined,
): BillingRecoveryAction | undefined {
  return action !== undefined && isRecoveryAction(action) ? action : undefined
}

function isRecoveryAction(action: string): action is BillingRecoveryAction {
  return Object.hasOwn(RECOVERY_ACTIONS, action)
}

function stepForReason(reason: PaymentReasonKey): PaymentStep {
  return PROCESSING_REASONS.has(reason) ? 'processing_error' : 'declined'
}

function awaitsVerification(state: PendingBillingOperation): boolean {
  const challengeOpen =
    state.challenge !== undefined && state.challenge.status !== 'completed'
  return challengeOpen || state.actionUrl !== undefined
}

export function awaitsHostedAction(state: PendingBillingOperation): boolean {
  return state.actionUrl !== undefined
}

function projectPending(
  state: PendingBillingOperation,
  hostStep: HostPaymentStep,
): PaymentProjection {
  const base = { operationId: state.id, noChargeConfirmed: false } as const
  if (hostStep === 'canceled') return { ...base, step: 'canceled' }
  const reason =
    state.declineReason ??
    (state.challenge?.status === 'failed' ? 'authentication_failed' : undefined)
  if (reason !== undefined) {
    const recoveryAction = knownRecoveryAction(state.recoveryAction)
    return {
      ...base,
      step: stepForReason(reason),
      reasonKey: reason,
      ...(recoveryAction === undefined ? {} : { recoveryAction }),
    }
  }
  return {
    ...base,
    step: awaitsVerification(state) ? 'verifying' : 'preview',
  }
}

export function projectPaymentStep(
  operation: BillingOperationState | undefined,
  hostStep: HostPaymentStep,
): PaymentProjection {
  if (operation === undefined) {
    return { step: hostStep, noChargeConfirmed: false }
  }
  const base = { operationId: operation.id, noChargeConfirmed: false } as const
  switch (operation.phase) {
    case 'pending':
      return projectPending(operation, hostStep)
    case 'succeeded':
      return { ...base, step: 'success' }
    case 'failed': {
      const recoveryAction =
        knownRecoveryAction(operation.recoveryAction) ??
        (operation.retryable ? undefined : 'contact_support')
      return {
        ...base,
        step: stepForReason(operation.declineReason),
        reasonKey: operation.declineReason,
        ...(recoveryAction === undefined ? {} : { recoveryAction }),
      }
    }
    case 'reconciliation_needed':
      return { ...base, step: 'processing_error', reasonKey: 'generic' }
    case 'timed_out':
      return hostStep === 'canceled'
        ? { ...base, step: 'canceled' }
        : { ...base, step: 'processing_error', reasonKey: 'generic' }
    case 'superseded':
      return { ...base, step: hostStep === 'canceled' ? 'canceled' : 'select' }
  }
}
