/**
 * One billing operation as the SDK sees it: a discriminated union over the
 * lifecycle a `billing_op_id` moves through, and the pure transition that
 * advances it. The identity is fixed at adoption and survives every
 * presentation change, so switching a checkout from the embedded challenge
 * to the hosted page (or back) is a transition on the same operation, never
 * a replacement one.
 *
 * The transition consumes the generated `BillingOpStatusResponse`. It reads
 * the coded `decline_reason` and `recovery_action`. It maps the known
 * carried-balance code to the original purchase amount and never exposes provider text.
 */
import {
  zAcceptedAutoTopUpSettings,
  zBillingOpChargeBreakdown,
  zBillingOpChargeReason,
  zBillingOpReceiptPlan,
  zBillingOpStatusResponse,
  zTopUpPurchaseAmount
} from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import type { BillingScope } from './billingScope'
import { SubscriptionDiscountSchema } from './subscriptionDiscount'
import { wireCents } from './wireCents'

const ChargeBreakdownSchema = zBillingOpChargeBreakdown.extend({
  amount_charged_cents: wireCents,
  reasons: z.array(
    zBillingOpChargeReason.extend({
      amount_cents: wireCents,
      discount: SubscriptionDiscountSchema.optional()
    })
  )
})

const ReceiptPlanSchema = zBillingOpReceiptPlan.extend({
  price_cents: wireCents.optional(),
  monthly_price_cents: wireCents.optional()
})

export const BillingOpStatusSchema = zBillingOpStatusResponse.extend({
  amount_charged_cents: wireCents.optional(),
  auto_top_up: zAcceptedAutoTopUpSettings
    .extend({
      monthly_budget_cents: wireCents,
      target_credits: wireCents,
      threshold_credits: wireCents
    })
    .optional(),
  credits_added: wireCents.optional(),
  charge_breakdown: ChargeBreakdownSchema.optional(),
  plan: ReceiptPlanSchema.optional(),
  topup_purchase_amount: zTopUpPurchaseAmount
    .extend({ amount_cents: wireCents })
    .optional()
})

export type BillingOpStatus = z.infer<typeof BillingOpStatusSchema>

export type BillingChargeBreakdown = NonNullable<
  BillingOpStatus['charge_breakdown']
>
export type BillingChargeReason = BillingChargeBreakdown['reasons'][number]

export type BillingOperationKind = 'subscription' | 'topup' | 'cancel'

/**
 * The plan the server reports an operation is for, in every status of a plan
 * change, initial subscription or resubscribe. Its tier and prices are absent
 * when the server cannot describe the plan.
 */
export type BillingOperationPlan = NonNullable<BillingOpStatus['plan']>

/**
 * Where the customer completes the operation: the challenge this tab drives
 * through the host's payment-provider adapter, or the page behind the
 * server's `action_url`.
 */
export type BillingPresentation = 'embedded' | 'hosted'

/**
 * Which origin serves a hosted presentation: the provider page behind the
 * server's `action_url`, or the hosted billing app.
 */
export type HostedBillingDestination = 'stripe' | 'billing_web'

export type BillingDeclineReason = NonNullable<
  BillingOpStatus['decline_reason']
>
export type BillingRecoveryAction = NonNullable<
  BillingOpStatus['recovery_action']
>
export type BillingAuthenticationState = NonNullable<
  BillingOpStatus['authentication_state']
>
export type BillingOperationServerPhase = NonNullable<BillingOpStatus['phase']>

/**
 * The phases the contract defines as blocked on the customer. Neither advances
 * on its own, so an operation reporting one waits on them even before it has a
 * link to offer.
 */
export function isBlockedOnCustomerPhase(
  phase: BillingOperationServerPhase | null | undefined
): boolean {
  return (
    phase === 'awaiting_payment_method' || phase === 'awaiting_invoice_payment'
  )
}

export type BillingPresentationState =
  | { readonly presentation: 'embedded'; readonly hostedDestination?: never }
  | {
      readonly presentation: 'hosted'
      readonly hostedDestination: HostedBillingDestination
    }

export type BillingOperationIdentity = BillingPresentationState & {
  readonly id: string
  readonly kind: BillingOperationKind
  readonly scope: BillingScope
  /** When this tab began observing the operation; the poll budget counts from here. */
  readonly observedAt: number
  /** When the attempt began, before the command was issued; telemetry durations count from here. */
  readonly attemptStartedAt: number
  /**
   * This tab issued the operation and was still waiting on its outcome when
   * it adopted it: from its own command, or after a reload or a return from
   * a provider page. Absent for an operation another tab issued, and for one
   * this tab already saw succeed.
   */
  readonly awaitedHere?: true
}

