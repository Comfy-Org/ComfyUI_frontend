import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import {
  toTierKey,
  getTierPrice,
} from '@/platform/billing/subscription/constants/tierPricing'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'
import { formatUsdCents } from '@/utils/numberUtil'

/**
 * Resolves the price shown in the Plan & Credits header into a ready-to-render
 * string + unit label.
 *
 * Team pricing comes from the subscribed credit stop's per-month price (the
 * cycle `price_cents` is the authoritative recurring charge; `stop_usd` only
 * names the ladder rung). Both monthly and yearly stops are per-month figures.
 * When the subscribed stop id is absent from the resolved ladder the facade is
 * stale, so pricing warns and falls back to the per-member tier price rather
 * than silently mispricing an active plan.
 */
export function useWorkspacePlanPricing() {
  const { t, locale } = useI18n()
  const { subscription, teamCreditStops, currentTeamCreditStop, isTeamPlan } =
    useBillingContext()

  const isYearly = computed(() => subscription.value?.duration === 'ANNUAL')

  // No subscription tier means an unsubscribed (Free) workspace; a present but
  // unmapped tier falls back to the per-member standard price.
  const tierKey = computed<TierKey>(() => {
    const tier = subscription.value?.tier
    if (!tier) return 'free'
    return toTierKey(tier) ?? 'standard'
  })

  // A paid plan with no reported duration has no knowable per-month price.
  // Free and Founders Edition prices do not depend on the cycle.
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
