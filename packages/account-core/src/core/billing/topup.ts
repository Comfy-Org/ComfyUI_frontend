/**
 * The top-up command: one credit purchase mapped onto the shared billing
 * lifecycle. This module owns the request and response shapes and nothing
 * else — the status-read gate, single-flight, polling, routing, the pointer,
 * failure meaning, and telemetry all come from the lifecycle it runs on.
 *
 * The result is a command-level union rather than an extension of
 * `BillingErrorCode`: what a top-up can conclude (refused by capability,
 * declined by the provider, not available on this backend) is the command's
 * own vocabulary, and the terminal operation is embedded whenever one was
 * observed so a host reads the coded decline and recovery action from it.
 */
import type {
  CreateTopupCheckoutRequest,
  ErrorResponse,
  InteractiveTopupRequest,
  PurchaseTopupCheckoutData,
  RecoverTopupCheckoutData,
  TopupAutoTopUpSettings,
  TopupPurchase,
} from '@comfyorg/ingest-types'
import {
  zCreateTopupCheckoutRequest,
  zCreateTopupCheckoutResponse,
  zCreateTopupPurchaseRequest,
  zCreateTopupRequest,
  zCreateTopupResponse,
  zInteractiveTopupRequest,
  zPurchaseTopupCheckoutBody,
  zRecoverTopupCheckoutBody,
  zTopupAutoTopUpSettings,
  zTopupPurchase,
  zTopupQuoteResponse,
} from '@comfyorg/ingest-types/zod'

