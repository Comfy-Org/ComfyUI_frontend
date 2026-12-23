import type { BillingContext } from '@/platform/billing/composables/types'

type Plan = BillingContext['plans']['value'][number]
type PersonalTier = 'STANDARD' | 'CREATOR' | 'PRO'

const MONTHLY_CENTS: Record<PersonalTier, [monthly: number, yearly: number]> = {
  STANDARD: [2000, 1600],
  CREATOR: [3500, 2800],
  PRO: [10_000, 8000],
}

function plan(
  tier: PersonalTier,
  duration: Plan['duration'],
  priceCents: number,
  current: string | undefined,
): Plan {
  const isCurrent = tier === current
  return {
    slug: `${tier.toLowerCase()}-${duration.toLowerCase()}`,
    tier,
    duration,
    action: isCurrent ? 'none' : current ? 'change' : 'subscribe',
    availability: { available: !isCurrent },
    denied_reason: isCurrent ? 'same_plan' : undefined,
    price_cents: priceCents,
    credits_cents: 0,
    max_seats: 1,
    seat_summary: {
      seat_count: 1,
      total_cost_cents: priceCents,
      total_credits_cents: 0,
    },
  }
}

/** The personal plans on sale, seen from someone on the `current` tier. */
export function personalPlans(current?: string): Plan[] {
  return (Object.keys(MONTHLY_CENTS) as PersonalTier[]).flatMap((tier) => {
    const [monthly, yearly] = MONTHLY_CENTS[tier]
    return [
      plan(tier, 'MONTHLY', monthly, current),
      plan(tier, 'ANNUAL', yearly * 12, current),
    ]
  })
}
