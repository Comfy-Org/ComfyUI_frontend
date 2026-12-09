import {
  getTierCredits,
  getTierFeatures
} from '@/platform/billing/subscription/constants/tierPricing'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'
import { formatMaxRuntime } from '@/platform/billing/subscription/utils/planTerms'

type BenefitType = 'metric' | 'feature'

export interface TierBenefit {
  key: string
  type: BenefitType
  label: string
  value?: string
}

export function getCommonTierBenefits(
  key: TierKey,
  t: (key: string, params?: Record<string, unknown>) => string,
  n: (value: number) => string
): TierBenefit[] {
  const benefits: TierBenefit[] = []
  const isFree = key === 'free'
  const features = getTierFeatures(key)

  if (isFree) {
    const credits = getTierCredits(key)
    if (credits) {
      benefits.push({
        key: 'monthlyCredits',
        type: 'metric',
        value: n(credits),
        label: t('subscription.monthlyCreditsLabel')
      })
    }
  } else {
    benefits.push({
      key: 'unlimitedSlowRuns',
      type: 'feature',
      label: t('subscription.planTerms.unlimitedSlowRuns')
    })
  }

  benefits.push(
    {
      key: 'maxDuration',
      type: 'metric',
      value: formatMaxRuntime(features.maxRuntimeMinutes, t),
      label: t('subscription.maxDurationLabel')
    },
    {
      key: 'parallelJobs',
      type: 'metric',
      value: n(features.maxParallelJobs),
      label: t('subscription.parallelJobsLabel')
    },
    {
      key: 'gpu',
      type: 'feature',
      label: t('subscription.gpuLabel')
    }
  )

  if (!isFree) {
    benefits.push({
      key: 'addCredits',
      type: 'feature',
      label: t('subscription.addCreditsLabel')
    })
  }

  if (features.customLoRAs) {
    benefits.push({
      key: 'customLoRAs',
      type: 'feature',
      label: t('subscription.customLoRAsLabel')
    })
  }

  return benefits
}
