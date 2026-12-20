import {
  deriveLocalCreditBanner,
  isMemberTopUpDenial,
} from '@comfyorg/account-core/billing'
import type {
  BillingBannerAction,
  BillingBannerCopy,
  BillingBannerView,
} from '@comfyorg/account-ui/billing'
import { computed, ref, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTelemetry } from '@comfyorg/telemetry'

import {
  centsToCredits,
  formatCreditsFromCents,
} from '@/base/credits/comfyCredits'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { billingAddressEditorWorkspaceId } from '@/platform/billing/billingAddress/billingAddressEditor'
import { useAutoTopUpBannerKind } from '@/platform/billing/composables/useAutoTopUpBannerKind'
import { useAutoTopUpTaxFacts } from '@/platform/billing/composables/useAutoTopUpTaxFacts'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useLongDate } from '@/platform/billing/composables/useLongDate'
import {
  isTopUpDeniedPastDue,
  usePaymentRecoveryDialog,
} from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { usePlatformBillingLink } from '@/platform/billing/composables/usePlatformHandoff'
import { formatUsdCents } from '@/utils/numberUtil'
import { platformAutoTopUpPath } from '@/platform/billing/platformAutoTopUpPath'
import { isCloud } from '@/platform/distribution/types'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

type CreditAction = 'addCredits' | 'updatePayment' | null

const bs = 'workspacePanel.billingStatus'

function cloudBillingSettingsUrl(workspaceId: string): string {
  const url = new URL('/', window.location.origin)
  url.searchParams.set('settings', 'plan-credits')
  url.searchParams.set('workspace', workspaceId)
  return url.href
}

