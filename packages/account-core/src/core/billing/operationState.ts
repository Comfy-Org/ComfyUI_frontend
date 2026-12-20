import {
  zAcceptedAutoTopUpSettings,
  zBillingOpChargeBreakdown,
  zBillingOpChargeReason,
  zBillingOpReceiptPlan,
  zBillingOpStatusResponse,
  zTopUpPurchaseAmount,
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
      discount: SubscriptionDiscountSchema.optional(),
    }),
  ),
})

const ReceiptPlanSchema = zBillingOpReceiptPlan.extend({
  price_cents: wireCents.optional(),
  monthly_price_cents: wireCents.optional(),
})

export const BillingOpStatusSchema = zBillingOpStatusResponse.extend({
  amount_charged_cents: wireCents.optional(),
  auto_top_up: zAcceptedAutoTopUpSettings
    .extend({
      monthly_budget_cents: wireCents,
      target_credits: wireCents,
      threshold_credits: wireCents,
    })
    .optional(),
  credits_added: wireCents.optional(),
  charge_breakdown: ChargeBreakdownSchema.optional(),
  plan: ReceiptPlanSchema.optional(),
  topup_checkout_recovery:
    zBillingOpStatusResponse.shape.topup_checkout_recovery
      .unwrap()
      .extend({ amount_cents: wireCents })
      .optional(),
  topup_purchase_amount: zTopUpPurchaseAmount
    .extend({ amount_cents: wireCents })
    .optional(),
})

export type BillingOpStatus = z.infer<typeof BillingOpStatusSchema>

export type BillingChargeBreakdown = NonNullable<
  BillingOpStatus['charge_breakdown']
>
export type BillingChargeReason = BillingChargeBreakdown['reasons'][number]

export type BillingOperationKind = 'subscription' | 'topup' | 'cancel'

export type BillingOperationPlan = NonNullable<BillingOpStatus['plan']>

export type BillingPresentation = 'embedded' | 'hosted'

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

export function isBlockedOnCustomerPhase(
  phase: BillingOperationServerPhase | null | undefined,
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
  readonly observedAt: number
  readonly attemptStartedAt: number
  readonly awaitedHere?: true
}

export interface EmbeddedChallenge {
  readonly clientSecret: string
  readonly status: 'required' | 'in_progress' | 'completed' | 'failed'
}

export type PendingBillingOperation = BillingOperationIdentity & {
  readonly phase: 'pending'
  readonly actionUrl?: string
  readonly challenge?: EmbeddedChallenge
  readonly authenticationState?: BillingAuthenticationState
  readonly authenticationDeadline?: string
  readonly serverPhase?: BillingOperationServerPhase
  readonly declineReason?: BillingDeclineReason
  readonly recoveryAction?: BillingRecoveryAction
  readonly cancelable?: boolean
  readonly customerActionSeen: boolean
  readonly plan?: BillingOperationPlan
}

export type FailedBillingOperation = BillingOperationIdentity & {
  readonly phase: 'failed'
  readonly hostedCheckoutAmountCents?: number
  readonly declineReason: BillingDeclineReason
  readonly recoveryAction?: BillingRecoveryAction
  readonly retryable: boolean
}

export interface BillingOperationReceipt {
  readonly amountChargedCents?: number
  readonly autoTopUpActivation?: NonNullable<
    BillingOpStatus['auto_top_up_activation']
  >
  readonly autoTopUpActivationReason?: 'consent_changed'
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
  | (BillingOperationIdentity & { readonly phase: 'timed_out' })
  | (BillingOperationIdentity & { readonly phase: 'reconciliation_needed' })
  | (BillingOperationIdentity & { readonly phase: 'superseded' })

export type BillingOperationPhase = BillingOperationState['phase']

export type BillingOperationEvent =
  | { readonly type: 'status_polled'; readonly status: BillingOpStatus }
  | { readonly type: 'timed_out' }
  | { readonly type: 'superseded' }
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
  | { readonly type: 'action_reissued'; readonly actionUrl: string }
  | {
      readonly type: 'challenge_settled'
      readonly outcome: 'completed' | 'failed'
    }

export function isTerminal(
  state: BillingOperationState,
): state is Exclude<BillingOperationState, PendingBillingOperation> {
  return state.phase !== 'pending'
}

export function validateActionUrl(
  value: string | undefined,
): string | undefined {
  if (value === undefined) return undefined
  try {
    return new URL(value).protocol === 'https:' ? value : undefined
  } catch {
    return undefined
  }
}

function presentationOf(
  state: BillingOperationState,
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
    ...presentationOf(state),
  }
}

