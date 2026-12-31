/**
 * Projections from the SDK's operation state and top-up result onto the two
 * shapes the top-up dialog already reads: the poller's operation record and
 * the `CreateTopupResponse` the legacy call returned, plus the terminal the
 * SDK observed where those shapes cannot hold it.
 */
import type {
  BillingDeclineReason,
  BillingOperationState,
  BillingOperationTerminal,
  BillingTelemetryFailure,
  HostedTopupCheckoutFailure,
  HostedTopupCheckoutResult,
  TopupBalanceAfter,
  TopupFailure,
  TopupPurchaseState,
  TopupResult,
} from '@comfyorg/account-core/billing'
import {
  declineDetailKey,
  unwrapServerCode,
} from '@comfyorg/account-core/billing'
import type {
  BillingAuthenticationState,
  BillingOperationPhase,
  CreateTopupResponse,
} from '@comfyorg/billing-core'

import { t } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

export interface TopupOperationView {
  readonly opId: string
  readonly status: 'pending' | 'reconciliation_needed'
  readonly actionUrl: string | null
  readonly phase: BillingOperationPhase | null
  readonly authenticationState: BillingAuthenticationState | null
  readonly authenticationDeadline?: string
  readonly isAuthenticating: boolean
  readonly canRetryAuthentication: boolean
  readonly errorMessage: string | null
}

export function declineDetail(reason: BillingDeclineReason): string {
  return t(`billingOperation.${declineDetailKey(reason)}`)
}

export function projectTopupOperation(
  state: BillingOperationState,
): TopupOperationView | undefined {
  if (state.kind !== 'topup') return undefined
  if (state.phase === 'reconciliation_needed') {
    return {
      opId: state.id,
      status: 'reconciliation_needed',
      actionUrl: null,
      phase: null,
      authenticationState: 'reconciliation_needed',
      isAuthenticating: false,
      canRetryAuthentication: false,
      errorMessage: null,
    }
  }
  if (state.phase !== 'pending') return undefined

  const authenticationState = state.authenticationState ?? null
  return {
    opId: state.id,
    status: 'pending',
    actionUrl: state.actionUrl ?? null,
    phase: state.serverPhase ?? null,
    authenticationState,
    authenticationDeadline: state.authenticationDeadline,
    isAuthenticating: state.challenge?.status === 'in_progress',
    canRetryAuthentication: state.challenge?.status === 'required',
    errorMessage:
      authenticationState === 'failed_retryable'
        ? declineDetail(state.declineReason ?? 'authentication_failed')
        : null,
  }
}

/**
 * A purchase the SDK settled without crediting, as the response the dialog
 * handles, carrying the terminal its status cannot: the decline reason, or
 * that this tab stopped watching, or that support must reconcile it.
 */
export class UncreditedTopupResponse implements CreateTopupResponse {
  readonly topup_id = ''

  constructor(
    readonly billing_op_id: string,
    readonly status: 'failed' | 'pending',
    readonly amount_cents: number,
    readonly terminal: BillingOperationTerminal,
  ) {}
}

function topupFailureError(
  failure: TopupFailure | HostedTopupCheckoutFailure,
): WorkspaceApiError {
  if (failure.code === 'OPERATION_ALREADY_PENDING') {
    return new WorkspaceApiError(
      t('billingOperation.topupAlreadyPendingDetail'),
      undefined,
      failure.code,
      'stale_operation',
    )
  }
  const serverCode = 'serverCode' in failure ? failure.serverCode : undefined
  const serverMessage =
    'serverMessage' in failure ? failure.serverMessage : undefined
  return new WorkspaceApiError(
    serverMessage ?? t('credits.topUp.unknownError'),
    'httpStatus' in failure ? failure.httpStatus : undefined,
    failure.code === 'INVALID_AMOUNT' || serverCode === undefined
      ? failure.code
      : unwrapServerCode(serverCode),
    topupFailureCategory(failure),
    undefined,
    'retryAfterSeconds' in failure ? failure.retryAfterSeconds : undefined,
    'details' in failure ? failure.details : undefined,
  )
}

function topupFailureCategory(
  failure: TopupFailure | HostedTopupCheckoutFailure,
): BillingTelemetryFailure['failure_category'] {
  switch (failure.code) {
    case 'REQUEST_FAILED':
      return failure.httpStatus === undefined ? 'network' : 'api_rejected'
    case 'SUPERSEDED':
      return 'stale_operation'
    case 'INVALID_AMOUNT':
    case 'INVALID_RETURN_URL':
      return 'validation'
    default:
      return 'api_rejected'
  }
}

/**
 * A settled result as the response the dialog handles today. `unsettled` is
 * the pending response: the server may still settle it, and the operation
 * stays visible through `projectTopupOperation`. `topup_id` is not surfaced
 * by the SDK and nothing reads it.
 */
export function projectTopupResult(
  result: TopupResult,
  amountCents: number,
): CreateTopupResponse {
  switch (result.status) {
    case 'ok':
      return {
        billing_op_id: result.operation.id,
        topup_id: '',
        status: 'completed',
        amount_cents: amountCents,
      }
    case 'declined':
      return new UncreditedTopupResponse(
        result.operation.id,
        'failed',
        amountCents,
        {
          stage: 'failed',
          outcome: 'failure',
          failure_category: 'provider_decline',
          decline_reason: result.operation.declineReason,
        },
      )
    case 'unsettled':
      return new UncreditedTopupResponse(
        result.operation.id,
        'pending',
        amountCents,
        result.operation.phase === 'timed_out'
          ? {
              stage: 'timeout',
              outcome: 'failure',
              failure_category: 'poll_timeout',
            }
          : {
              stage: 'failed',
              outcome: 'failure',
              failure_category: 'reconciliation_needed',
            },
      )
    case 'error':
      throw topupFailureError(result)
  }
}

/** A quote's credits, and whether Cloud named a payment configuration for paying it in the page. */
export interface TopupQuoteFacts {
  readonly credits: number
  readonly paymentConfigured: boolean
  readonly balanceAfter?: TopupBalanceAfter
  readonly hostedCheckoutRequired?: boolean
}

export type TopupPurchaseReceipt = Pick<
  TopupPurchaseState,
  | 'status'
  | 'autoTopUp'
  | 'effectiveMonthlyBudgetCents'
  | 'autoTopUpActivation'
  | 'autoTopUpActivationReason'
>

export function projectTopupPurchaseReceipt(
  purchase: TopupPurchaseReceipt,
): TopupPurchaseReceipt {
  const {
    status,
    autoTopUp,
    effectiveMonthlyBudgetCents,
    autoTopUpActivation,
    autoTopUpActivationReason,
  } = purchase
  return {
    status,
    autoTopUp,
    effectiveMonthlyBudgetCents,
    autoTopUpActivation,
    autoTopUpActivationReason,
  }
}

export interface OpenedTopupPurchase {
  readonly purchaseId: string
  readonly offersEnrollment: boolean
}

export type HostedCheckoutSession = Pick<
  Extract<HostedTopupCheckoutResult, { status: 'ok' }>,
  'url' | 'sessionId'
>

/** The hosted Checkout session, or the failure as the error the dialog handles. */
export function projectHostedTopupCheckoutResult(
  result: HostedTopupCheckoutResult,
): HostedCheckoutSession {
  if (result.status !== 'ok') throw topupFailureError(result)
  return result.sessionId === undefined
    ? { url: result.url }
    : { url: result.url, sessionId: result.sessionId }
}
