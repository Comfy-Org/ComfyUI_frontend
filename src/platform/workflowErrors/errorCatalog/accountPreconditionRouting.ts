import type { BudgetCapDeniedReason } from '@comfyorg/account-core/billing'
import type { PromptError } from '@comfyorg/api-client/types'
import { isPlainObject } from 'es-toolkit'

import {
  FREE_TIER_EXHAUSTED_CATALOG_ID,
  PLAN_REQUIRED_CATALOG_ID,
  INSUFFICIENT_CREDITS_CATALOG_ID,
  PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID,
  SIGN_IN_REQUIRED_CATALOG_ID,
  SUBSCRIPTION_REQUIRED_CATALOG_ID,
  SUBSCRIPTION_UPGRADE_REQUIRED_CATALOG_ID,
  WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID,
} from './catalogIds'
import type { RuntimeErrorInfo } from './runtimeErrorMatcher'
import { resolveRuntimeCatalogMatch } from './runtimeErrorMatcher'

// Account preconditions are gating states (sign-in, subscription, credits) that
// must open their own modal instead of surfacing as a workflow error. They are
// excluded from the error panel and the error count.
export type AccountPrecondition =
  | 'sign_in'
  | 'subscription'
  | 'credits'
  | 'personal_wallet_session'
  | 'personal_wallet_api_key'

const CATALOG_ID_TO_PRECONDITION = new Map<string, AccountPrecondition>([
  [SIGN_IN_REQUIRED_CATALOG_ID, 'sign_in'],
  [FREE_TIER_EXHAUSTED_CATALOG_ID, 'subscription'],
  [PLAN_REQUIRED_CATALOG_ID, 'subscription'],
  [SUBSCRIPTION_REQUIRED_CATALOG_ID, 'subscription'],
  [SUBSCRIPTION_UPGRADE_REQUIRED_CATALOG_ID, 'subscription'],
  [INSUFFICIENT_CREDITS_CATALOG_ID, 'credits'],
  [WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID, 'credits'],
  [PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID, 'personal_wallet_session'],
])

export function preconditionForCatalogId(
  catalogId: string | undefined,
): AccountPrecondition | undefined {
  if (!catalogId) return undefined
  return CATALOG_ID_TO_PRECONDITION.get(catalogId)
}

export function isAccountPreconditionCatalogId(
  catalogId: string | undefined,
): boolean {
  return preconditionForCatalogId(catalogId) !== undefined
}

// Classifies a single runtime error payload into the account precondition it
// represents, or `undefined` when it is an ordinary workflow error.
export function resolveAccountPrecondition(
  info: RuntimeErrorInfo,
): AccountPrecondition | undefined {
  const match = resolveRuntimeCatalogMatch(info)
  if (
    match?.catalogId === PERSONAL_WALLET_INSUFFICIENT_CREDITS_CATALOG_ID &&
    match.params?.credential === 'api_key'
  )
    return 'personal_wallet_api_key'
  return preconditionForCatalogId(match?.catalogId)
}

/** Cloud's run refusal says the account holds credits a plan would unlock. */
export function promptErrorHasLockedCredits(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'credits_locked' in error &&
    error.credits_locked === true
  )
}

/** Cloud's run refusal says free runs were withheld because the session did not sign in with Google. */
export function promptErrorNeedsGoogleSignIn(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'reason' in error &&
    error.reason === 'google_sign_in_required'
  )
}

type PromptRefusal =
  | { precondition: AccountPrecondition }
  | { messageKey: string }

const REFUSAL_BY_REASON = new Map<string, PromptRefusal>([
  ['subscription_inactive', { precondition: 'subscription' }],
  ['no_funds', { precondition: 'credits' }],
  [
    'manual_block',
    { messageKey: 'subscription.plansLink.runRefusedManualBlock' },
  ],
  [
    'workspace_cap_exceeded',
    { messageKey: 'subscription.plansLink.runRefusedWorkspaceCap' },
  ],
  [
    'project_cap_exceeded',
    { messageKey: 'subscription.plansLink.runRefusedProjectCap' },
  ],
  [
    'user_cap_exceeded',
    { messageKey: 'subscription.plansLink.runRefusedUserCap' },
  ],
])

