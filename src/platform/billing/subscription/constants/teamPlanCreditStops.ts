import { TEAM_TERMS } from '@comfyorg/account-ui/billing/catalog'

export interface CreditStop {
  /** Backend stop identifier (e.g. "team_700"), sent on subscribe. Present for
   *  API-sourced stops; absent only for the hardcoded OSS / pre-deploy fallback. */
  id?: string
  /** Monthly subscription price in USD (pre-discount). */
  usd: number
  /** Monthly credit grant at this stop. */
  credits: number
  /**
   * Yearly-commitment discount applied to `usd`, as a whole-number percent.
   * Threshold-based per the pricing decision (Slack — Alex Tov, 2026-05-08):
   * yearly tiers are 0 / 5 / 10 / 15 / 20% with nothing in between.
   * Monthly halves these (0 / 2.5 / 5 / 7.5 / 10%) — confirmed in PRD: GA Team
   * Billing ("for monthly the discount is halved"). `CreditSlider` derives the
   * monthly value from this field via its `cycle` prop, so only the yearly
   * tiers are stored here.
   */
  discountPercentYearly: number
  /** The served discounted price per month of each cycle, in USD. Absent only
   *  for the hardcoded OSS / pre-deploy fallback. */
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

/**
 * Team-plan credit-subscription slider stops — OSS / pre-deploy fallback.
 *
 * The live set comes from `GET /api/billing/plans → team_credit_stops` (mapped
 * via `mapApiTeamCreditStops`); the plan catalog's stops render only when the
 * API doesn't supply them. The slider snaps to exactly these fixed breakpoints —
 * the user cannot select a value in between.
 */
export const TEAM_PLAN_CREDIT_STOPS: readonly CreditStop[] =
  TEAM_TERMS.creditStops.map(({ usd, credits, discountPercentYearly }) => ({
    usd,
    credits,
    discountPercentYearly
  }))

/** Default stop per DES-197: the $700 stop. */
export const DEFAULT_TEAM_PLAN_STOP_INDEX = TEAM_TERMS.defaultCreditStopIndex

/**
 * Per-credit Team plan slug for a billing cadence (cloud catalog). The slug
 * encodes the cadence; `POST /api/billing/subscribe` reads `plan_slug` +
 * `team_credit_stop_id` and resolves all amounts server-side from the stop.
 */
export function getTeamPlanSlug(billingCycle: 'monthly' | 'yearly'): string {
  return billingCycle === 'yearly'
    ? 'team_per_credit_annual'
    : 'team_per_credit_monthly'
}
