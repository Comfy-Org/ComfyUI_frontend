import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import {
  toTierKey,
  getTierPrice,
} from '@/platform/billing/subscription/constants/tierPricing'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'
import { formatUsdCents } from '@/utils/numberUtil'

const UNSUBSCRIBED_WORKSPACE_TIER: TierKey = 'free'
const UNMAPPED_TIER_PRICED_PER_MEMBER_AS: TierKey = 'standard'

export function useWorkspacePlanPricing() {
  const { t, locale } = useI18n()
  const { subscription, teamCreditStops, currentTeamCreditStop, isTeamPlan } =
    useBillingContext()

  const isYearly = computed(() => subscription.value?.duration === 'ANNUAL')

  const tierKey = computed<TierKey>(() => {
    const tier = subscription.value?.tier
    if (!tier) return UNSUBSCRIBED_WORKSPACE_TIER
    return toTierKey(tier) ?? UNMAPPED_TIER_PRICED_PER_MEMBER_AS
  })

  const isPriceCycleUnknown = computed(
    () =>
      !subscription.value?.duration &&
      tierKey.value !== 'free' &&
      tierKey.value !== 'founder',
  )

  const subscribedStop = computed(() => {
    if (!isTeamPlan.value) return null
    const id = currentTeamCreditStop.value?.id
    const stops = teamCreditStops.value?.stops
    if (!id || !stops) return null
    return stops.find((stop) => stop.id === id) ?? null
  })

  const hasStaleCreditStop = computed(
    () =>
      !!currentTeamCreditStop.value &&
      !!teamCreditStops.value &&
      subscribedStop.value === null,
  )

  const teamMonthlyCostCents = computed(() => {
    const stop = subscribedStop.value
    if (!stop) return null
    return isYearly.value ? stop.yearly.price_cents : stop.monthly.price_cents
  })

  const displayPrice = computed(() => {
    const cents =
      teamMonthlyCostCents.value ??
      getTierPrice(tierKey.value, isYearly.value) * 100
    return formatUsdCents(locale.value, cents)
  })

  const priceUnitLabel = computed(() =>
    teamMonthlyCostCents.value !== null || !isTeamPlan.value
      ? t('subscription.usdPerMonth')
      : t('subscription.usdPerMonthPerMember'),
  )

  watch(hasStaleCreditStop, (isStale) => {
    if (isStale) {
      console.warn(
        `Subscribed credit stop "${currentTeamCreditStop.value?.id}" not found in the resolved ladder; falling back to per-member pricing.`,
      )
    }
  })

  return {
    isPriceCycleUnknown,
    displayPrice,
    priceUnitLabel,
  }
}
