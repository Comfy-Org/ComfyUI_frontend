import { isBlockedOnCustomerPhase } from './operationState'
import type {
  BillingAuthenticationState,
  EmbeddedChallenge,
  PendingBillingOperation,
} from './operationState'

export const OPERATION_POLL_TIMING = {
  initialMs: 1_000,
  maxMs: 8_000,
  multiplier: 1.5,
  parkedMs: 30_000,
  actionDiscoveryMs: 60_000,
} as const

export const OPERATION_POLL_BUDGET = {
  defaultMs: 120_000,
  subscriptionDiscoveryMs: 5 * 60_000,
  customerActionMs: 23 * 60 * 60_000,
} as const

export interface CustomerActionHold {
  readonly authenticationState?: BillingAuthenticationState | null
  readonly offersHostedPage: boolean
  readonly challenge?: EmbeddedChallenge['status']
}

export function customerCanActHere(hold: CustomerActionHold): boolean {
  if (hold.authenticationState === 'failed_retryable') return true
  if (hold.offersHostedPage) return true
  return (
    hold.authenticationState === 'requires_action' &&
    (hold.challenge === 'required' || hold.challenge === 'in_progress')
  )
}

export function pendingOperationActionHold(
  state: PendingBillingOperation,
): CustomerActionHold {
  return state.presentation === 'hosted'
    ? {
        authenticationState: state.authenticationState,
        offersHostedPage: state.actionUrl !== undefined,
      }
    : {
        authenticationState: state.authenticationState,
        offersHostedPage: false,
        challenge: state.challenge?.status,
      }
}

function customerCanAct(state: PendingBillingOperation): boolean {
  return customerCanActHere(pendingOperationActionHold(state))
}

function isWaitingOnCustomer(state: PendingBillingOperation): boolean {
  return (
    state.authenticationState === 'requires_action' ||
    state.actionUrl !== undefined ||
    isBlockedOnCustomerPhase(state.serverPhase) ||
    (state.authenticationState === 'failed_retryable' &&
      state.customerActionSeen)
  )
}

export function isParkedOnCustomer(state: PendingBillingOperation): boolean {
  return customerCanAct(state) && isWaitingOnCustomer(state)
}

export function isWaitingOnCustomerWithoutAction(
  state: PendingBillingOperation,
): boolean {
  return !customerCanAct(state) && isWaitingOnCustomer(state)
}

export function nextPollDelayMs(
  state: PendingBillingOperation,
  previousDelayMs: number | undefined,
  waitedWithoutActionMs = 0,
): number {
  if (state.challenge?.status !== 'failed' && isParkedOnCustomer(state)) {
    return OPERATION_POLL_TIMING.parkedMs
  }
  if (
    isWaitingOnCustomerWithoutAction(state) &&
    waitedWithoutActionMs >= OPERATION_POLL_TIMING.actionDiscoveryMs
  ) {
    return OPERATION_POLL_TIMING.parkedMs
  }
  return backoffDelayMs(previousDelayMs)
}

export function backoffDelayMs(previousDelayMs: number | undefined): number {
  return Math.min(
    (previousDelayMs ?? OPERATION_POLL_TIMING.initialMs) *
      OPERATION_POLL_TIMING.multiplier,
    OPERATION_POLL_TIMING.maxMs,
  )
}

export function pollBudgetMs(state: PendingBillingOperation): number {
  if (state.kind !== 'cancel' && state.customerActionSeen) {
    return OPERATION_POLL_BUDGET.customerActionMs
  }
  return state.kind === 'subscription'
    ? OPERATION_POLL_BUDGET.subscriptionDiscoveryMs
    : OPERATION_POLL_BUDGET.defaultMs
}

export function hasExhaustedPollBudget(
  state: PendingBillingOperation,
  now: number,
): boolean {
  return now - state.observedAt > pollBudgetMs(state)
}
