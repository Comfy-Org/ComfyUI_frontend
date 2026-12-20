import type { BillingOperationState } from '@comfyorg/account-core/billing'
import { validateActionUrl } from '@comfyorg/account-core/billing'

import type {
  BillingAuthenticationState,
  BillingOperationPhase,
} from '@comfyorg/billing-core'

import { declineDetail } from './topupOperationView'

type OperationKind = BillingOperationState['kind']

type OperationStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'timeout'
  | 'reconciliation_needed'

export interface BillingOperationRecordView {
  readonly opId: string
  readonly kind: OperationKind
  readonly workspaceId: string
  readonly status: OperationStatus
  readonly actionUrl: string | null
  readonly phase: BillingOperationPhase | null
  readonly authenticationState: BillingAuthenticationState | null
  readonly isAuthenticating: boolean
  readonly canRetryAuthentication: boolean
  readonly errorMessage: string | null
  readonly cancelable: boolean
}

export function projectOperationRecord(
  state: BillingOperationState,
): BillingOperationRecordView | undefined {
  if (state.phase === 'superseded') return undefined

  const identity = {
    opId: state.id,
    kind: state.kind,
    workspaceId: state.scope.workspaceId,
  } as const

  if (state.phase !== 'pending') {
    return {
      ...identity,
      status: state.phase === 'timed_out' ? 'timeout' : state.phase,
      actionUrl: null,
      phase: null,
      authenticationState:
        state.phase === 'reconciliation_needed'
          ? 'reconciliation_needed'
          : null,
      isAuthenticating: false,
      canRetryAuthentication: false,
      errorMessage: null,
      cancelable: false,
    }
  }

  return {
    ...identity,
    status: 'pending',
    actionUrl: validateActionUrl(state.actionUrl) ?? null,
    phase: state.serverPhase ?? null,
    authenticationState: state.authenticationState ?? null,
    isAuthenticating: state.challenge?.status === 'in_progress',
    canRetryAuthentication: state.challenge?.status === 'required',
    errorMessage:
      state.authenticationState === 'failed_retryable'
        ? declineDetail(state.declineReason ?? 'authentication_failed')
        : null,
    cancelable: state.cancelable === true,
  }
}
