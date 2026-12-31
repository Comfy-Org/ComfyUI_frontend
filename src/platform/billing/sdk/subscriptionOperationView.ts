/**
 * Projections from the SDK's subscription results onto what the workspace
 * billing adapter already does with the legacy calls: succeed, throw a
 * `WorkspaceApiError`, or hand the action back so the legacy call runs.
 *
 * A 404 is the third case. The backend gate on these routes is independent of
 * the client flag, so a rail that is on before the routes are deployed must
 * leave the customer on the path that still works.
 */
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
 * The legacy path leaves it unset — there a `subscribed` response is a plan
 * that was already active, and the poller it never started is what drew the
 * same line. `operationObserved` is set on the same rail, for the same reason
 * as on `SettledCommand`.
 */
export interface SettledSubscribeResponse
  extends SubscribeResponse, Partial<SettledCommand> {
  readonly requiredPayment?: boolean
}

/** The lifecycle drove the operation to a failed terminal and reported it; a refused attempt stays a plain `WorkspaceApiError` for the caller to report. */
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

/** The client a subscription action issued now runs on: the rail while its routes serve, else the legacy call. */
export function billingClientOf(rail: SubscriptionRail | null): BillingClient {
  return rail?.subscriptionRouteAvailable ? 'sdk' : 'legacy'
}

export type SubscriptionRailOutcome<T = void> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'error'; readonly error: Error }
  /** The route is not deployed here; the caller runs its legacy path. */
  | { readonly status: 'unavailable' }

/**
 * The subscription actions the host routes through the SDK. Cancel and
 * resubscribe report only whether they settled; the portal hands back the URL
 * the host opens; subscribe and its quote hand back the bodies the checkout
 * already reads.
 */
export interface SubscriptionRail {
  /**
   * The hosted step a subscribe on this rail is parked on, or null. The rail
   * opens it once itself, so this is what the checkout puts behind a button
   * when the browser blocked that open.
   */
  readonly subscriptionActionUrl: string | null
  /**
   * The subscribe waiting on the customer, as the poller's record. The checkout
   * drives its parked-recovery prompt, its authentication state and its busy
   * state off this, so on this rail it has to come from the lifecycle.
   */
  readonly subscriptionActionOperation: BillingOperationRecordView | undefined
  /** A subscribe that can still settle as paid, whether or not it waits on the customer. */
  readonly unsettledSubscriptionOperation:
    | BillingOperationRecordView
    | undefined
  /** False once this tab's backend answered that the routes are not deployed. */
  readonly subscriptionRouteAvailable: boolean
  /** One operation by id, unscoped: the caller compares the workspace itself. */
  getOperation: (opId: string) => BillingOperationRecordView | undefined
  /** `callerStarted`: the caller reported `started`, so the rail reports only the terminal. */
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
  /** Asks the server to drop a pending payment it reported `cancelable`. */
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

/**
 * The failure as the adapter's own error. `serverCode` lands where the
 * adapter already keeps `WorkspaceApiError.code`, and the server's own
 * sentence is the message, as on the legacy rail.
 */
function projectFailure(
  failure: SubscriptionCommandFailure,
): SubscriptionRailOutcome<never> {
  const httpStatus = 'httpStatus' in failure ? failure.httpStatus : undefined
  if (httpStatus === 404) return UNAVAILABLE

  // Nothing failed and nothing was charged, so the generic subscription
  // failure would misread. The earlier payment is what the customer has to
  // finish, and this sentence is the only thing that says so.
  if (failure.code === 'OPERATION_ALREADY_PENDING') {
    return {
      status: 'error',
      error: new WorkspaceApiError(
        t('billingOperation.operationAlreadyPendingDetail'),
        undefined,
        failure.code,
      ),
    }
  }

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

/**
 * A command that settled anywhere but `succeeded` failed for the customer,
 * exactly as a poller operation that ends in any other status does. A success
 * with no operation is the server saying the state already held.
 */
export function projectSubscriptionResult(
  result: SubscriptionCommandResult,
): SubscriptionRailOutcome<SettledCommand> {
  if (result.status === 'error') return projectFailure(result)
  const { phase, operation } = result.value
  if (phase !== 'succeeded') return projectUnsuccessfulSettle(result.value)
  return operation === undefined ? ALREADY_HELD : OBSERVED
}

/**
 * A settled subscribe as the body `handleSubscribeResponse` already handles.
 * The SDK waits for the operation, so by the time this projects there is
 * nothing left to poll: the status is always the settled `subscribed`, never
 * the response's `needs_payment_method` or `pending_payment`, both of which
 * the lifecycle drove to a conclusion first. `issuedStatus` is what the
 * server answered before that, so `requiredPayment` keeps the line the legacy
 * poller drew: it watched — and so counted and announced — exactly the
 * subscribes the server could not activate on the spot. An adopted operation
 * carries no issued status and is one the server was still settling, which is
 * the same side of that line.
 *
 * An outcome carries no operation only when the server answered that the
 * requested state already held, which subscribe never reaches: the route
 * documents no already-held code.
 */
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

/**
 * A cancel the server took is done: the lifecycle it woke re-reads the
 * operation and settles it. Anything else reads as our own copy; the
 * server's text stays diagnostic.
 */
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