/**
 * The in-page challenge for an embedded presentation. `completed` and
 * `failed` are this tab's verdicts and outrank a server echo of the same
 * challenge, so the presentation neither flaps back to "verify" after a
 * failure nor reopens the pay step mid-payment after a success.
 */
export interface EmbeddedChallenge {
  readonly clientSecret: string
  readonly status: 'required' | 'in_progress' | 'completed' | 'failed'
}

export type PendingBillingOperation = BillingOperationIdentity & {
  readonly phase: 'pending'
  /** The hosted continuation the server currently offers; https only. */
  readonly actionUrl?: string
  readonly challenge?: EmbeddedChallenge
  readonly authenticationState?: BillingAuthenticationState
  /** The server's deadline for the customer's authentication, as served; absent is no claim. */
  readonly authenticationDeadline?: string
  readonly serverPhase?: BillingOperationServerPhase
  /** Set while the customer's last attempt was declined and they may try again. */
  readonly declineReason?: BillingDeclineReason
  readonly recoveryAction?: BillingRecoveryAction
  /** The server's word on whether cancelling this operation would take effect; absent is no claim. */
  readonly cancelable?: boolean
  /** True once the operation has ever waited on the customer; widens the poll budget. */
  readonly customerActionSeen: boolean
  readonly plan?: BillingOperationPlan
}

export type FailedBillingOperation = BillingOperationIdentity & {
  readonly phase: 'failed'
  readonly carriedBalancePurchaseCents?: number
  readonly declineReason: BillingDeclineReason
  readonly recoveryAction?: BillingRecoveryAction
  readonly retryable: boolean
}

/**
 * What the server reports a succeeded operation did, for display only. Each
 * fact is absent while the server cannot say it: a charge billed outside a
 * Stripe invoice, a grant not recorded yet, or an operation that is not a
 * plan change.
 */
export interface BillingOperationReceipt {
  readonly amountChargedCents?: number
  /** Whether the auto top-up this purchase asked for came on; absent when it asked for none. */
  readonly autoTopUpActivation?: NonNullable<
    BillingOpStatus['auto_top_up_activation']
  >
  readonly chargeBreakdown?: BillingChargeBreakdown
  readonly creditsAdded?: number
  readonly plan?: BillingOperationPlan
}

export type SucceededBillingOperation = BillingOperationIdentity & {
  readonly phase: 'succeeded'
  readonly receipt?: BillingOperationReceipt
}

export type BillingOperationState =
  | PendingBillingOperation
  | SucceededBillingOperation
  | FailedBillingOperation
  /** This tab's poll budget ran out; the server may still settle the operation. */
  | (BillingOperationIdentity & { readonly phase: 'timed_out' })
  /** The server cannot settle it without a human; surface the id to support. */
  | (BillingOperationIdentity & { readonly phase: 'reconciliation_needed' })
  /**
   * The session or workspace changed underneath it, or the server replaced it
   * with a newer operation; nothing here may be attributed to this tab now.
   */
  | (BillingOperationIdentity & { readonly phase: 'superseded' })

export type BillingOperationPhase = BillingOperationState['phase']

export type BillingOperationEvent =
  | { readonly type: 'status_polled'; readonly status: BillingOpStatus }
  | { readonly type: 'timed_out' }
  | { readonly type: 'superseded' }
  /** The operation could not be found under this scope. */
  | { readonly type: 'lost' }
  | {
      readonly type: 'presentation_switched'
      readonly presentation: 'hosted'
      readonly hostedDestination: HostedBillingDestination
    }
  | {
      readonly type: 'presentation_switched'
      readonly presentation: 'embedded'
    }
  | { readonly type: 'challenge_started' }
  /** The server answered a resubmit with a fresh hosted step for this same operation. */
  | { readonly type: 'action_reissued'; readonly actionUrl: string }
  | {
      readonly type: 'challenge_settled'
      readonly outcome: 'completed' | 'failed'
    }

export function isTerminal(
  state: BillingOperationState
): state is Exclude<BillingOperationState, PendingBillingOperation> {
  return state.phase !== 'pending'
}

