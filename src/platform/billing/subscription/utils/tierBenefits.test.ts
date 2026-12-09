import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getCommonTierBenefits } from '@/platform/billing/subscription/utils/tierBenefits'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

const translate = (key: string, params?: Record<string, unknown>) =>
  params ? `t:${key}:${JSON.stringify(params)}` : `t:${key}`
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

  it.for([
    ['free', 't:subscription.duration.minutes:{"count":10}', 'n:1'],
    ['standard', 't:subscription.duration.minutes:{"count":30}', 'n:2'],
    ['creator', 't:subscription.duration.hours:{"count":1}', 'n:5'],
    ['pro', 't:subscription.duration.hours:{"count":2}', 'n:10'],
    ['founder', 't:subscription.duration.minutes:{"count":30}', 'n:1']
  ] as const)(
    'reads the %s runtime and parallel jobs from the plan catalog',
    ([tier, runtime, parallelJobs]) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)

      expect(benefits).toContainEqual({
        key: 'maxDuration',
        type: 'metric',
        value: runtime,
        label: 't:subscription.maxDurationLabel'
      })
      expect(benefits).toContainEqual({
        key: 'parallelJobs',
        type: 'metric',
        value: parallelJobs,
        label: 't:subscription.parallelJobsLabel'
      })
    }
  )

  it.for([
    ['free', false],
    ['standard', true],
    ['pro', true]
  ] as const)('leads %s with unlimited slow runs: %s', ([tier, expected]) => {
    const [first] = getCommonTierBenefits(tier, translate, formatNumber)
    expect(first.key === 'unlimitedSlowRuns').toBe(expected)
  })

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

  it.for(['standard', 'creator', 'pro'] as const)(
    'includes customLoRAs for %s tier',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      expect(benefits.some((b) => b.key === 'customLoRAs')).toBe(true)
    }
  )

  it.for(['free', 'founder'] as const)(
    'omits customLoRAs for %s tier',
    (tier) => {
      const benefits = getCommonTierBenefits(tier, translate, formatNumber)
      expect(benefits.some((b) => b.key === 'customLoRAs')).toBe(false)
    }
  )

  it('forwards translation params via the provided helpers', () => {
    const tSpy = vi.fn(translate)
    const nSpy = vi.fn((value: number) => String(value))

    getCommonTierBenefits('free', tSpy, nSpy)

    expect(nSpy).toHaveBeenCalledWith(120)
    expect(tSpy).toHaveBeenCalledWith('subscription.monthlyCreditsLabel')
    expect(tSpy).toHaveBeenCalledWith('subscription.duration.minutes', {
      count: 10
    })
  })
})