function withPhase<
  P extends Exclude<BillingOperationPhase, 'pending' | 'failed'>,
>(
  state: BillingOperationState,
  phase: P,
): BillingOperationIdentity & { readonly phase: P } {
  return { ...identityOf(state), phase }
}

function echoesSettledChallenge(
  state: PendingBillingOperation,
  status: BillingOpStatus,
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
  status: BillingOpStatus,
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
  status: BillingOpStatus,
): FailedBillingOperation {
  return {
    ...identityOf(state),
    phase: 'failed',
    ...(status.topup_checkout_recovery === undefined
      ? {}
      : {
          hostedCheckoutAmountCents:
            status.topup_checkout_recovery.amount_cents,
        }),
    declineReason: status.decline_reason ?? 'generic',
    ...(status.recovery_action === undefined
      ? {}
      : { recoveryAction: status.recovery_action }),
    retryable: status.retryable === true,
  }
}

function terminalFromStatus(
  state: PendingBillingOperation,
  status: BillingOpStatus,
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
  status: BillingOpStatus,
): BillingOperationReceipt | undefined {
  const receipt: BillingOperationReceipt = {
    ...(status.amount_charged_cents === undefined
      ? {}
      : { amountChargedCents: status.amount_charged_cents }),
    ...(status.auto_top_up_activation === undefined
      ? {}
      : { autoTopUpActivation: status.auto_top_up_activation }),
    ...(status.auto_top_up_activation === 'failed' &&
    status.auto_top_up_activation_reason === 'consent_changed'
      ? { autoTopUpActivationReason: status.auto_top_up_activation_reason }
      : {}),
    ...(status.charge_breakdown === undefined
      ? {}
      : { chargeBreakdown: status.charge_breakdown }),
    ...(status.credits_added === undefined
      ? {}
      : { creditsAdded: status.credits_added }),
    ...(status.plan === undefined ? {} : { plan: status.plan }),
  }
  return Object.keys(receipt).length === 0 ? undefined : receipt
}

function succeeded(
  state: BillingOperationState,
  status: BillingOpStatus,
): SucceededBillingOperation {
  const receipt = receiptOf(status)
  return {
    ...withPhase(state, 'succeeded'),
    ...(receipt === undefined ? {} : { receipt }),
  }
}

export function isGrantLanding(state: BillingOperationState): boolean {
  return (
    state.phase === 'succeeded' &&
    state.receipt?.amountChargedCents !== undefined &&
    state.receipt.creditsAdded === undefined
  )
}

export function isAutoTopUpActivating(state: BillingOperationState): boolean {
  return (
    state.phase === 'succeeded' &&
    state.receipt?.autoTopUpActivation === 'pending'
  )
}

function nextActionUrl(
  state: PendingBillingOperation,
  status: BillingOpStatus,
  authenticationState: BillingAuthenticationState | undefined,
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

function nextDeclineReason(
  state: PendingBillingOperation,
  status: BillingOpStatus,
  authenticationState: BillingAuthenticationState | undefined,
): BillingDeclineReason | undefined {
  if (authenticationState !== 'failed_retryable') return undefined
  const known = status.decline_reason ?? state.declineReason
  if (known !== undefined || state.challenge?.status === 'failed') return known
  return 'generic'
}

function nextAuthenticationDeadline(
  state: PendingBillingOperation,
  status: BillingOpStatus,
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
  status: BillingOpStatus,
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
      status.authentication_state === 'requires_action',
  }
}

function settleChallenge(
  state: PendingBillingOperation,
  outcome: 'completed' | 'failed',
): PendingBillingOperation {
  if (state.challenge === undefined) return state
  const challenge = { ...state.challenge, status: outcome }
  if (outcome === 'failed') {
    return {
      ...state,
      challenge,
      authenticationState: 'failed_retryable',
      customerActionSeen: true,
    }
  }
  return {
    ...state,
    challenge,
    authenticationState: 'processing',
    authenticationDeadline: undefined,
    actionUrl: undefined,
    declineReason: undefined,
  }
}

export function reduceBillingOperation(
  state: BillingOperationState,
  event: BillingOperationEvent,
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
      const { presentation, hostedDestination, ...rest } = state
      return event.presentation === 'hosted'
        ? {
            ...rest,
            presentation: 'hosted',
            hostedDestination: event.hostedDestination,
          }
        : {
            ...rest,
            presentation: 'embedded',
            ...(state.challenge?.status === 'failed'
              ? { challenge: { ...state.challenge, status: 'required' } }
              : {}),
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
