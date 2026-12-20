export const TIER_CATALOG = {
  standard: { monthly: 20, yearly: 16, credits: 4200 },
  creator: { monthly: 35, yearly: 28, credits: 7400 },
  pro: { monthly: 100, yearly: 80, credits: 21100 },
} as const satisfies Record<
  string,
  { monthly: number; yearly: number; credits: number }
>

export type CatalogTierKey = keyof typeof TIER_CATALOG

export function toCatalogTierKey(tier: string): CatalogTierKey | undefined {
  const key = tier.toLowerCase()
  return Object.hasOwn(TIER_CATALOG, key) ? (key as CatalogTierKey) : undefined
}

export interface TeamCreditStopPrice {
  readonly id: string
  readonly usd: number
  readonly credits: number
  readonly discountPercentYearly: number
  readonly priceUsd: {
    readonly monthly: number
    readonly yearly: number
  }
  readonly periodChargeUsd: {
    readonly monthly: number
    readonly yearly: number
  }
}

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
  }[],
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
        yearly: stop.yearly.price_cents / 100,
      },
      periodChargeUsd: {
        monthly: stop.monthly.period_charge_cents / 100,
        yearly: stop.yearly.period_charge_cents / 100,
      },
    }
  })
}

export function getStopDiscountedMonthlyUsd(
  stop: Pick<TeamCreditStopPrice, 'usd' | 'discountPercentYearly'> &
    Partial<Pick<TeamCreditStopPrice, 'priceUsd'>>,
  cycle: 'monthly' | 'yearly',
): number {
  if (stop.priceUsd) return stop.priceUsd[cycle]
  const percent =
    cycle === 'monthly'
      ? stop.discountPercentYearly / 2
      : stop.discountPercentYearly
  return Math.round(stop.usd * (1 - percent / 100))
}
