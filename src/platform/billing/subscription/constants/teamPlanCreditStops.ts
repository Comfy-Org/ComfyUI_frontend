export interface CreditStop {
  /** Backend stop identifier (e.g. "team_700"), sent on subscribe. Present for
   *  API-sourced stops; absent only for the hardcoded OSS / pre-deploy fallback. */
  id?: string
  usd: number
  /** Monthly credit grant at this stop. */
  credits: number
  discountPercentYearly: number
  priceUsd?: { monthly: number; yearly: number }
  /** What the server bills for one period of each cycle, in USD. Absent only
   *  for the hardcoded OSS / pre-deploy fallback. */
  periodChargeUsd?: { monthly: number; yearly: number }
}

/** A selected slider stop, as emitted by the pricing table's team column. */
export interface TeamPlanSelection {
  /** Backend stop identifier (e.g. "team_700"), sent on subscribe. Present for
   *  API-sourced stops; absent only for the hardcoded OSS / pre-deploy fallback. */
  id?: string
  /** Pre-discount monthly price in USD (the struck-through list price). */
  usd: number
  /** Monthly credit grant at this stop. */
  credits: number
  /** Cycle-adjusted discounted monthly price in USD — what the user actually pays. */
  discountedUsd: number
  /** What the server bills for one period of each cycle, in USD. */
  periodChargeUsd?: { monthly: number; yearly: number }
}

export const TEAM_PLAN_CREDIT_STOPS: readonly CreditStop[] = [
  { usd: 200, credits: 42_200, discountPercentYearly: 0 },
  { usd: 400, credits: 84_400, discountPercentYearly: 5 },
  { usd: 700, credits: 147_700, discountPercentYearly: 10 },
  { usd: 1_400, credits: 295_400, discountPercentYearly: 15 },
  { usd: 2_500, credits: 527_500, discountPercentYearly: 20 }
] as const

export const DEFAULT_TEAM_PLAN_STOP_INDEX = 2

export function getTeamPlanSlug(billingCycle: 'monthly' | 'yearly'): string {
  return billingCycle === 'yearly'
    ? 'team_per_credit_annual'
    : 'team_per_credit_monthly'
}
