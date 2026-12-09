import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getCommonTierBenefits } from '@/platform/billing/subscription/utils/tierBenefits'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

const translate = (key: string) => `t:${key}`
const formatNumber = (value: number) => `n:${value}`

describe('getCommonTierBenefits', () => {
  beforeEach(() => {
    useRemoteConfigStore().acceptConfig({ free_tier_credits: 120 }, false)
  })

  it('includes monthlyCredits only for the free tier when credits are configured', () => {
    const freeBenefits = getCommonTierBenefits('free', translate, formatNumber)

    const monthlyCredits = freeBenefits.find((b) => b.key === 'monthlyCredits')
    expect(monthlyCredits).toEqual({
      key: 'monthlyCredits',
      type: 'metric',
      value: 'n:120',
      label: 't:subscription.monthlyCreditsLabel'
    })

    const paidBenefits = getCommonTierBenefits(
      'standard',
      translate,
      formatNumber
    )
    expect(paidBenefits.some((b) => b.key === 'monthlyCredits')).toBe(false)
  })

  it('omits monthlyCredits for free tier when remoteConfig has no credits', () => {
    useRemoteConfigStore().acceptConfig({}, false)

    const benefits = getCommonTierBenefits('free', translate, formatNumber)

    expect(benefits.some((b) => b.key === 'monthlyCredits')).toBe(false)
  })

  it.for(['free', 'standard', 'creator', 'pro', 'founder'] as const)(
    'includes a tier-scoped maxDuration metric for %s',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      const maxDuration = benefits.find((b) => b.key === 'maxDuration')

      expect(maxDuration).toEqual({
        key: 'maxDuration',
        type: 'metric',
        value: `t:subscription.maxDuration.${tier}`,
        label: 't:subscription.maxDurationLabel'
      })
    }
  )

  it('always includes the gpu feature benefit', () => {
    const benefits = getCommonTierBenefits('creator', translate, formatNumber)

    expect(benefits).toContainEqual({
      key: 'gpu',
      type: 'feature',
      label: 't:subscription.gpuLabel'
    })
  })

  it.for(['standard', 'creator', 'pro', 'founder'] as const)(
    'adds the addCredits benefit for %s tier',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      expect(benefits.some((b) => b.key === 'addCredits')).toBe(true)
    }
  )

  it('omits the addCredits benefit for the free tier', () => {
    const freeBenefits = getCommonTierBenefits('free', translate, formatNumber)
    expect(freeBenefits.some((b) => b.key === 'addCredits')).toBe(false)
  })

  it.for(['creator', 'pro'] as const)(
    'includes customLoRAs for %s tier',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      expect(benefits.some((b) => b.key === 'customLoRAs')).toBe(true)
    }
  )

  it.for(['free', 'standard', 'founder'] as const)(
    'omits customLoRAs for %s tier',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      expect(benefits.some((b) => b.key === 'customLoRAs')).toBe(false)
    }
  )

  it.for([
    { tier: 'free', count: null },
    { tier: 'standard', count: null },
    { tier: 'creator', count: 3 },
    { tier: 'pro', count: 5 },
    { tier: 'founder', count: null }
  ] as const)(
    'lists $count parallel generations for the $tier tier',
    ({ tier, count }) => {
      const benefits = getCommonTierBenefits(
        tier,
        (key, params) => `t:${key}:${params?.count ?? ''}`,
        formatNumber
      )
      const parallel = benefits.find((b) => b.key === 'parallelGenerations')

      expect(parallel?.label).toBe(
        count === null
          ? undefined
          : `t:subscription.parallelGenerations:${count}`
      )
    }
  )

  it('forwards translation params via the provided helpers', () => {
    const tSpy = vi.fn((key: string) => key)
    const nSpy = vi.fn((value: number) => String(value))

    getCommonTierBenefits('free', tSpy, nSpy)

    expect(nSpy).toHaveBeenCalledWith(120)
    expect(tSpy).toHaveBeenCalledWith('subscription.monthlyCreditsLabel')
    expect(tSpy).toHaveBeenCalledWith('subscription.maxDuration.free')
  })
})
