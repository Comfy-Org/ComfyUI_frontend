import { CREDITS_PER_USD } from '@comfyorg/account-core/billing'

/** The terms of one self-serve tier, as every pricing surface shows them. */
export interface SelfServeTierTerms {
  /** List price in USD per month, billed monthly. */
  readonly monthly: number
  /** List price in USD per month, billed yearly. */
  readonly yearly: number
  /** Monthly grant in credits. */
  readonly credits: number
  /** Dollar value of the monthly grant, bonus included. */
  readonly creditValueUsd: number
  /** Credits granted beyond the monthly price, as a percent of it. */
  readonly bonusPercent: number
  /** Workflows that can run at once. */
  readonly maxParallelJobs: number
  /** Longest a single job may run, in minutes. */
  readonly maxRuntimeMinutes: number
  /** Whether the plan can upload LoRAs and import models. */
  readonly loraUploads: boolean
  /** Members a workspace on this tier may hold. */
  readonly maxMembers: number
  /** Fast-run 5s Wan 2.2 image-to-video clips the monthly grant buys. */
  readonly fastVideoEstimate: number
}

/**
 * The self-serve tiers' terms. The cloud app's pricing surfaces and both
 * checkout hosts read this one table, so a plan cannot price, grant or limit
 * differently between the app and billing-web.
 */
export const TIER_CATALOG = {
  standard: {
    monthly: 20,
    yearly: 16,
    credits: 4220,
    creditValueUsd: 20,
    bonusPercent: 0,
    maxParallelJobs: 2,
    maxRuntimeMinutes: 30,
    loraUploads: true,
    maxMembers: 1,
    fastVideoEstimate: 383
  },
  creator: {
    monthly: 35,
    yearly: 28,
    credits: 8308,
    creditValueUsd: 39.375,
    bonusPercent: 12.5,
    maxParallelJobs: 5,
    maxRuntimeMinutes: 60,
    loraUploads: true,
    maxMembers: 5,
    fastVideoEstimate: 754
  },
  pro: {
    monthly: 100,
    yearly: 80,
    credits: 25320,
    creditValueUsd: 120,
    bonusPercent: 20,
    maxParallelJobs: 10,
    maxRuntimeMinutes: 120,
    loraUploads: true,
    maxMembers: 20,
    fastVideoEstimate: 2298
  }
} as const satisfies Record<string, SelfServeTierTerms>

/** The Free plan's limits; its credit grant is served by remote config. */
export const FREE_TIER_TERMS = {
  monthly: 0,
  yearly: 0,
  maxParallelJobs: 1,
  maxRuntimeMinutes: 10,
  loraUploads: false,
  maxMembers: 1
} as const

/** One Team credit stop: list price, yearly discount, bonus and grant. */
export interface TeamCreditStopTerms {
  /** Monthly list price in USD. */
  readonly usd: number
  /** The yearly discount as a whole percent; monthly billing halves it. */
  readonly discountPercentYearly: number
  readonly bonusPercent: number
  readonly creditValueUsd: number
  readonly credits: number
}

/**
 * The Team plan's terms. Members are unlimited and share the workspace's
 * parallel jobs; the stops are the fallback when the server serves none.
 */
export const TEAM_TERMS = {
  maxParallelJobsPerWorkspace: 25,
  maxRuntimeMinutes: 300,
  loraUploads: true,
  maxMembers: null,
  defaultCreditStopIndex: 2,
  creditStops: [
    {
      usd: 200,
      discountPercentYearly: 0,
      bonusPercent: 10,
      creditValueUsd: 220,
      credits: 46_420
    },
    {
      usd: 400,
      discountPercentYearly: 5,
      bonusPercent: 12.5,
      creditValueUsd: 450,
      credits: 94_950
    },
    {
      usd: 700,
      discountPercentYearly: 10,
      bonusPercent: 15,
      creditValueUsd: 805,
      credits: 169_855
    },
    {
      usd: 1_400,
      discountPercentYearly: 15,
      bonusPercent: 17.5,
      creditValueUsd: 1645,
      credits: 347_095
    },
    {
      usd: 2_500,
      discountPercentYearly: 20,
      bonusPercent: 20,
      creditValueUsd: 3000,
      credits: 633_000
    }
  ]
} as const satisfies {
  maxParallelJobsPerWorkspace: number
  maxRuntimeMinutes: number
  loraUploads: boolean
  maxMembers: null
  defaultCreditStopIndex: number
  creditStops: readonly TeamCreditStopTerms[]
}