import type {
  BillingFailure,
  BillingRequest,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import { matchesServerCode } from './billingContracts'
import type { CapabilitiesReader } from './capabilities'
import type { CapabilityDenialReason } from './capabilityDenials'
import type { CreditsReader } from './credits'
import type {
  BillingOperationLifecycle,
  IssuedBillingOperation,
} from './operationLifecycle'
import type {
  BillingOperationState,
  FailedBillingOperation,
} from './operationState'
import { isTerminal, validateActionUrl } from './operationState'
import { readValidatedBillingResponse } from './sharedRead'
import { wireCents } from './wireCents'

export const TOPUP_ROUTE = '/billing/topup'
/**
 * The hosted variant: a provider-hosted Checkout session with no operation to
 * observe. The purchase happens on the returned page and the credits land
 * through a webhook, so completion is the host's return plus a balance watch.
 */
export const TOPUP_CHECKOUT_ROUTE = '/billing/topup/checkout'
const PURCHASE_CHECKOUT_ROUTE = `${TOPUP_CHECKOUT_ROUTE}/purchase`
/** A read the backend shapes as a POST: nothing is charged or reserved. */
export const TOPUP_QUOTE_ROUTE = '/billing/topup/quote'
/** Pay once with a new card or an explicitly chosen saved card; an older backend answers 404. */
export const INTERACTIVE_TOPUP_ROUTE = '/billing/topup/interactive'

/** The server-owned purchase a Cloud Continue opens and every in-page Pay goes through. */
export const TOPUP_PURCHASES_ROUTE = '/billing/topup/purchases'

/** The server's own server code for an amount it will not sell. */
const INVALID_AMOUNT_SERVER_CODE = 'INVALID_AMOUNT'

const TopupQuoteSchema = zTopupQuoteResponse.extend({
  amount_cents: wireCents,
  credits: wireCents,
  balance_after_credits: wireCents.optional(),
})

/** The server's balance once this top-up lands, and whether runs stay paused at it. */
export interface TopupBalanceAfter {
  readonly credits: number
  readonly runsPaused: boolean
}

/**
 * What the server says an amount buys. `credits` is the server's display
 * count; `expiresAt` is when the grant would lapse, which the server may
 * move, so a host never states the expiry policy itself.
 */
export interface TopupQuote {
  readonly hostedCheckoutRequired?: boolean
  readonly amountCents: number
  readonly credits: number
  readonly expiresAt: string
  /** The provider configuration a pay-once card form mounts with; absent when the server configured none. */
  readonly paymentMethodConfigurationId?: string
  /** Absent when the server could not read the balance. */
  readonly balanceAfter?: TopupBalanceAfter
}

function toTopupQuote(
  quote: ReturnType<typeof TopupQuoteSchema.parse>,
): TopupQuote {
  return {
    amountCents: quote.amount_cents,
    credits: quote.credits,
    expiresAt: quote.expires_at,
    ...(quote.hosted_checkout_required === undefined
      ? {}
      : { hostedCheckoutRequired: quote.hosted_checkout_required }),
    ...(quote.payment_method_configuration_id === undefined
      ? {}
      : {
          paymentMethodConfigurationId: quote.payment_method_configuration_id,
        }),
    ...(quote.balance_after_credits === undefined ||
    quote.runs_paused_after === undefined
      ? {}
      : {
          balanceAfter: {
            credits: quote.balance_after_credits,
            runsPaused: quote.runs_paused_after,
          },
        }),
  }
}

export type TopupQuoteResult =
  | { readonly status: 'ok'; readonly value: TopupQuote }
  | BillingFailure
  | TopupNotAvailable
  | TopupInvalidAmount

export interface QuoteTopupInput {
  readonly amountCents: number
  readonly signal?: AbortSignal
}

/** The one coded error body this command acts on; every other code stays a `BillingFailure`. */
const NO_PAYMENT_METHOD_SERVER_CODE = 'NO_PAYMENT_METHOD'

type OperationIn<P extends BillingOperationState['phase']> = Extract<
  BillingOperationState,
  { readonly phase: P }
>

export interface TopupSucceeded {
  readonly status: 'ok'
  readonly operation: OperationIn<'succeeded'>
  /**
   * True once the balance read after settlement exceeds the one read before
   * the command. False is "payment received, credits pending": the purchase
   * settled and the balance has not caught up, or no baseline was readable.
   */
  readonly creditsReconciled: boolean
}

export interface TopupDeclined {
  readonly status: 'declined'
  readonly operation: FailedBillingOperation
}

/** The lifecycle stopped observing without a verdict; the id is the host's handle to support. */
export interface TopupUnsettled {
  readonly status: 'unsettled'
  readonly operation: OperationIn<'timed_out' | 'reconciliation_needed'>
}

/** The server resolved `can_top_up` false for this scope; nothing was sent. */
export interface TopupDenied {
  readonly status: 'error'
  readonly code: 'ACCESS_DENIED'
  readonly denial?: CapabilityDenialReason
}

/** The top-up route is not deployed on this backend. */
export interface TopupNotAvailable {
  readonly status: 'error'
  readonly code: 'NOT_AVAILABLE'
}

export interface TopupNoPaymentMethod {
  readonly status: 'error'
  readonly code: 'NO_PAYMENT_METHOD'
  readonly recoveryAction: 'replace_payment_method'
}

export interface TopupInvalidAmount {
  readonly status: 'error'
  readonly code: 'INVALID_AMOUNT'
  readonly details?: ErrorResponse['details']
}

export type TopupFailure =
  | BillingFailure
  | TopupDenied
  | TopupNotAvailable
  | TopupNoPaymentMethod
  | TopupInvalidAmount

export type TopupResult =
  | TopupSucceeded
  | TopupDeclined
  | TopupUnsettled
  | TopupFailure

/** The return URL fails the generated request contract; nothing was sent. */
export interface TopupInvalidReturnUrl {
  readonly status: 'error'
  readonly code: 'INVALID_RETURN_URL'
}

/**
 * A hosted Checkout session the host now sends the customer to. There is no
 * operation and none is invented: the host executes its `OpenUrlMode` on
 * `url`, and on return arms `createBalanceWatch` with `baselineMicros` to
 * learn that the credits landed.
 */
export interface HostedTopupCheckout {
  readonly status: 'ok'
  /** The provider-hosted Checkout page; https only. */
  readonly url: string
  /** The provider's session id, for support and log correlation. */
  readonly sessionId?: string
  /** The balance read before the session was created; absent when that read failed. */
  readonly baselineMicros?: number
}

export type HostedTopupCheckoutFailure =
  | BillingFailure
  | TopupDenied
  | TopupNotAvailable
  | TopupInvalidAmount
  | TopupInvalidReturnUrl

export type HostedTopupCheckoutResult =
  | HostedTopupCheckout
  | HostedTopupCheckoutFailure

export interface CarriedBalanceCheckoutBinding {
  readonly purchaseId: string
  readonly expectedBillingOpId: string
}

export interface CreateHostedTopupCheckoutInput {
  readonly purchaseId?: string
  readonly autoTopUpConsentToken?: string
  readonly carriedBalance?: CarriedBalanceCheckoutBinding
  readonly amountCents: number
  /** Where the provider returns the customer; the backend allowlists its origin. */
  readonly returnUrl: string
  /** Turns auto top-up on once this purchase is paid; the checkout read reports the outcome. */
  readonly autoTopUp?: TopupAutoTopUpSettings
  readonly signal?: AbortSignal
}

export interface CreateTopupCheckoutInput {
  readonly amountCents: number
  /**
   * Releases the capability read and the POST. Once the operation is adopted
   * the lifecycle owns it, and the wait follows it to a terminal state.
   */
  readonly signal?: AbortSignal
  readonly dispatchSignal?: AbortSignal
}

/** Exactly one payment authority: a new card's confirmation token, or a saved card the customer chose. */
export type InteractiveTopupPayment =
  | { readonly confirmationToken: string; readonly returnUrl: string }
  | { readonly savedPaymentMethodId: string }

export interface CreateInteractiveTopupInput {
  readonly amountCents: number
  readonly payment: InteractiveTopupPayment
  /** Turns auto top-up on with this purchase when present. */
  readonly autoTopUp?: TopupAutoTopUpSettings
  /** The caller's key for this purchase, resent unchanged while its outcome is unresolved. */
  readonly idempotencyKey: string
  /** The server-owned purchase this Pay attempts; the server admits one successful charge per purchase. */
  readonly purchaseId?: string
  /** Cancels preflight and unsent retries without interrupting an in-flight payment. */
  readonly signal?: AbortSignal
}

export interface CreateTopupPurchaseInput {
  readonly amountCents: number
  readonly autoTopUp?: TopupAutoTopUpSettings
  readonly signal?: AbortSignal
}

/** A server-owned purchase as Cloud reports it; `billingOpId` is its latest payment attempt. */
export interface TopupPurchaseState {
  readonly purchaseId: string
  readonly status: TopupPurchase['status']
  readonly billingOpId?: string
  readonly amountCents: number
  readonly autoTopUp?: TopupAutoTopUpSettings
  readonly effectiveMonthlyBudgetCents?: number
  readonly autoTopUpConsentToken?: string
  readonly autoTopUpSaveCard?: boolean
  readonly autoTopUpActivation?: TopupPurchase['auto_top_up_activation']
  readonly autoTopUpActivationReason?: TopupPurchase['auto_top_up_activation_reason']
}

export type TopupPurchaseResult =
  | BillingResult<TopupPurchaseState>
  | TopupInvalidAmount

export interface TopupCommandOptions {
  readonly transport: BillingTransport
  readonly lifecycle: Pick<BillingOperationLifecycle, 'begin' | 'settled'>
  readonly capabilities: Pick<CapabilitiesReader, 'read' | 'invalidate'>
  readonly credits: Pick<CreditsReader, 'read'>
  /** One key per POST attempt: the backend dedupes on it and the transport replays a 401 under it. */
  readonly idempotencyKey?: () => string
}

export interface TopupCommand {
  /**
   * Quotes an amount without starting anything. It does not check the plan
   * tier or the payment method, so a quote does not promise the top-up will
   * go through.
   */
  quoteTopup: (input: QuoteTopupInput) => Promise<TopupQuoteResult>
  createTopupCheckout: (input: CreateTopupCheckoutInput) => Promise<TopupResult>
  /** Pays once with the given authority; never saves the card or changes the default. */
  createInteractiveTopup: (
    input: CreateInteractiveTopupInput,
  ) => Promise<TopupResult>
  /**
   * The route Workshop and Platform ship on today. Unlike
   * `createTopupCheckout` it resolves as soon as the session exists, because
   * nothing about the purchase can be observed until the customer returns.
   */
  createHostedTopupCheckout: (
    input: CreateHostedTopupCheckoutInput,
  ) => Promise<HostedTopupCheckoutResult>
  /** Opens a purchase that supersedes the caller's earlier unpaid ones in this workspace. */
  createTopupPurchase: (
    input: CreateTopupPurchaseInput,
  ) => Promise<TopupPurchaseResult>
  readTopupPurchase: (
    purchaseId: string,
    signal?: AbortSignal,
  ) => Promise<TopupPurchaseResult>
}

const INVALID_AMOUNT = {
  status: 'error',
  code: 'INVALID_AMOUNT',
} as const satisfies TopupInvalidAmount

const ABOVE_MAX = {
  ...INVALID_AMOUNT,
  details: { reason: 'above_max' },
} as const satisfies TopupInvalidAmount

const INVALID_RETURN_URL = {
  status: 'error',
  code: 'INVALID_RETURN_URL',
} as const satisfies TopupInvalidReturnUrl

const NOT_AVAILABLE = {
  status: 'error',
  code: 'NOT_AVAILABLE',
} as const satisfies TopupNotAvailable

function hostedCheckoutBody(input: CreateHostedTopupCheckoutInput) {
  return {
    amount_cents: input.amountCents,
    return_url: input.returnUrl,
    ...(input.autoTopUp === undefined ? {} : { auto_top_up: input.autoTopUp }),
  }
}

type HostedCheckoutRequest = BillingRequest & {
  method: 'POST'
  body: CreateTopupCheckoutRequest
}

function hasConflictingPurchaseBinding(input: CreateHostedTopupCheckoutInput) {
  const { purchaseId, carriedBalance, autoTopUp, autoTopUpConsentToken } = input
  if (purchaseId === undefined) return autoTopUpConsentToken !== undefined
  if (carriedBalance !== undefined) return true
  if (autoTopUp === undefined) return autoTopUpConsentToken !== undefined
  return (
    !autoTopUpConsentToken?.trim() ||
    !EnrollmentSettings.safeParse(autoTopUp).success
  )
}

function hostedCheckoutRequest(
  input: CreateHostedTopupCheckoutInput,
): HostedCheckoutRequest {
  const base = {
    method: 'POST' as const,
    route: TOPUP_CHECKOUT_ROUTE,
    body: hostedCheckoutBody(input),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  }
  if (input.purchaseId !== undefined) {
    const body: PurchaseTopupCheckoutData['body'] = {
      ...base.body,
      purchase_id: input.purchaseId,
      ...(input.autoTopUpConsentToken === undefined
        ? {}
        : { auto_top_up_consent_token: input.autoTopUpConsentToken }),
    }
    return { ...base, route: PURCHASE_CHECKOUT_ROUTE, body }
  }
  const binding = input.carriedBalance
  if (binding !== undefined) {
    const body: RecoverTopupCheckoutData['body'] = {
      ...base.body,
      purchase_id: binding.purchaseId,
      expected_billing_op_id: binding.expectedBillingOpId,
    }
    return {
      ...base,
      route: `${TOPUP_CHECKOUT_ROUTE}/recover`,
      body,
    }
  }
  return base
}

function validateHostedCheckoutRequest(
  request: HostedCheckoutRequest,
  input: CreateHostedTopupCheckoutInput,
): TopupInvalidAmount | TopupInvalidReturnUrl | BillingFailure | undefined {
  if (hasConflictingPurchaseBinding(input))
    return { status: 'error', code: 'REQUEST_FAILED' }
  const schema =
    request.route === TOPUP_CHECKOUT_ROUTE
      ? zCreateTopupCheckoutRequest
      : request.route === PURCHASE_CHECKOUT_ROUTE
        ? zPurchaseTopupCheckoutBody
        : zRecoverTopupCheckoutBody
  const parsed = schema.safeParse(request.body)
  if (parsed.success) return undefined
  const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]))
  if (fields.has('amount_cents')) return INVALID_AMOUNT
  if (fields.has('purchase_id') || fields.has('expected_billing_op_id')) {
    return { status: 'error', code: 'REQUEST_FAILED' }
  }
  return INVALID_RETURN_URL
}