function servedRefusalReason(error: unknown): string | undefined {
  return error !== null &&
    typeof error === 'object' &&
    'reason' in error &&
    typeof error.reason === 'string'
    ? error.reason
    : undefined
}

function servedRefusal(error: unknown): PromptRefusal | undefined {
  const reason = servedRefusalReason(error)
  return reason === undefined ? undefined : REFUSAL_BY_REASON.get(reason)
}

/** The account precondition named by the `reason` Cloud serves on a run refusal. */
export function promptRefusalPrecondition(
  error: unknown,
): AccountPrecondition | undefined {
  const refusal = servedRefusal(error)
  return refusal && 'precondition' in refusal ? refusal.precondition : undefined
}

/** The i18n key of the sentence for the `reason` Cloud serves on a run it blocks. */
export function promptRefusalMessageKey(error: unknown): string | undefined {
  const refusal = servedRefusal(error)
  return refusal && 'messageKey' in refusal ? refusal.messageKey : undefined
}

type BudgetCapScope = 'workspace' | 'user' | 'apiKey' | 'deployment'

const BUDGET_CAP_SCOPE_BY_REASON = new Map<
  BudgetCapDeniedReason,
  BudgetCapScope
>([
  ['workspace_cap_exceeded', 'workspace'],
  ['user_cap_exceeded', 'user'],
  ['api_key_cap_exceeded', 'apiKey'],
  ['deployment_cap_exceeded', 'deployment'],
])

interface BudgetCapRefusal {
  budget_cap: BudgetCapScope
  budget_resets_at?: string
}

function servedBudgetCap(
  response: Record<string, unknown>,
): { reason: BudgetCapDeniedReason; scope: BudgetCapScope } | undefined {
  if (response.error_type !== 'budget_exceeded') return undefined
  const reason = [...BUDGET_CAP_SCOPE_BY_REASON.keys()].find(
    (candidate) => candidate === response.denied_reason,
  )
  const scope = reason && BUDGET_CAP_SCOPE_BY_REASON.get(reason)
  return reason && scope ? { reason, scope } : undefined
}

function budgetResetsAt(response: Record<string, unknown>): string | undefined {
  const budget = response.budget
  return isPlainObject(budget) && typeof budget.resets_at === 'string'
    ? budget.resets_at
    : undefined
}

/** The run refusal Cloud served; a hard cap names its cap in `denied_reason` once budget caps are read. */
export function servedRunRefusal(
  response: unknown,
  { readsBudgetCaps }: { readsBudgetCaps: boolean },
): unknown {
  if (!isPlainObject(response)) return undefined
  const refusal = response.error
  const scope = readsBudgetCaps ? servedBudgetCap(response)?.scope : undefined
  if (!scope || !isPlainObject(refusal)) return refusal
  const resetsAt = budgetResetsAt(response)
  return {
    ...refusal,
    budget_cap: scope,
    ...(resetsAt !== undefined && { budget_resets_at: resetsAt }),
  }
}

interface BudgetAmounts {
  scopeKind: string
  spentCredits: number
  limitCredits: number
}

export interface OwnerBudgetRefusal extends BudgetAmounts {
  reason: BudgetCapDeniedReason
  cap: BudgetCapScope
  resetsAt: string
  otherBudgets: BudgetAmounts[]
}

function budgetAmounts(budget: unknown): BudgetAmounts | undefined {
  if (!isPlainObject(budget)) return undefined
  const {
    scope_kind: scopeKind,
    spent_credits: spentCredits,
    limit_credits: limitCredits,
  } = budget
  return typeof scopeKind === 'string' &&
    typeof spentCredits === 'number' &&
    typeof limitCredits === 'number'
    ? { scopeKind, spentCredits, limitCredits }
    : undefined
}

