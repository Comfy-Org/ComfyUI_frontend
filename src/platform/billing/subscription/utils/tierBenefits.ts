import {
  getTierCredits,
  getTierFeatures
} from '@/platform/billing/subscription/constants/tierPricing'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'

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
  }

  benefits.push({
    key: 'maxDuration',
    type: 'metric',
    value: t(`subscription.maxDuration.${key}`),
    label: t('subscription.maxDurationLabel')
  })

  benefits.push({
    key: 'gpu',
    type: 'feature',
    label: t('subscription.gpuLabel')
  })

  if (!isFree) {
    benefits.push({
      key: 'addCredits',
      type: 'feature',
      label: t('subscription.addCreditsLabel')
    })
  }

  const { customLoRAs, maxParallelJobs } = getTierFeatures(key)

  if (customLoRAs) {
    benefits.push({
      key: 'customLoRAs',
      type: 'feature',
      label: t('subscription.customLoRAsLabel')
    })
  }

  if (maxParallelJobs > 1) {
    benefits.push({
      key: 'parallelGenerations',
      type: 'feature',
      label: t('subscription.parallelGenerations', { count: maxParallelJobs })
    })
  }

  return benefits
}