/** A continuation link the SDK will hand to a host: absolute and https, nothing else. */
export function validateActionUrl(
  value: string | undefined
): string | undefined {
  if (value === undefined) return undefined
  try {
    return new URL(value).protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

function presentationOf(
  state: BillingOperationState
): BillingPresentationState {
  return state.presentation === 'hosted'
    ? { presentation: 'hosted', hostedDestination: state.hostedDestination }
    : { presentation: 'embedded' }
}

function identityOf(state: BillingOperationState): BillingOperationIdentity {
  return {
    id: state.id,
    kind: state.kind,
    scope: state.scope,
    observedAt: state.observedAt,
    attemptStartedAt: state.attemptStartedAt,
    ...(state.awaitedHere ? { awaitedHere: true } : {}),
    ...presentationOf(state)
  }
}

function withPhase<
  P extends Exclude<BillingOperationPhase, 'pending' | 'failed'>
>(
  state: BillingOperationState,
  phase: P
): BillingOperationIdentity & { readonly phase: P } {
  return { ...identityOf(state), phase }
}

/**
 * The server's `requires_action` is an echo of a challenge this tab already
 * settled when it names the same client secret (or none). The tab's verdict
 * stands until the intent actually moves.
 */
function echoesSettledChallenge(
  state: PendingBillingOperation,
  status: BillingOpStatus
): boolean {
  const challenge = state.challenge
  if (challenge === undefined) return false
  if (status.authentication_state !== 'requires_action') return false
  if (challenge.status !== 'completed' && challenge.status !== 'failed') {
    return false
  }
  return (
    status.payment_intent_client_secret === undefined ||
    status.payment_intent_client_secret === challenge.clientSecret
  )
}

function nextChallenge(
  state: PendingBillingOperation,
  status: BillingOpStatus
): EmbeddedChallenge | undefined {
  const secret = status.payment_intent_client_secret
  if (secret === undefined) return state.challenge
  if (state.challenge?.clientSecret === secret) return state.challenge
  if (state.presentation !== 'embedded') return undefined
  if (status.authentication_state !== 'requires_action') return state.challenge
  return { clientSecret: secret, status: 'required' }
}

function failedOperation(
  state: PendingBillingOperation,
  status: BillingOpStatus
): FailedBillingOperation {
  return {
    ...identityOf(state),
    phase: 'failed',
    ...(state.kind === 'topup' &&
    status.error_message === 'topup_carried_invoice_balance' &&
    status.topup_purchase_amount !== undefined
      ? {
          carriedBalancePurchaseCents: status.topup_purchase_amount.amount_cents
        }
      : {}),
    declineReason: status.decline_reason ?? 'generic',
    ...(status.recovery_action === undefined
      ? {}
      : { recoveryAction: status.recovery_action }),
    retryable: status.retryable === true
  }
}

function terminalFromStatus(
  state: PendingBillingOperation,
  status: BillingOpStatus
): BillingOperationState | undefined {
  if (status.status === 'succeeded') return succeeded(state, status)
  if (status.status === 'failed') return failedOperation(state, status)
  if (
    status.status === 'reconciliation_needed' ||
    status.authentication_state === 'reconciliation_needed'
  ) {
    return withPhase(state, 'reconciliation_needed')
  }
  return undefined
}

function receiptOf(
  status: BillingOpStatus
): BillingOperationReceipt | undefined {
  const receipt: BillingOperationReceipt = {
    ...(status.amount_charged_cents === undefined
      ? {}
      : { amountChargedCents: status.amount_charged_cents }),
    ...(status.auto_top_up_activation === undefined
      ? {}
      : { autoTopUpActivation: status.auto_top_up_activation }),
    ...(status.charge_breakdown === undefined
      ? {}
      : { chargeBreakdown: status.charge_breakdown }),
    ...(status.credits_added === undefined
      ? {}
      : { creditsAdded: status.credits_added }),
    ...(status.plan === undefined ? {} : { plan: status.plan })
  }
  return Object.keys(receipt).length === 0 ? undefined : receipt
}

function succeeded(
  state: BillingOperationState,
  status: BillingOpStatus
): SucceededBillingOperation {
  const receipt = receiptOf(status)
  return {
    ...withPhase(state, 'succeeded'),
    ...(receipt === undefined ? {} : { receipt })
  }
}

/**
 * The charge went through and the server has not recorded its credits yet;
 * reading the operation again fills them in.
 */
export function isGrantLanding(state: BillingOperationState): boolean {
  return (
    state.phase === 'succeeded' &&
    state.receipt?.amountChargedCents !== undefined &&
    state.receipt.creditsAdded === undefined
  )
}

/** The charge went through and the server is still turning on the auto top-up it asked for. */
export function isAutoTopUpActivating(state: BillingOperationState): boolean {
  return (
    state.phase === 'succeeded' &&
    state.receipt?.autoTopUpActivation === 'pending'
  )
}

/**
 * A link echoed while this tab's completed challenge is still processing
 * points at that same challenge; surfacing it would ask the customer to
 * redo a step they just finished. A checkout waiting on a card keeps the
 * link a resubmit reissued, because the server stores none for that phase.
 */
function nextActionUrl(
  state: PendingBillingOperation,
  status: BillingOpStatus,
  authenticationState: BillingAuthenticationState | undefined
): string | undefined {
  if (
    state.challenge?.status === 'completed' &&
    authenticationState !== 'requires_action'
  ) {
    return state.actionUrl
  }
  const served = validateActionUrl(status.action_url)
  return served === undefined && status.phase === 'awaiting_payment_method'
    ? state.actionUrl
    : served
}

/**
 * A retryable failure served without a reason reads as `generic`, as a
 * terminal failure does, so the customer is offered the retry the state
 * promises. A challenge this tab saw fail supplies its own reason.
 */
function nextDeclineReason(
  state: PendingBillingOperation,
  status: BillingOpStatus,
  authenticationState: BillingAuthenticationState | undefined
): BillingDeclineReason | undefined {
  if (authenticationState !== 'failed_retryable') return undefined
  const known = status.decline_reason ?? state.declineReason
  if (known !== undefined || state.challenge?.status === 'failed') return known
  return 'generic'
}

function nextAuthenticationDeadline(
  state: PendingBillingOperation,
  status: BillingOpStatus
): string | undefined {
  if (
    state.challenge?.status === 'completed' &&
    echoesSettledChallenge(state, status)
  ) {
    return state.authenticationDeadline
  }
  return status.authentication_deadline
}

function reducePending(
  state: PendingBillingOperation,
  status: BillingOpStatus
): BillingOperationState {
  if (status.id !== state.id) return state
  const terminal = terminalFromStatus(state, status)
  if (terminal !== undefined) return terminal

  const echoed = echoesSettledChallenge(state, status)
  const authenticationState = echoed
    ? state.authenticationState
    : status.authentication_state
  const authenticationDeadline = nextAuthenticationDeadline(state, status)
  const actionUrl = nextActionUrl(state, status, authenticationState)
  const declineReason = nextDeclineReason(state, status, authenticationState)
  const { plan: _previousPlan, ...rest } = state

  return {
    ...rest,
    ...(status.plan === undefined ? {} : { plan: status.plan }),
    challenge: nextChallenge(state, status),
    authenticationState,
    authenticationDeadline,
    actionUrl,
    serverPhase: status.phase,
    declineReason,
    recoveryAction: status.recovery_action,
    cancelable: status.cancelable,
    customerActionSeen:
      state.customerActionSeen ||
      actionUrl !== undefined ||
      isBlockedOnCustomerPhase(status.phase) ||
      status.authentication_state === 'requires_action'
  }
}

function settleChallenge(
  state: PendingBillingOperation,
  outcome: 'completed' | 'failed'
): PendingBillingOperation {
  if (state.challenge === undefined) return state
  const challenge = { ...state.challenge, status: outcome }
  if (outcome === 'failed') {
    return {
      ...state,
      challenge,
      authenticationState: 'failed_retryable',
      customerActionSeen: true
    }
  }
  return {
    ...state,
    challenge,
    authenticationState: 'processing',
    authenticationDeadline: undefined,
    actionUrl: undefined,
    declineReason: undefined
  }
}

export function reduceBillingOperation(
  state: BillingOperationState,
  event: BillingOperationEvent
): BillingOperationState {
  if (state.phase !== 'pending') return state

  switch (event.type) {
    case 'status_polled':
      return reducePending(state, event.status)
    case 'timed_out':
      return withPhase(state, 'timed_out')
    case 'superseded':
      return withPhase(state, 'superseded')
    case 'lost':
      return withPhase(state, 'reconciliation_needed')
    case 'presentation_switched': {
      if (event.presentation === state.presentation) return state
      // The challenge record survives a hosted switch so a rollback keeps the
      // client secret; a failed challenge becomes required again on return.
      const { presentation, hostedDestination, ...rest } = state
      return event.presentation === 'hosted'
        ? {
            ...rest,
            presentation: 'hosted',
            hostedDestination: event.hostedDestination
          }
        : {
            ...rest,
            presentation: 'embedded',
            ...(state.challenge?.status === 'failed'
              ? { challenge: { ...state.challenge, status: 'required' } }
              : {})
          }
    }
    case 'challenge_started':
      return state.challenge?.status === 'required'
        ? { ...state, challenge: { ...state.challenge, status: 'in_progress' } }
        : state
    case 'challenge_settled':
      return settleChallenge(state, event.outcome)
    case 'action_reissued': {
      const actionUrl = validateActionUrl(event.actionUrl)
      return actionUrl === undefined
        ? state
        : { ...state, actionUrl, customerActionSeen: true }
    }
  }
}