type PurchaseBody = Pick<
  InteractiveTopupRequest,
  'amount_cents' | 'idempotency_key'
>

const SUPERSEDED = {
  status: 'error',
  code: 'SUPERSEDED',
} as const satisfies BillingFailure

const PURCHASE_NOT_FOUND_SERVER_CODE = 'PURCHASE_NOT_FOUND'

function mapTopupAmountFailure(
  failure: BillingFailure,
): BillingFailure | TopupInvalidAmount {
  return matchesServerCode(failure, INVALID_AMOUNT_SERVER_CODE) &&
    failure.details?.reason === 'above_max'
    ? { ...failure, code: 'INVALID_AMOUNT' }
    : failure
}

function commandFailure(failure: BillingFailure): TopupFailure {
  if (matchesServerCode(failure, NO_PAYMENT_METHOD_SERVER_CODE)) {
    return {
      status: 'error',
      code: 'NO_PAYMENT_METHOD',
      recoveryAction: 'replace_payment_method',
    }
  }
  if (
    failure.httpStatus === 404 &&
    !matchesServerCode(failure, PURCHASE_NOT_FOUND_SERVER_CODE)
  )
    return NOT_AVAILABLE
  return mapTopupAmountFailure(failure)
}

const PurchaseSettings = zTopupAutoTopUpSettings.extend({
  threshold_credits: wireCents,
  target_credits: wireCents,
  monthly_budget_cents: wireCents.nullish(),
})

