import type {
  BillingClient,
  BillingTelemetryFailure,
  CancelOperationResult,
  PaymentPortalResult,
  PreviewSubscribeInput,
  PreviewSubscribeResult,
  SubscribeInput,
  SubscriptionCommandFailure,
  SubscriptionCommandOutcome,
  SubscriptionCommandResult,
} from '@comfyorg/account-core/billing'
import { failureCategoryFor } from '@comfyorg/account-core/billing'
import type {
  PreviewSubscribeResponse,
  SubscribeResponse,
} from '@comfyorg/billing-core'

import { t } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

import { declineDetail } from './topupOperationView'

/** False only when the server said the state already held: no operation was issued, so the lifecycle reported nothing. */
export interface SettledCommand {
  readonly operationObserved: boolean
}

/**
 * A subscribe response as the checkout reads it. `requiredPayment` is set only
 * by the SDK rail, where `status` is always the settled `subscribed`: it says
 * whether the server had to take a payment from the customer to get there.
 * The legacy path leaves it unset. `operationObserved` is set on the same rail,
 * for the same reason as on `SettledCommand`.
 */
export interface SettledSubscribeResponse
  extends SubscribeResponse, Partial<SettledCommand> {
  readonly requiredPayment?: boolean
}

export class SettledOperationError extends WorkspaceApiError {
  constructor(
    message: string,
    phase: string,
    readonly billingOpId: string | undefined,
    failureCategory?: BillingTelemetryFailure['failure_category'],
  ) {
    super(message, undefined, phase, failureCategory)
    this.name = 'SettledOperationError'
  }
}

import type { BillingOperationRecordView } from './operationRecordView'

export function billingClientOf(rail: SubscriptionRail | null): BillingClient {
  return rail?.subscriptionRouteAvailable ? 'sdk' : 'legacy'
}

export type SubscriptionRailOutcome<T = void> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'error'; readonly error: Error }
  | { readonly status: 'unavailable' }

export interface SubscriptionRail {
  readonly subscriptionActionUrl: string | null
  readonly subscriptionActionOperation: BillingOperationRecordView | undefined
  readonly subscriptionRouteAvailable: boolean
  getOperation: (opId: string) => BillingOperationRecordView | undefined
  subscribe: (
    input: SubscribeInput,
    options?: { readonly callerStarted?: boolean },
  ) => Promise<SubscriptionRailOutcome<SettledSubscribeResponse>>
  previewSubscribe: (
    input: PreviewSubscribeInput,
  ) => Promise<SubscriptionRailOutcome<PreviewSubscribeResponse>>
  cancelSubscription: () => Promise<SubscriptionRailOutcome<SettledCommand>>
  resubscribe: () => Promise<SubscriptionRailOutcome<SettledCommand>>
  openPaymentPortal: (
    returnUrl: string,
  ) => Promise<SubscriptionRailOutcome<string>>
  cancelOperation: (opId: string) => Promise<SubscriptionRailOutcome>
}

const UNAVAILABLE = { status: 'unavailable' } as const

const OBSERVED: SubscriptionRailOutcome<SettledCommand> = {
  status: 'ok',
  value: { operationObserved: true },
}

const ALREADY_HELD: SubscriptionRailOutcome<SettledCommand> = {
  status: 'ok',
  value: { operationObserved: false },
}

function nothingChargedEarlierPaymentStillToFinish(
  code: SubscriptionCommandFailure['code'],
): SubscriptionRailOutcome<never> {
  return {
    status: 'error',
    error: new WorkspaceApiError(
      t('billingOperation.operationAlreadyPendingDetail'),
      undefined,
      code,
    ),
  }
}

function projectFailure(
  failure: SubscriptionCommandFailure,
): SubscriptionRailOutcome<never> {
  const httpStatus = 'httpStatus' in failure ? failure.httpStatus : undefined
  if (httpStatus === 404) return UNAVAILABLE

  if (failure.code === 'OPERATION_ALREADY_PENDING')
    return nothingChargedEarlierPaymentStillToFinish(failure.code)

  const serverCode = 'serverCode' in failure ? failure.serverCode : undefined
  const serverMessage =
    'serverMessage' in failure ? failure.serverMessage : undefined
  return {
    status: 'error',
    error: new WorkspaceApiError(
      serverMessage ?? t('billingOperation.subscriptionFailedDetail'),
      httpStatus,
      serverCode ?? failure.code,
    ),
  }
}

function unsuccessfulSettleDetail({
  operation,
  phase,
}: SubscriptionCommandOutcome): string {
  if (operation?.phase === 'failed')
    return declineDetail(operation.declineReason)
  if (phase === 'timed_out')
    return t(
      operation?.kind === 'cancel'
        ? 'billingOperation.cancelTimeout'
        : 'billingOperation.subscriptionTimeout',
    )
  return t('billingOperation.subscriptionFailedDetail')
}

function projectUnsuccessfulSettle(
  outcome: SubscriptionCommandOutcome,
): SubscriptionRailOutcome<never> {
  const { operation, phase } = outcome
  return {
    status: 'error',
    error: new SettledOperationError(
      unsuccessfulSettleDetail(outcome),
      phase,
      operation?.id,
      operation && failureCategoryFor(operation),
    ),
  }
}

export function projectSubscriptionResult(
  result: SubscriptionCommandResult,
): SubscriptionRailOutcome<SettledCommand> {
  if (result.status === 'error') return projectFailure(result)
  const { phase, operation } = result.value
  if (phase !== 'succeeded') return projectUnsuccessfulSettle(result.value)
  return operation === undefined ? ALREADY_HELD : OBSERVED
}

export function projectSubscribeResult(
  result: SubscriptionCommandResult,
): SubscriptionRailOutcome<SettledSubscribeResponse> {
  if (result.status === 'error') return projectFailure(result)
  const { phase, operation, issuedStatus } = result.value
  if (phase !== 'succeeded' || operation === undefined) {
    return projectUnsuccessfulSettle(result.value)
  }
  return {
    status: 'ok',
    value: {
      billing_op_id: operation.id,
      status: 'subscribed',
      requiredPayment: issuedStatus !== 'subscribed',
      operationObserved: true,
    },
  }
}

export function projectPreviewSubscribeResult(
  result: PreviewSubscribeResult,
): SubscriptionRailOutcome<PreviewSubscribeResponse> {
  return result.status === 'error'
    ? projectFailure(result)
    : { status: 'ok', value: result.value }
}

export function projectPaymentPortalResult(
  result: PaymentPortalResult,
): SubscriptionRailOutcome<string> {
  if (result.status === 'error') return projectFailure(result)
  return { status: 'ok', value: result.value.url }
}

const CANCEL_REFUSAL_COPY = {
  NOT_CANCELABLE: 'billingOperation.cancelPaymentNotCancelable',
  PAYMENT_IN_FLIGHT: 'billingOperation.cancelPaymentInFlight',
} as const

export function projectCancelOperationResult(
  result: CancelOperationResult,
): SubscriptionRailOutcome {
  if (result.status !== 'not_canceled' && result.status !== 'error')
    return { status: 'ok', value: undefined }
  return {
    status: 'error',
    error: new WorkspaceApiError(
      t(
        result.status === 'not_canceled'
          ? CANCEL_REFUSAL_COPY[result.code]
          : 'billingOperation.cancelPaymentFailed',
      ),
      'httpStatus' in result ? result.httpStatus : undefined,
      result.code,
    ),
  }
}
