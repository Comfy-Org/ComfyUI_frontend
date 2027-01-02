import { deriveBillingStatusBanner } from '@comfyorg/account-core/billing'
import type {
  BillingStatusBannerAudience,
  BillingStatusBannerFacts,
  BillingStatusBannerKind,
  EnterpriseEndingNotice,
} from '@comfyorg/account-core/billing'
import { createSharedComposable, useTimestamp } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { isTopUpDeniedPastDue } from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { usePlanEnded } from '@/platform/billing/composables/usePlanEnded'
import { hasEndingNoticeStarted } from '@/platform/billing/subscription/constants/tierPricing'
import { isCloud } from '@/platform/distribution/types'

function toBannerAudience(
  served: 'none' | BillingStatusBannerAudience | null,
): BillingStatusBannerAudience | null {
  return served === 'none' ? null : served
}

function toEnterpriseEndingNotice(
  startsAt: string | null,
  now: number,
): EnterpriseEndingNotice | null {
  if (!startsAt) return null
  return hasEndingNoticeStarted(startsAt, now) ? 'started' : 'scheduled'
}

function readSubscriptionInputs(
  subscription: SubscriptionInfo | null,
): Pick<
  BillingStatusBannerFacts,
  'isLoaded' | 'hasFunds' | 'isCancelled' | 'endDate' | 'hasScheduledChange'
> {
  return {
    isLoaded: subscription !== null,
    hasFunds: subscription?.hasFunds ?? null,
    isCancelled: subscription?.isCancelled ?? false,
    endDate: subscription?.endDate ?? null,
    hasScheduledChange: subscription?.scheduledChange != null,
  }
}

function useBillingBannerInternal() {
  const {
    canAccessSubscriptionFeatures,
    subscription,
    billingStatus,
    subscriptionState,
  } = useBillingContext()
  const { permissions } = useBillingUI()
  const { flags } = useFeatureFlags()
  const {
    topUpDenial,
    runDeniedPaymentPastDue,
    billingNoticeAudience,
    endingNoticeStartsAt,
  } = useBillingCapabilities()

  const { isPlanEnded, isPlanTerminal } = usePlanEnded()
  const planEndedDismissed = ref(false)
  const outOfCreditsDismissed = ref(false)
  const planChangeDismissed = ref(false)

  const now = useTimestamp({ interval: 60_000 })

  const enterpriseEndingNotice = computed<EnterpriseEndingNotice | null>(() =>
    toEnterpriseEndingNotice(endingNoticeStartsAt.value, now.value),
  )

  const bannerInputs = computed<BillingStatusBannerFacts>(() => ({
    billingControlEnabled: flags.billingControlEnabled,
    audience: toBannerAudience(billingNoticeAudience.value),
    enterpriseEndingNotice: enterpriseEndingNotice.value,
    billingStatus: billingStatus.value,
    canAccessSubscriptionFeatures: canAccessSubscriptionFeatures.value,
    canManage: permissions.value.canManageSubscription,
    isPlanEnded: isPlanEnded.value,
    isPlanTerminal: isPlanTerminal.value,
    planEndedDismissed: planEndedDismissed.value,
    outOfCreditsDismissed: outOfCreditsDismissed.value,
    planChangeDismissed: planChangeDismissed.value,
    topUpDeniedPastDue: isTopUpDeniedPastDue(topUpDenial.value),
    runDeniedPastDue: runDeniedPaymentPastDue.value,
    unifiedBillingSettingsEnabled: flags.unifiedBillingSettingsEnabled,
    isActive: subscription.value?.isActive === true,
    subscriptionState: subscriptionState.value,
    ...readSubscriptionInputs(subscription.value),
  }))

  const kind = computed<BillingStatusBannerKind | null>(() =>
    isCloud ? deriveBillingStatusBanner(bannerInputs.value) : null,
  )
  const lifecycleKind = computed<BillingStatusBannerKind | null>(() =>
    isCloud
      ? deriveBillingStatusBanner({
          ...bannerInputs.value,
          hasFunds: true,
          topUpDeniedPastDue: false,
          runDeniedPastDue: false,
          planEndedDismissed: false,
          planChangeDismissed: false,
        })
      : null,
  )
  const audience = computed(() => bannerInputs.value.audience)

  const hasExhaustedFunds = computed(
    () => subscription.value?.hasFunds === false,
  )
  watch(hasExhaustedFunds, (exhausted) => {
    if (!exhausted) outOfCreditsDismissed.value = false
  })

  function dismiss() {
    if (kind.value === 'planEnded') planEndedDismissed.value = true
    if (kind.value === 'outOfCredits') outOfCreditsDismissed.value = true
    if (kind.value === 'planChange') planChangeDismissed.value = true
  }

  return { kind, lifecycleKind, audience, dismiss }
}

export const useBillingBanner = createSharedComposable(useBillingBannerInternal)