const EnrollmentSettings = PurchaseSettings.extend({
  threshold_credits: wireCents.positive(),
  monthly_budget_cents: wireCents.positive().nullish(),
}).refine((settings) => settings.target_credits > settings.threshold_credits)

const TopupPurchaseSchema = zTopupPurchase.extend({
  amount_cents: wireCents,
  auto_top_up: PurchaseSettings.optional(),
  auto_top_up_activation_reason:
    zTopupPurchase.shape.auto_top_up_activation_reason.catch(undefined),
  effective_monthly_budget_cents: wireCents.optional(),
})

function purchaseStateOf(purchase: TopupPurchase): TopupPurchaseState {
  return {
    purchaseId: purchase.purchase_id,
    status: purchase.status,
    amountCents: purchase.amount_cents,
    billingOpId: purchase.billing_op_id,
    autoTopUp: purchase.auto_top_up,
    effectiveMonthlyBudgetCents: purchase.effective_monthly_budget_cents,
    autoTopUpConsentToken: purchase.auto_top_up_consent_token,
    autoTopUpSaveCard: purchase.auto_top_up_save_card,
    autoTopUpActivation: purchase.auto_top_up_activation,
    autoTopUpActivationReason: purchase.auto_top_up_activation_reason,
  }
}

type PaymentCancellation = Pick<BillingRequest, 'signal' | 'dispatchSignal'>