/**
 * Every plan term in one object. `catalog.json` at the package root is this
 * object serialized, for consumers that cannot import TypeScript.
 */
export const PLAN_CATALOG = {
  creditsPerUsd: CREDITS_PER_USD,
  free: FREE_TIER_TERMS,
  tiers: TIER_CATALOG,
  team: TEAM_TERMS
} as const

/**
 * The bonus a grant carries over its list price, as a percent rounded to a
 * tenth, so a served grant reads the same as the catalog's.
 */
export function creditBonusPercent(listUsd: number, credits: number): number {
  if (listUsd <= 0) return 0
  return Math.round((credits / CREDITS_PER_USD / listUsd - 1) * 1000) / 10
}

/** The dollar value of a grant: its list price plus its bonus. */
export function creditValueUsd(listUsd: number, credits: number): number {
  const tenthsOfACent =
    listUsd * (100 + creditBonusPercent(listUsd, credits)) * 10
  return Math.round(tenthsOfACent) / 1000
}

export type CatalogTierKey = keyof typeof TIER_CATALOG

/** The catalog key for a server tier (`'CREATOR'`), if it is a self-serve one. */
export function toCatalogTierKey(tier: string): CatalogTierKey | undefined {
  const key = tier.toLowerCase()
  return Object.hasOwn(TIER_CATALOG, key) ? (key as CatalogTierKey) : undefined
}

/** A team credit stop's list price and grant, as the pricing table shows it. */
export interface TeamCreditStopPrice {
  readonly id: string
  /** Monthly list price in USD, before the yearly-commitment discount. */
  readonly usd: number
  readonly credits: number
  /** The yearly discount as a whole percent; monthly billing halves it. */
  readonly discountPercentYearly: number
  /** The served discounted price per month of each cycle, in USD. */
  readonly priceUsd: {
    readonly monthly: number
    readonly yearly: number
  }
  /** What the server bills for one period of each cycle, in USD. */
  readonly periodChargeUsd: {
    readonly monthly: number
    readonly yearly: number
  }
}

/**
 * Reads the server's `team_credit_stops`: the yearly list price is the
 * monthly list price, and the discount is the struck vs charged yearly price.
 */
export function mapApiTeamCreditStops(
  stops: readonly {
    id: string
    credits: number
    monthly: { price_cents: number; period_charge_cents: number }
    yearly: {
      list_price_cents: number
      price_cents: number
      period_charge_cents: number
    }
  }[]
): TeamCreditStopPrice[] {
  return stops.map((stop) => {
    const listCents = stop.yearly.list_price_cents
    const discountPercentYearly =
      listCents > 0
        ? Math.round(((listCents - stop.yearly.price_cents) / listCents) * 100)
        : 0
    return {
      id: stop.id,
      usd: Math.round(listCents / 100),
      credits: stop.credits,
      discountPercentYearly,
      priceUsd: {
        monthly: stop.monthly.price_cents / 100,
        yearly: stop.yearly.price_cents / 100
      },
      periodChargeUsd: {
        monthly: stop.monthly.period_charge_cents / 100,
        yearly: stop.yearly.period_charge_cents / 100
      }
    }
  })
}

/**
 * The discounted monthly price of a credit stop for a billing cycle: the
 * served price when the stop has one, else the list price less its discount.
 */
export function getStopDiscountedMonthlyUsd(
  stop: Pick<TeamCreditStopPrice, 'usd' | 'discountPercentYearly'> &
    Partial<Pick<TeamCreditStopPrice, 'priceUsd'>>,
  cycle: 'monthly' | 'yearly'
): number {
  if (stop.priceUsd) return stop.priceUsd[cycle]
  const percent =
    cycle === 'monthly'
      ? stop.discountPercentYearly / 2
      : stop.discountPercentYearly
  return Math.round(stop.usd * (1 - percent / 100))
}
