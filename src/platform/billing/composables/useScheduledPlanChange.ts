import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  formatSubscriptionDate,
  resolveSubscriptionTierKey,
} from '@/platform/billing/components/subscriptionPanelWorkspace.logic'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import {
  isEnterprisePlanSlug,
  isUnknownTier,
} from '@/platform/billing/subscription/constants/tierPricing'

export function useScheduledPlanChange() {
  const { t, locale } = useI18n()
  const { subscription, plans } = useBillingContext()

  const scheduledChange = computed(
    () => subscription.value?.scheduledChange ?? null,
  )

  const formattedDate = computed(() =>
    formatSubscriptionDate(scheduledChange.value?.effective_at, locale.value),
  )

  const planName = computed(() => {
    const slug = scheduledChange.value?.plan_slug
    if (isEnterprisePlanSlug(slug)) {
      return t('subscription.tiers.enterprise.name')
    }

    const plan = plans.value.find(({ slug: planSlug }) => planSlug === slug)
    if (!plan) return ''
    if (plan.tier === 'ENTERPRISE') {
      return t('subscription.tiers.enterprise.name')
    }
    if (plan.slug.startsWith('team')) {
      return t('subscription.teamPlanName')
    }
    if (isUnknownTier(plan.tier)) {
      return t('subscription.unknownTierName')
    }
    return t(`subscription.tiers.${resolveSubscriptionTierKey(plan.tier)}.name`)
  })

  const planNameWithPeriod = computed(() => {
    const target = plans.value.find(
      ({ slug }) => slug === scheduledChange.value?.plan_slug,
    )
    const current = subscription.value
    const changesOnlyPeriod =
      target !== undefined &&
      Boolean(planName.value) &&
      target.tier === current?.tier &&
      target.duration !== current.duration
    return changesOnlyPeriod
      ? t(`subscription.planWithPeriod.${target.duration.toLowerCase()}`, {
          plan: planName.value,
        })
      : planName.value
  })

  const isDisplayable = computed(
    () => Boolean(planName.value) && Boolean(formattedDate.value),
  )

  return {
    scheduledChange,
    planName,
    planNameWithPeriod,
    formattedDate,
    isDisplayable,
  }
}