/** A hard-cap refusal as Cloud serves it to a workspace Owner: only when the budget carries its credit amounts. */
export function ownerBudgetRefusal(
  response: unknown,
): OwnerBudgetRefusal | undefined {
  if (!isPlainObject(response)) return undefined
  const cap = servedBudgetCap(response)
  const amounts = budgetAmounts(response.budget)
  const resetsAt = budgetResetsAt(response)
  if (!cap || !amounts || resetsAt === undefined) return undefined
  const blocking = Array.isArray(response.blocking_budgets)
    ? response.blocking_budgets
    : []
  return {
    ...amounts,
    reason: cap.reason,
    cap: cap.scope,
    resetsAt,
    otherBudgets: blocking.slice(1).flatMap((budget: unknown) => {
      const other = budgetAmounts(budget)
      return other ? [other] : []
    }),
  }
}

/** The i18n key of the Owner's budget sentence: it offers Raise only when Billing says the Owner can set budgets. */
export function ownerBudgetRefusalKey(
  cap: BudgetCapScope | 'heldApiKey',
  { canSetBudgets }: { canSetBudgets: boolean },
): string {
  return canSetBudgets
    ? `subscription.plansLink.budgetRefused.owner.${cap}`
    : `subscription.plansLink.budgetRefused.owner.cannotRaise.${cap}`
}

/** The `denied_reason` of a hard-cap refusal Cloud served, and whether its budget names a reset date. */
export function servedBudgetCapRefusal(
  response: unknown,
): { reason: BudgetCapDeniedReason; hasResetDate: boolean } | undefined {
  if (!isPlainObject(response)) return undefined
  const cap = servedBudgetCap(response)
  return (
    cap && {
      reason: cap.reason,
      hasResetDate: budgetResetsAt(response) !== undefined,
    }
  )
}

/** Cloud refused the run because it could not check a hard budget, not because one is used up. */
export function isBudgetCheckUnavailable(response: unknown): boolean {
  return (
    isPlainObject(response) &&
    response.error_type === 'budget_check_unavailable'
  )
}

/** Seconds to wait before trying again, from a `Retry-After` header given in seconds or as an HTTP date. */
export function retryAfterSeconds(
  retryAfter: string | undefined,
  now: number = Date.now(),
): number {
  if (retryAfter === undefined) return 0
  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds))
  const date = Date.parse(retryAfter)
  return Number.isNaN(date) ? 0 : Math.max(0, Math.ceil((date - now) / 1000))
}

function budgetCapRefusal(error: unknown): BudgetCapRefusal | undefined {
  if (!isPlainObject(error)) return undefined
  const scope = [...BUDGET_CAP_SCOPE_BY_REASON.values()].find(
    (candidate) => candidate === error.budget_cap,
  )
  if (!scope) return undefined
  return typeof error.budget_resets_at === 'string'
    ? { budget_cap: scope, budget_resets_at: error.budget_resets_at }
    : { budget_cap: scope }
}

/** The sentence for a hard-cap refusal read from `denied_reason`, and the reset date it names. */
export function budgetCapRefusalMessage(
  error: unknown,
): { key: string; resetsAt?: string } | undefined {
  const refusal = budgetCapRefusal(error)
  if (!refusal) return undefined
  const base = `subscription.plansLink.budgetRefused.${refusal.budget_cap}`
  if (refusal.budget_cap === 'deployment') return { key: base }
  return refusal.budget_resets_at === undefined
    ? { key: `${base}NoDate` }
    : { key: base, resetsAt: refusal.budget_resets_at }
}

/** Carries the `reason` and hard-cap facts Cloud serves on a run refusal onto the prompt error. */
export function withRefusalReason(
  promptError: PromptError,
  served: unknown,
): PromptError & { reason?: string } & Partial<BudgetCapRefusal> {
  const reason = servedRefusalReason(served)
  return {
    ...promptError,
    ...(reason !== undefined && { reason }),
    ...budgetCapRefusal(served),
  }
}
