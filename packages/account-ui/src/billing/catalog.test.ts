import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { CREDITS_PER_USD } from '@comfyorg/account-core/billing'

import {
  PLAN_CATALOG,
  TEAM_TERMS,
  TIER_CATALOG,
  creditBonusPercent,
  creditValueUsd,
  getStopDiscountedMonthlyUsd,
  mapApiTeamCreditStops,
  toCatalogTierKey
} from './catalog'

describe('TIER_CATALOG', () => {
  it.for([
    ['standard', 20, 16, 4220, 0, 2, 30, 383],
    ['creator', 35, 28, 8308, 12.5, 5, 60, 754],
    ['pro', 100, 80, 25320, 20, 10, 120, 2298]
  ] as const)(
    'carries the M1 terms for %s',
    ([key, monthly, yearly, credits, bonus, parallel, runtime, videos]) => {
      expect(TIER_CATALOG[key]).toMatchObject({
        monthly,
        yearly,
        credits,
        bonusPercent: bonus,
        maxParallelJobs: parallel,
        maxRuntimeMinutes: runtime,
        loraUploads: true,
        fastVideoEstimate: videos
      })
    }
  )

  it.for(Object.entries(TIER_CATALOG))(
    'grants %s its price plus its bonus, in credits',
    ([, tier]) => {
      expect(tier.creditValueUsd).toBeCloseTo(
        tier.monthly * (1 + tier.bonusPercent / 100),
        6
      )
      expect(tier.credits).toBe(
        Math.round(tier.creditValueUsd * CREDITS_PER_USD)
      )
      expect(creditBonusPercent(tier.monthly, tier.credits)).toBe(
        tier.bonusPercent
      )
      expect(creditValueUsd(tier.monthly, tier.credits)).toBe(
        tier.creditValueUsd
      )
    }
  )
})

describe('TEAM_TERMS', () => {
  it('shares 25 parallel jobs across the workspace, 5-hour jobs, no member cap', () => {
    expect(TEAM_TERMS).toMatchObject({
      maxParallelJobsPerWorkspace: 25,
      maxRuntimeMinutes: 300,
      loraUploads: true,
      maxMembers: null
    })
  })

  it.for([
    [200, 10, 46_420],
    [400, 12.5, 94_950],
    [700, 15, 169_855],
    [1_400, 17.5, 347_095],
    [2_500, 20, 633_000]
  ] as const)(
    'grants the $%i stop a %f% bonus',
    ([usd, bonusPercent, credits]) => {
      const stop = TEAM_TERMS.creditStops.find((s) => s.usd === usd)
      expect(stop).toMatchObject({ bonusPercent, credits })
      expect(creditBonusPercent(usd, credits)).toBe(bonusPercent)
      expect(stop?.creditValueUsd).toBe(creditValueUsd(usd, credits))
      expect(credits).toBe(
        Math.round(creditValueUsd(usd, credits) * CREDITS_PER_USD)
      )
    }
  )
})

describe('catalog.json', () => {
  it('serializes PLAN_CATALOG exactly', () => {
    const json: unknown = JSON.parse(
      readFileSync(resolve(__dirname, '../../catalog.json'), 'utf8')
    )
    expect(json).toEqual(PLAN_CATALOG)
  })
})

describe('creditBonusPercent', () => {
  it.for([
    [35, 8308, 12.5],
    [20, 4200, -0.5],
    [0, 100, 0]
  ] as const)('reads $%i for %i credits as %f%', ([usd, credits, expected]) => {
    expect(creditBonusPercent(usd, credits)).toBe(expected)
  })
})

describe('toCatalogTierKey', () => {
  it.for([
    ['STANDARD', 'standard'],
    ['CREATOR', 'creator'],
    ['PRO', 'pro'],
    ['TEAM', undefined],
    ['FOUNDERS_EDITION', undefined],
    ['constructor', undefined]
  ] as const)('maps %s to %s', ([tier, expected]) => {
    expect(toCatalogTierKey(tier)).toBe(expected)
  })
})

describe('mapApiTeamCreditStops', () => {
  it('derives usd, credits, discount and carries the backend id and charges', () => {
    const mapped = mapApiTeamCreditStops([
      {
        id: 'team_700',
        credits: 147_700,
        monthly: { price_cents: 66_500, period_charge_cents: 66_500 },
        yearly: {
          list_price_cents: 70_000,
          price_cents: 63_000,
          period_charge_cents: 756_001
        }
      }
    ])

    expect(mapped).toEqual([
      {
        id: 'team_700',
        usd: 700,
        credits: 147_700,
        discountPercentYearly: 10,
        priceUsd: { monthly: 665, yearly: 630 },
        periodChargeUsd: { monthly: 665, yearly: 7560.01 }
      }
    ])
  })

  it('returns a 0% discount when the list price is zero', () => {
    const mapped = mapApiTeamCreditStops([
      {
        id: 'team_free',
        credits: 0,
        monthly: { price_cents: 0, period_charge_cents: 0 },
        yearly: { list_price_cents: 0, price_cents: 0, period_charge_cents: 0 }
      }
    ])

    expect(mapped[0].discountPercentYearly).toBe(0)
  })
})

describe('getStopDiscountedMonthlyUsd', () => {
  it('applies the full yearly discount for the yearly cycle', () => {
    expect(
      getStopDiscountedMonthlyUsd(
        { usd: 700, discountPercentYearly: 10 },
        'yearly'
      )
    ).toBe(630)
  })

  it('halves the discount for the monthly cycle', () => {
    expect(
      getStopDiscountedMonthlyUsd(
        { usd: 700, discountPercentYearly: 10 },
        'monthly'
      )
    ).toBe(665)
  })

  it.for([
    ['monthly', 390],
    ['yearly', 378]
  ] as const)(
    'returns the served %s price when the rounded discount would misprice it',
    ([cycle, expected]) => {
      const [stop] = mapApiTeamCreditStops([
        {
          id: 'team_400',
          credits: 84_400,
          monthly: { price_cents: 39_000, period_charge_cents: 39_000 },
          yearly: {
            list_price_cents: 40_000,
            price_cents: 37_800,
            period_charge_cents: 453_600
          }
        }
      ])

      expect(getStopDiscountedMonthlyUsd(stop, cycle)).toBe(expected)
    }
  )

  it('reads the stop discount so backend-driven stops are honored', () => {
    expect(
      getStopDiscountedMonthlyUsd(
        { usd: 1000, discountPercentYearly: 25 },
        'yearly'
      )
    ).toBe(750)
  })
})
