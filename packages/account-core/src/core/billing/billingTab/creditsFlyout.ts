import { deriveCreditsCard, topUpPoolFor } from './creditsCard'
import type { CreditsCardFacts, PlanCreditsState } from './creditsCard'

export interface CreditsFlyoutFacts extends Omit<
  CreditsCardFacts,
  'planPoolCredits'
> {
  loading: boolean
}

export type CreditsFlyoutPlan = PlanCreditsState & {
  cadence: 'monthly' | 'yearly' | null
}

export type CreditsFlyoutState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | {
      kind: 'noPlan'
      topUpCents: number
      pendingChargesCents?: number
      uncoveredUsageCents?: number
    }
  | CreditsFlyoutPlan

/** Maps the served balance and plan state onto the credits flyout breakdown. */
export function deriveCreditsFlyout(
  facts: CreditsFlyoutFacts,
): CreditsFlyoutState {
  const { balance } = facts
  if (!balance) return { kind: facts.loading ? 'loading' : 'unavailable' }
  const card = deriveCreditsCard({ ...facts, planPoolCredits: null })
  if (card.kind === 'unavailable') return card
  if (card.kind === 'noPlan') {
    return { kind: 'noPlan', ...topUpPoolFor(balance) }
  }
  return {
    ...card,
    showUsage: true,
    cadence: cadenceOf(facts.periodCreditGrant?.period),
  }
}

function cadenceOf(
  period: NonNullable<CreditsCardFacts['periodCreditGrant']>['period'],
): CreditsFlyoutPlan['cadence'] {
  if (period === 'MONTHLY') return 'monthly'
  if (period === 'ANNUAL') return 'yearly'
  return null
}
