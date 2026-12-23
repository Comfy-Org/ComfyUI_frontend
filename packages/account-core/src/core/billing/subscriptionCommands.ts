import {
  zCancelBillingOpResponse,
  zCancelSubscriptionResponse2,
  zPaymentPortalResponse,
  zPreviewPlanInfo,
  zPreviewSubscribeRequest,
  zPreviewSubscribeResponse,
  zResubscribeResponse,
  zSubscribeRequest,
  zSubscribeResponse,
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { BillingFailure, BillingTransport } from './billingContracts'
import { matchesServerCode } from './billingContracts'
import type { CapabilitiesReader } from './capabilities'
import type { CreditsReader } from './credits'
import type {
  BillingOperationLifecycle,
  IssuedBillingOperation,
} from './operationLifecycle'
import { operationRoute } from './operationLifecycle'
import type {
  BillingOperationKind,
  BillingOperationState,
  PendingBillingOperation,
} from './operationState'
import { validateActionUrl } from './operationState'
import type { ParsedBillingBody } from './sharedRead'
import { readValidatedBillingResponse } from './sharedRead'
import type { BillingStatusReader } from './status'
import { SubscriptionDiscountSchema } from './subscriptionDiscount'
import { wireCents } from './wireCents'

export const SUBSCRIBE_ROUTE = '/billing/subscribe'
export const RESUBSCRIBE_ROUTE = '/billing/subscription/resubscribe'
export const CANCEL_SUBSCRIPTION_ROUTE = '/billing/subscription/cancel'
export const PAYMENT_PORTAL_ROUTE = '/billing/payment-portal'
export const PREVIEW_SUBSCRIBE_ROUTE = '/billing/preview-subscribe'

export function cancelOperationRoute(operationId: string): string {
  return `${operationRoute(operationId)}/cancel`
}

const NO_ACTIVE_SUBSCRIPTION_SERVER_CODE = 'NO_ACTIVE_SUBSCRIPTION'
const REACTIVATION_CONFIRMATION_REQUIRED_SERVER_CODE =
  'REACTIVATION_CONFIRMATION_REQUIRED'
const NOT_SCHEDULED_FOR_CANCELLATION_SERVER_CODE =
  'NOT_SCHEDULED_FOR_CANCELLATION'
const ALREADY_CANCELED_SERVER_CODE = 'ALREADY_CANCELED'
const SUBSCRIPTION_QUOTE_STALE_SERVER_CODE = 'SUBSCRIPTION_QUOTE_STALE'
const SUBSCRIPTION_CHANGE_IN_PROGRESS_SERVER_CODE =
  'SUBSCRIPTION_CHANGE_IN_PROGRESS'
const CANCEL_REFUSAL_SERVER_CODES = [
  'NOT_CANCELABLE',
  'PAYMENT_IN_FLIGHT',
] as const

export type SubscribeInput = z.infer<typeof zSubscribeRequest>

export type TerminalBillingOperation = Exclude<
  BillingOperationState,
  PendingBillingOperation
>

export type SubscriptionCommandCode =
  | 'INVALID_REQUEST'
  | 'CONFLICTING_PAYMENT_METHOD'
  | 'REACTIVATION_CONFIRMATION_REQUIRED'
  | 'NO_ACTIVE_SUBSCRIPTION'
  | 'MISSING_PAYMENT_METHOD_URL'
  | 'QUOTE_STALE'

export type SubscriptionCommandFailure =
  | BillingFailure
  | { readonly status: 'error'; readonly code: SubscriptionCommandCode }

type SubscribeIssuedStatus = z.infer<typeof zSubscribeResponse>['status']

export interface SubscriptionCommandOutcome {
  readonly phase: TerminalBillingOperation['phase']
  readonly operation?: TerminalBillingOperation
  readonly issuedStatus?: SubscribeIssuedStatus
}

export type SubscriptionCommandResult =
  | { readonly status: 'ok'; readonly value: SubscriptionCommandOutcome }
  | SubscriptionCommandFailure

export type CancelRefusalCode = (typeof CANCEL_REFUSAL_SERVER_CODES)[number]

export type CancelOperationResult =
  | { readonly status: 'canceled' | 'cancel_requested' }
  | { readonly status: 'not_canceled'; readonly code: CancelRefusalCode }
  | BillingFailure

export type PaymentPortalResult =
  | { readonly status: 'ok'; readonly value: { readonly url: string } }
  | BillingFailure

const PlanInfoSchema = zPreviewPlanInfo.extend({
  credits_cents: wireCents,
  price_cents: wireCents,
  list_price_cents: wireCents.optional(),
  monthly_list_price_cents: wireCents.optional(),
  monthly_price_cents: wireCents.optional(),
  seat_summary: zPreviewPlanInfo.shape.seat_summary.extend({
    total_cost_cents: wireCents,
    total_credits_cents: wireCents,
  }),
})

const PreviewSchema = zPreviewSubscribeResponse.extend({
  tax_cents: wireCents.nonnegative().optional(),
  amount_due_cents: wireCents.optional(),
  cost_next_period_cents: wireCents,
  cost_today_cents: wireCents,
  credits_next_period_cents: wireCents,
  credits_today_cents: wireCents,
  credits_today: wireCents.nonnegative().optional(),
  credits_next_period: wireCents.nonnegative().optional(),
  renewal_amount_cents: wireCents.optional(),
  subtotal_cents: wireCents.optional(),
  balance_applied_cents: wireCents.optional(),
  proration_remaining_cents: wireCents.optional(),
  proration_unused_cents: wireCents.optional(),
  current_plan: PlanInfoSchema.optional(),
  new_plan: PlanInfoSchema,
  discounts: z.array(SubscriptionDiscountSchema).optional(),
})

export type SubscriptionPreview = z.infer<typeof PreviewSchema>

export interface PreviewSubscribeInput {
  readonly planSlug: string
  readonly promotionCode?: string
  readonly teamCreditStopId?: string
  readonly checkoutAttemptId?: string
  readonly billingAddress?: z.infer<
    typeof zPreviewSubscribeRequest
  >['billing_address']
}

export interface PreviewSubscribeOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export type PreviewSubscribeResult =
  | { readonly status: 'ok'; readonly value: SubscriptionPreview }
  | SubscriptionCommandFailure

export interface BillingCommandsOptions {
  readonly transport: BillingTransport
  readonly lifecycle: BillingOperationLifecycle
  readonly statusReader: BillingStatusReader
  readonly capabilities: CapabilitiesReader
  readonly credits: CreditsReader
  readonly idempotencyKey?: () => string
}

export interface BillingCommands {
  subscribe: (input: SubscribeInput) => Promise<SubscriptionCommandResult>
  previewSubscribe: (
    input: PreviewSubscribeInput,
    options?: PreviewSubscribeOptions,
  ) => Promise<PreviewSubscribeResult>
  resubscribe: () => Promise<SubscriptionCommandResult>
  cancelSubscription: () => Promise<SubscriptionCommandResult>
  cancelOperation: (
    operationId: string,
    signal?: AbortSignal,
  ) => Promise<CancelOperationResult>
  openPaymentPortal: (input: {
    readonly returnUrl?: string
  }) => Promise<PaymentPortalResult>
}

interface IssuedOutcome {
  readonly status: 'ok'
  readonly value: IssuedBillingOperation
  readonly issuedStatus?: SubscribeIssuedStatus
}

type IssueOutcome =
  | IssuedOutcome
  | { readonly status: 'already_held' }
  | SubscriptionCommandFailure

const ALREADY_HELD: SubscriptionCommandResult = {
  status: 'ok',
  value: { phase: 'succeeded' },
}

function coded(code: SubscriptionCommandCode): SubscriptionCommandFailure {
  return { status: 'error', code }
}

function refusedWith(failure: BillingFailure, serverCode: string): boolean {
  return (
    matchesServerCode(failure, serverCode) &&
    failure.httpStatus !== undefined &&
    failure.httpStatus >= 400 &&
    failure.httpStatus < 500
  )
}

function refusedWhilePending(failure: BillingFailure): BillingFailure {
  return refusedWith(failure, SUBSCRIPTION_CHANGE_IN_PROGRESS_SERVER_CODE)
    ? { ...failure, code: 'OPERATION_ALREADY_PENDING' }
    : failure
}

function mapServerCode(
  failure: BillingFailure,
  alreadyHeldCode: string,
): IssueOutcome {
  if (refusedWith(failure, alreadyHeldCode)) {
    return { status: 'already_held' }
  }
  return matchesServerCode(failure, NO_ACTIVE_SUBSCRIPTION_SERVER_CODE)
    ? coded('NO_ACTIVE_SUBSCRIPTION')
    : refusedWhilePending(failure)
}

function dropEmpty(value: string | undefined): string | undefined {
  return value === '' ? undefined : value
}

function previewRequestBody(input: PreviewSubscribeInput): unknown {
  const {
    planSlug,
    promotionCode,
    teamCreditStopId,
    checkoutAttemptId,
    billingAddress,
  } = input
  return {
    plan_slug: planSlug,
    ...(promotionCode === undefined ? {} : { promotion_code: promotionCode }),
    ...(billingAddress === undefined
      ? {}
      : { billing_address: billingAddress }),
    ...(teamCreditStopId === undefined
      ? {}
      : { team_credit_stop_id: teamCreditStopId }),
    ...(checkoutAttemptId === undefined
      ? {}
      : { checkout_attempt_id: checkoutAttemptId }),
  }
}

export function createBillingCommands(
  options: BillingCommandsOptions,
): BillingCommands {
  const {
    transport,
    lifecycle,
    statusReader,
    capabilities,
    credits,
    idempotencyKey = () => crypto.randomUUID(),
  } = options

  async function refreshAfterSuccess(): Promise<void> {
    capabilities.invalidate()
    await Promise.all([credits.read(), statusReader.read()])
  }

  function post<T>(
    route: string,
    body: unknown,
    parse: (body: unknown) => ParsedBillingBody<T>,
    key?: string,
    signal?: AbortSignal,
  ) {
    return readValidatedBillingResponse(
      transport,
      {
        method: 'POST',
        route,
        body,
        ...(key === undefined ? {} : { idempotencyKey: key }),
        ...(signal === undefined ? {} : { signal }),
      },
      parse,
    )
  }

  async function settle(
    kind: BillingOperationKind,
    issue: () => Promise<IssueOutcome>,
  ): Promise<SubscriptionCommandResult> {
    const verdict: { value?: Exclude<IssueOutcome, { status: 'ok' }> } = {}
    const issued: { value?: IssuedOutcome } = {}
    const began = await lifecycle.begin(kind, async () => {
      const outcome = await issue()
      if (outcome.status === 'ok') {
        issued.value = outcome
        return outcome
      }
      verdict.value = outcome
      return { status: 'error', code: 'REQUEST_FAILED' }
    })
    if (verdict.value !== undefined) {
      if (verdict.value.status !== 'already_held') return verdict.value
      await refreshAfterSuccess()
      return ALREADY_HELD
    }
    if (began.status === 'error') return began

    const settled = lifecycle.settled(began.value.id)
    const operation = settled === undefined ? began.value : await settled
    if (operation.phase === 'pending') {
      return { status: 'error', code: 'SUPERSEDED' }
    }
    if (operation.phase === 'succeeded') await refreshAfterSuccess()
    const issuedStatus = issued.value?.issuedStatus
    return {
      status: 'ok',
      value: {
        phase: operation.phase,
        operation,
        ...(issuedStatus === undefined ? {} : { issuedStatus }),
      },
    }
  }

  async function issueSubscribe(input: SubscribeInput): Promise<IssueOutcome> {
    const key = idempotencyKey()
    const response = await post(
      SUBSCRIBE_ROUTE,
      { ...input, idempotency_key: key },
      (body) => zSubscribeResponse.safeParse(body),
      key,
    )
    if (response.status === 'error') {
      if (
        matchesServerCode(
          response,
          REACTIVATION_CONFIRMATION_REQUIRED_SERVER_CODE,
        )
      ) {
        return coded('REACTIVATION_CONFIRMATION_REQUIRED')
      }
      return refusedWith(response, SUBSCRIPTION_QUOTE_STALE_SERVER_CODE)
        ? coded('QUOTE_STALE')
        : refusedWhilePending(response)
    }
    const { billing_op_id, status, payment_method_url } = response.value.data
    if (status !== 'needs_payment_method') {
      return {
        status: 'ok',
        value: { operationId: billing_op_id },
        issuedStatus: status,
      }
    }
    if (payment_method_url === undefined) {
      return coded('MISSING_PAYMENT_METHOD_URL')
    }
    return {
      status: 'ok',
      value: { operationId: billing_op_id, actionUrl: payment_method_url },
      issuedStatus: status,
    }
  }

  async function issueResubscribe(): Promise<IssueOutcome> {
    const key = idempotencyKey()
    const response = await post(
      RESUBSCRIBE_ROUTE,
      { idempotency_key: key },
      (body) => zResubscribeResponse.safeParse(body),
      key,
    )
    if (response.status === 'error') {
      return mapServerCode(response, NOT_SCHEDULED_FOR_CANCELLATION_SERVER_CODE)
    }
    return {
      status: 'ok',
      value: { operationId: response.value.data.billing_op_id },
    }
  }

  async function issueCancel(): Promise<IssueOutcome> {
    const key = idempotencyKey()
    const response = await post(
      CANCEL_SUBSCRIPTION_ROUTE,
      { idempotency_key: key },
      (body) => zCancelSubscriptionResponse2.safeParse(body),
      key,
    )
    if (response.status === 'error') {
      return mapServerCode(response, ALREADY_CANCELED_SERVER_CODE)
    }
    return {
      status: 'ok',
      value: { operationId: response.value.data.billing_op_id },
    }
  }

  const resubscribe = () => settle('subscription', issueResubscribe)

  async function subscribe(
    input: SubscribeInput,
  ): Promise<SubscriptionCommandResult> {
    const confirmationToken = dropEmpty(input.confirmation_token)
    const savedPaymentMethodId = dropEmpty(input.saved_payment_method_id)
    if (confirmationToken !== undefined && savedPaymentMethodId !== undefined) {
      return coded('CONFLICTING_PAYMENT_METHOD')
    }
    const request: SubscribeInput = {
      ...input,
      confirmation_token: confirmationToken,
      saved_payment_method_id: savedPaymentMethodId,
    }
    if (!zSubscribeRequest.safeParse(request).success) {
      return coded('INVALID_REQUEST')
    }

    return settle('subscription', () => issueSubscribe(request))
  }

  async function previewSubscribe(
    input: PreviewSubscribeInput,
    options: PreviewSubscribeOptions = {},
  ): Promise<PreviewSubscribeResult> {
    const body = previewRequestBody(input)
    if (!zPreviewSubscribeRequest.safeParse(body).success) {
      return coded('INVALID_REQUEST')
    }
    const response = await readValidatedBillingResponse(
      transport,
      {
        method: 'POST',
        route: PREVIEW_SUBSCRIBE_ROUTE,
        body,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.timeoutMs === undefined
          ? {}
          : { timeoutMs: options.timeoutMs }),
      },
      (raw) => PreviewSchema.safeParse(raw),
    )
    return response.status === 'error'
      ? response
      : { status: 'ok', value: response.value.data }
  }

  async function openPaymentPortal(input: {
    readonly returnUrl?: string
  }): Promise<PaymentPortalResult> {
    const response = await post(
      PAYMENT_PORTAL_ROUTE,
      input.returnUrl === undefined ? {} : { return_url: input.returnUrl },
      (body) => zPaymentPortalResponse.safeParse(body),
    )
    if (response.status === 'error') return response
    const url = validateActionUrl(response.value.data.url)
    if (url === undefined) {
      return {
        status: 'error',
        code: 'MALFORMED_RESPONSE',
        httpStatus: response.value.httpStatus,
      }
    }
    return { status: 'ok', value: { url } }
  }

  async function cancelOperation(
    operationId: string,
    signal?: AbortSignal,
  ): Promise<CancelOperationResult> {
    const response = await post(
      cancelOperationRoute(operationId),
      undefined,
      (body) => zCancelBillingOpResponse.safeParse(body),
      undefined,
      signal,
    )
    if (response.status === 'error') {
      const refusal = CANCEL_REFUSAL_SERVER_CODES.find((code) =>
        refusedWith(response, code),
      )
      if (refusal === undefined) return response
      lifecycle.wake()
      return { status: 'not_canceled', code: refusal }
    }
    lifecycle.wake()
    return { status: response.value.data.status }
  }

  return {
    subscribe,
    previewSubscribe,
    resubscribe,
    cancelSubscription: () => settle('cancel', issueCancel),
    cancelOperation,
    openPaymentPortal,
  }
}
