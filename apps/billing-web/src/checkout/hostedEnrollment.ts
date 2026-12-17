import type { TopupPurchaseState } from '@comfyorg/account-core/billing'
import type { BillingEntry } from '@comfyorg/billing-contract'

export type HostedEnrollment =
  | { readonly kind: 'plain' | 'blocked' }
  | {
      readonly kind: 'offered'
      readonly token: string
      readonly limitCents: number
      readonly saveCard: boolean
    }

function matchesLink(
  entry: BillingEntry,
  purchase: TopupPurchaseState
): boolean {
  const choice = entry.autoTopUp
  const settings = purchase.autoTopUp
  return (
    entry.purchaseId === purchase.purchaseId &&
    entry.amountCents === purchase.amountCents &&
    choice !== undefined &&
    settings !== undefined &&
    settings.threshold_credits === choice.thresholdCredits &&
    settings.target_credits === choice.targetCredits &&
    settings.target_credits > settings.threshold_credits &&
    (settings.monthly_budget_cents ?? undefined) === choice.monthlyBudgetCents
  )
}

function hasEnrollment(purchase: TopupPurchaseState): boolean {
  return (
    purchase.autoTopUp !== undefined ||
    purchase.autoTopUpConsentToken !== undefined ||
    purchase.autoTopUpSaveCard !== undefined ||
    purchase.effectiveMonthlyBudgetCents !== undefined
  )
}

export function hostedEnrollmentOf(
  entry: BillingEntry | undefined,
  purchase: TopupPurchaseState | undefined
): HostedEnrollment {
  if (!entry?.purchaseId || !purchase) return { kind: 'plain' }
  if (!entry.autoTopUp && !hasEnrollment(purchase)) return { kind: 'plain' }
  if (
    purchase.status !== 'open' ||
    purchase.billingOpId !== undefined ||
    !matchesLink(entry, purchase)
  )
    return { kind: 'blocked' }
  return offeredTerms(purchase)
}

function offeredTerms(purchase: TopupPurchaseState): HostedEnrollment {
  const token = purchase.autoTopUpConsentToken
  const limitCents = purchase.effectiveMonthlyBudgetCents
  const saveCard = purchase.autoTopUpSaveCard
  if (
    !token?.trim() ||
    saveCard === undefined ||
    limitCents === undefined ||
    limitCents <= 0 ||
    (purchase.autoTopUp?.monthly_budget_cents ?? limitCents) !== limitCents
  )
    return { kind: 'blocked' }
  return { kind: 'offered', token, limitCents, saveCard }
}

export function sameHostedEnrollment(
  previous: HostedEnrollment,
  current: HostedEnrollment
): boolean {
  if (previous.kind !== 'offered')
    return current.kind === 'plain' && previous.kind === 'plain'
  return (
    current.kind === 'offered' &&
    previous.token === current.token &&
    previous.limitCents === current.limitCents &&
    previous.saveCard === current.saveCard
  )
}