/** The Billing tab's credit or auto top-up banner, its copy and its handlers. */
export function useCreditBanner(suppressed: MaybeRefOrGetter<boolean>) {
  const billing = useBillingContext()
  const { flags } = useFeatureFlags()
  const { workspaceType } = useBillingUI()
  const {
    canTopUp,
    topUpDenial,
    hasResolvedCapabilities,
    canManageBilling,
    runDeniedPaymentPastDue,
  } = useBillingCapabilities()
  const { showTopUpCreditsDialog } = useBillingDialogs()
  const { updatePayment, reportShownWhile, isUpdatingPayment } =
    usePaymentRecoveryDialog()
  const { t, locale } = useI18n()
  const { longDate } = useLongDate()

  const outOfCreditsDismissed = ref(false)
  const lowCreditsDismissed = ref(false)

  const { subscription, subscriptionState, balance, isTeamPlan } = billing

  const autoTopUp = useAutoTopUpBannerKind()
  const { skippedReload } = useAutoTopUpTaxFacts()
  const { href, open } = usePlatformBillingLink('/profile/billing', {
    target: 'auto_top_up',
    action: 'update_payment',
  })
  const limitLink = usePlatformBillingLink(platformAutoTopUpPath('manage'), {
    target: 'auto_top_up',
    action: 'manage',
  })
  const workspace = useWorkspaceIdentity()

  const kind = computed(() => {
    if (toValue(suppressed)) return null
    if (isCloud && autoTopUp.value) return autoTopUp.value
    if (!autoTopUp.value && skippedReload.value) return 'autoTopUpSkipped'
    return deriveLocalCreditBanner({
      autoTopUp: autoTopUp.value,
      unifiedBillingSettingsEnabled: flags.unifiedBillingSettingsEnabled,
      isCloud,
      isActive: subscription.value?.isActive === true,
      subscriptionState: subscriptionState.value,
      hasFunds: subscription.value?.hasFunds ?? null,
      lowBalance: balance.value?.lowBalance,
      outOfCreditsDismissed: outOfCreditsDismissed.value,
      lowCreditsDismissed: lowCreditsDismissed.value,
    })
  })

  watch(
    () => subscription.value?.hasFunds === false,
    (exhausted) => {
      if (!exhausted) outOfCreditsDismissed.value = false
    },
  )

  watch(
    () => balance.value?.lowBalance === true,
    (low) => {
      if (!low) lowCreditsDismissed.value = false
    },
  )

  const availableCents = computed(() => {
    const current = balance.value
    if (!current) return null
    return current.effectiveBalanceMicros ?? current.amountMicros
  })

  watch(availableCents, (cents, previous) => {
    if (previous != null && cents !== previous)
      lowCreditsDismissed.value = false
  })

  const audience = computed(() => (isTeamPlan.value ? 'team' : 'personal'))

  const refillDate = computed(() => longDate(billing.nextCreditRefillAt.value))

  function datedBody(key: string, noDateKey: string): string {
    return refillDate.value ? t(key, { date: refillDate.value }) : t(noDateKey)
  }

  function pastDueBodyKey(): string {
    if (audience.value === 'personal') {
      return `${bs}.outOfCredits.pastDuePersonalBody`
    }
    return canManageBilling.value
      ? `${bs}.outOfCredits.pastDueBody`
      : `${bs}.outOfCredits.pastDueMemberBody`
  }

  function creditView(
    kindKey: 'outOfCredits' | 'lowCredits',
    body: string,
    action: CreditAction,
  ): BillingBannerView {
    return {
      kind: 'credit',
      title: t(`${bs}.${kindKey}.title`),
      body,
      action,
      dismissKey: kindKey,
    }
  }

  function refusedOutOfCreditsBody(): string {
    const denial = topUpDenial.value
    if (isMemberTopUpDenial(denial)) {
      return datedBody(
        `${bs}.outOfCredits.memberBody`,
        `${bs}.outOfCredits.memberBodyNoDate`,
      )
    }
    if (denial === 'topup_purchases_paused') {
      return audience.value === 'personal'
        ? datedBody(
            `${bs}.outOfCredits.pausedPersonalBody`,
            `${bs}.outOfCredits.pausedPersonalBodyNoDate`,
          )
        : datedBody(
            `${bs}.outOfCredits.pausedBody`,
            `${bs}.outOfCredits.pausedBodyNoDate`,
          )
    }
    return t(
      audience.value === 'personal'
        ? `${bs}.outOfCredits.refusedPersonalBody`
        : `${bs}.outOfCredits.refusedBody`,
    )
  }

  const pastDue = computed(
    () =>
      runDeniedPaymentPastDue.value || isTopUpDeniedPastDue(topUpDenial.value),
  )

  function outOfCreditsView(): BillingBannerView | null {
    if (pastDue.value) {
      return creditView(
        'outOfCredits',
        t(pastDueBodyKey()),
        canManageBilling.value ? 'updatePayment' : null,
      )
    }
    if (canTopUp.value) {
      const personal = audience.value === 'personal'
      return creditView(
        'outOfCredits',
        datedBody(
          personal
            ? `${bs}.outOfCredits.personalBody`
            : `${bs}.outOfCredits.body`,
          personal
            ? `${bs}.outOfCredits.personalBodyNoDate`
            : `${bs}.outOfCredits.bodyNoDate`,
        ),
        'addCredits',
      )
    }
    if (!hasResolvedCapabilities.value) return null
    return creditView('outOfCredits', refusedOutOfCreditsBody(), null)
  }

  function creditsLeft(): string {
    const cents = availableCents.value
    if (cents == null) return ''
    return formatCreditsFromCents({
      cents,
      locale: locale.value,
      numberOptions: { minimumFractionDigits: 0, maximumFractionDigits: 0 },
    })
  }

  function lowCreditsBodyKey(): string {
    if (topUpDenial.value === 'topup_purchases_paused')
      return `${bs}.lowCredits.pausedBody`
    if (!isCloud) return `${bs}.lowCredits.localBody`
    if (workspaceType.value !== 'team') return `${bs}.lowCredits.personalBody`
    return canManageBilling.value
      ? `${bs}.lowCredits.ownerBody`
      : `${bs}.lowCredits.memberBody`
  }

  function lowCreditsView(): BillingBannerView {
    return creditView(
      'lowCredits',
      t(
        lowCreditsBodyKey(),
        { credits: creditsLeft() },
        centsToCredits(availableCents.value ?? 0),
      ),
      canTopUp.value ? 'addCredits' : null,
    )
  }

  function addressRecovery(permitted: boolean) {
    const workspaceId = workspace.activeWorkspaceId
    return permitted &&
      workspaceId &&
      billingAddressEditorWorkspaceId.value === workspaceId
      ? {
          action: 'updateBillingAddress' as const,
          href: cloudBillingSettingsUrl(workspaceId),
        }
      : { action: null, href: null }
  }

  function skippedView(): BillingBannerView | null {
    const skipped = skippedReload.value
    if (!skipped) return null
    if (skipped.reason === 'billing_address_missing') {
      return {
        kind: 'autoTopUpSkipped',
        title: t(`${bs}.autoTopUpSkipped.noAddress.title`),
        body: t(`${bs}.autoTopUpSkipped.noAddress.body`),
        ...addressRecovery(skipped.action !== null),
      }
    }
    return {
      kind: 'autoTopUpSkipped',
      title: t(`${bs}.autoTopUpSkipped.overLimit.title`),
      body: t(`${bs}.autoTopUpSkipped.overLimit.body`, {
        attempted: formatUsdCents(locale.value, skipped.attempted_total_cents),
        remaining: formatUsdCents(locale.value, skipped.remaining_limit_cents),
      }),
      action: skipped.action ? 'changeMonthlyLimit' : null,
      href: limitLink.href.value ?? null,
    }
  }

  const view = computed<BillingBannerView | null>(() => {
    const shown = kind.value
    if (shown === 'autoTopUpSkipped') return skippedView()
    if (shown === 'autoTopUpFailed' || shown === 'autoTopUpOff') {
      return {
        kind: 'autoTopUp',
        title: t(`${bs}.${shown}.title`),
        body: t(`${bs}.${shown}.body`),
        action: 'updatePayment',
        href: href.value ?? null,
      }
    }
    if (shown === 'outOfCredits') return outOfCreditsView()
    if (shown === 'lowCredits') return lowCreditsView()
    return null
  })

  let reportedSkipId: string | undefined
  watch(
    () => (kind.value === 'autoTopUpSkipped' ? skippedReload.value : null),
    (skipped) => {
      if (!skipped || skipped.id === reportedSkipId) return
      reportedSkipId = skipped.id
      useTelemetry()?.trackAutoTopUpSkipShown({ reason: skipped.reason })
    },
    { immediate: true },
  )

  function reportSkipRecovery(
    action: 'change_monthly_limit' | 'update_billing_address',
  ) {
    const skipped = skippedReload.value
    if (!skipped) return
    useTelemetry()?.trackAutoTopUpSkipRecoveryClicked({
      reason: skipped.reason,
      action,
    })
  }

  reportShownWhile(
    'credit_banner',
    () => kind.value === 'outOfCredits' && pastDue.value,
  )

  const copy = computed<Pick<BillingBannerCopy, 'dismiss' | 'actions'>>(() => ({
    dismiss: t(`${bs}.outOfCredits.dismiss`),
    actions: {
      addCredits: t(`${bs}.outOfCredits.addCredits`),
      updatePayment: t(`${bs}.updatePayment`),
      verifyPayment: t(`${bs}.planCheckout.verifyPayment.action`),
      contactSupport: t(`${bs}.parked.contactSupport`),
      resumePlan: t(`${bs}.ending.reactivate`),
      choosePlan: t('workspacePanel.billingTab.plan.actions.choosePlan'),
      contactSales: t(`${bs}.ending.contactSales`),
      finishPayment: t('subscription.signupPaymentRecovery.finishPayment'),
      viewPlans: t(`${bs}.planNotStarted.viewPlans`),
      changeMonthlyLimit: t(`${bs}.autoTopUpSkipped.changeMonthlyLimit`),
      updateBillingAddress: t(`${bs}.billingAddress.action`),
    },
  }))

  function dismiss() {
    const visible = kind.value
    if (visible === 'outOfCredits') {
      outOfCreditsDismissed.value = true
      if (balance.value?.lowBalance === true) lowCreditsDismissed.value = true
    } else if (visible === 'lowCredits') {
      lowCreditsDismissed.value = true
    }
  }

  function act(action: BillingBannerAction) {
    if (view.value?.kind === 'autoTopUp') open()
    else if (action === 'changeMonthlyLimit') {
      reportSkipRecovery('change_monthly_limit')
      limitLink.open()
    } else if (action === 'updateBillingAddress')
      reportSkipRecovery('update_billing_address')
    else if (action === 'addCredits') void showTopUpCreditsDialog()
    else if (action === 'updatePayment') void updatePayment('credit_banner')
  }

  return { view, copy, isUpdatingPayment, dismiss, act }
}