export function createTopupCommand(options: TopupCommandOptions): TopupCommand {
  const {
    transport,
    lifecycle,
    capabilities,
    credits,
    idempotencyKey = () => crypto.randomUUID(),
  } = options

  async function issue(
    route: string,
    body: PurchaseBody,
    cancellation: PaymentCancellation,
  ): Promise<BillingResult<IssuedBillingOperation>> {
    const response = await readValidatedBillingResponse(
      transport,
      {
        method: 'POST',
        route,
        body,
        idempotencyKey: body.idempotency_key,
        ...cancellation,
      },
      (raw) => zCreateTopupResponse.safeParse(raw),
    )
    if (response.status === 'error') return response
    return {
      status: 'ok',
      value: { operationId: response.value.data.billing_op_id },
    }
  }

  async function conclude(
    operation: BillingOperationState,
    baselineMicros: number | undefined,
  ): Promise<TopupResult> {
    if (!isTerminal(operation)) return SUPERSEDED
    switch (operation.phase) {
      case 'succeeded': {
        capabilities.invalidate()
        const after = await credits.read()
        return {
          status: 'ok',
          operation,
          creditsReconciled:
            baselineMicros !== undefined &&
            after.status === 'ok' &&
            after.value.balance.amount_micros > baselineMicros,
        }
      }
      case 'failed':
        return { status: 'declined', operation }
      case 'timed_out':
      case 'reconciliation_needed':
        return { status: 'unsettled', operation }
      case 'superseded':
        return SUPERSEDED
    }
  }

  async function readTopupEligibility(
    signal: AbortSignal | undefined,
  ): Promise<BillingFailure | TopupDenied | undefined> {
    const allowed = await capabilities.read(
      signal === undefined ? {} : { signal },
    )
    if (allowed.status === 'error') return allowed
    if (allowed.value.capabilities.can_top_up) return undefined
    const denial = allowed.value.denials.can_top_up
    return {
      status: 'error',
      code: 'ACCESS_DENIED',
      ...(denial === undefined ? {} : { denial }),
    }
  }

  async function purchase(
    route: string,
    body: PurchaseBody,
    cancellation: PaymentCancellation,
  ): Promise<TopupResult> {
    const preflight = cancellation.dispatchSignal
    const refused = await readTopupEligibility(preflight ?? cancellation.signal)
    if (preflight?.aborted) return SUPERSEDED
    if (refused) return refused

    const baseline = await credits.read(preflight && { signal: preflight })
    if (preflight?.aborted) return SUPERSEDED
    const baselineMicros =
      baseline.status === 'ok'
        ? baseline.value.balance.amount_micros
        : undefined

    let issueFailure: TopupFailure | undefined
    const began = await lifecycle.begin('topup', async () => {
      if (preflight?.aborted) return SUPERSEDED
      const issued = await issue(route, body, cancellation)
      if (issued.status === 'error') issueFailure = commandFailure(issued)
      return issued
    })
    if (began.status === 'error') return issueFailure ?? began

    const settled = lifecycle.settled(began.value.id)
    if (settled === undefined) return SUPERSEDED
    return conclude(await settled, baselineMicros)
  }

  async function createTopupCheckout(
    input: CreateTopupCheckoutInput,
  ): Promise<TopupResult> {
    const { amountCents, signal, dispatchSignal } = input
    if (!zCreateTopupRequest.safeParse({ amount_cents: amountCents }).success) {
      return INVALID_AMOUNT
    }
    return purchase(
      TOPUP_ROUTE,
      { amount_cents: amountCents, idempotency_key: idempotencyKey() },
      { signal, dispatchSignal },
    )
  }

  async function createInteractiveTopup(
    input: CreateInteractiveTopupInput,
  ): Promise<TopupResult> {
    const { amountCents, payment, signal } = input
    const body = {
      amount_cents: amountCents,
      idempotency_key: input.idempotencyKey,
      ...('confirmationToken' in payment
        ? {
            confirmation_token: payment.confirmationToken,
            return_url: payment.returnUrl,
          }
        : { saved_payment_method_id: payment.savedPaymentMethodId }),
      ...(input.autoTopUp === undefined
        ? {}
        : { auto_top_up: input.autoTopUp }),
      ...(input.purchaseId === undefined
        ? {}
        : { purchase_id: input.purchaseId }),
    }
    if (!zInteractiveTopupRequest.safeParse(body).success) return INVALID_AMOUNT
    return purchase(INTERACTIVE_TOPUP_ROUTE, body, { dispatchSignal: signal })
  }

  async function readPurchase(
    request: BillingRequest,
  ): Promise<TopupPurchaseResult> {
    const response = await readValidatedBillingResponse(
      transport,
      request,
      (raw) => TopupPurchaseSchema.safeParse(raw),
    )
    if (response.status === 'error') return mapTopupAmountFailure(response)
    return { status: 'ok', value: purchaseStateOf(response.value.data) }
  }

  async function createTopupPurchase(
    input: CreateTopupPurchaseInput,
  ): Promise<TopupPurchaseResult> {
    const body = {
      amount_cents: input.amountCents,
      ...(input.autoTopUp === undefined
        ? {}
        : { auto_top_up: input.autoTopUp }),
    }
    if (!zCreateTopupPurchaseRequest.safeParse(body).success)
      return INVALID_AMOUNT
    return readPurchase({
      method: 'POST',
      route: TOPUP_PURCHASES_ROUTE,
      body,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    })
  }

  function readTopupPurchase(
    purchaseId: string,
    signal?: AbortSignal,
  ): Promise<TopupPurchaseResult> {
    return readPurchase({
      method: 'GET',
      route: `${TOPUP_PURCHASES_ROUTE}/${encodeURIComponent(purchaseId)}`,
      ...(signal === undefined ? {} : { signal }),
    })
  }

  async function issueHostedCheckout(
    request: HostedCheckoutRequest,
  ): Promise<BillingResult<Pick<HostedTopupCheckout, 'url' | 'sessionId'>>> {
    const key =
      request.route === TOPUP_CHECKOUT_ROUTE ? idempotencyKey() : undefined
    const write =
      key === undefined
        ? request
        : {
            ...request,
            body: { ...request.body, idempotency_key: key },
            idempotencyKey: key,
          }
    const response = await readValidatedBillingResponse(
      transport,
      write,
      (raw) => zCreateTopupCheckoutResponse.safeParse(raw),
    )
    if (response.status === 'error') return response

    const { data, httpStatus } = response.value
    const url = validateActionUrl(data.checkout_url)
    if (url === undefined) {
      return { status: 'error', code: 'MALFORMED_RESPONSE', httpStatus }
    }
    return {
      status: 'ok',
      value: {
        url,
        ...(data.session_id === undefined
          ? {}
          : { sessionId: data.session_id }),
      },
    }
  }

  async function createHostedTopupCheckout(
    input: CreateHostedTopupCheckoutInput,
  ): Promise<HostedTopupCheckoutResult> {
    const request = hostedCheckoutRequest(input)
    const invalid = validateHostedCheckoutRequest(request, input)
    if (invalid) return invalid

    const refused = await readTopupEligibility(input.signal)
    if (refused) return refused

    const baseline = await credits.read(
      input.signal && { signal: input.signal },
    )
    if (input.signal?.aborted)
      return { status: 'error', code: 'REQUEST_FAILED' }
    const maxCents =
      baseline.status === 'ok'
        ? baseline.value.balance.max_topup_cents
        : undefined
    if (maxCents !== undefined && input.amountCents > maxCents) return ABOVE_MAX
    const session = await issueHostedCheckout(request)
    if (session.status === 'error') {
      return session.httpStatus === 404
        ? NOT_AVAILABLE
        : mapTopupAmountFailure(session)
    }
    return {
      status: 'ok',
      ...session.value,
      ...(baseline.status === 'ok'
        ? { baselineMicros: baseline.value.balance.amount_micros }
        : {}),
    }
  }

  async function quoteTopup(input: QuoteTopupInput): Promise<TopupQuoteResult> {
    const { amountCents, signal } = input
    if (!wireCents.positive().safeParse(amountCents).success)
      return INVALID_AMOUNT
    const response = await readValidatedBillingResponse(
      transport,
      {
        method: 'POST',
        route: TOPUP_QUOTE_ROUTE,
        body: { amount_cents: amountCents },
        ...(signal === undefined ? {} : { signal }),
      },
      (raw) => TopupQuoteSchema.safeParse(raw),
    )
    if (response.status === 'error') {
      const amountFailure = mapTopupAmountFailure(response)
      if (amountFailure.code === 'INVALID_AMOUNT') return amountFailure
      if (matchesServerCode(response, INVALID_AMOUNT_SERVER_CODE))
        return INVALID_AMOUNT
      return response.httpStatus === 404 ? NOT_AVAILABLE : response
    }
    const quote = response.value.data
    return {
      status: 'ok',
      value: toTopupQuote(quote),
    }
  }

  return {
    quoteTopup,
    createTopupCheckout,
    createInteractiveTopup,
    createHostedTopupCheckout,
    createTopupPurchase,
    readTopupPurchase,
  }
}
