import type { PlanNotStartedBanner } from '@comfyorg/account-core/billing'
import type {
  BillingBannerCopy,
  BillingBannerView,
} from '@comfyorg/account-ui/billing'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatUsdFromCents } from '@/base/credits/comfyCredits'
import { pausedBannerCopy } from '@/platform/billing/composables/usePausedBanner'
import { useWorkspaceTierLabel } from '@/platform/billing/composables/useWorkspaceTierLabel'
import { productLink } from '@/platform/links/productLink'

const bs = 'workspacePanel.billingStatus'
const tc = 'workspacePanel.billingTab.topupCheckout'
const CONTACT_SUPPORT_URL = productLink(
  'https://comfy.org/contact/',
  'billing_banner',
)

/** The Billing tab banner strings in the app locale, with the paused, parked and plan-not-started views. */
export function useBillingBannerCopy() {
  const { t, locale } = useI18n()
  const { formatTierName } = useWorkspaceTierLabel()

  function usd(cents: number) {
    return formatUsdFromCents({
      cents,
      locale: locale.value,
      numberOptions: {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
      },
    })
  }

  const copy = computed<BillingBannerCopy>(() => ({
    dismiss: t(`${bs}.planCheckout.dismiss`),
    actions: {
      addCredits: t('workspacePanel.billingTab.credits.addCredits'),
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
    planCheckout: {
      verifyPayment: {
        title: t(`${bs}.planCheckout.verifyPayment.title`),
        body: t(`${bs}.planCheckout.verifyPayment.body`),
      },
      paymentReceived: {
        title: t(`${bs}.planCheckout.paymentReceived.title`),
        body: t(`${bs}.planCheckout.paymentReceived.body`),
      },
    },
    topupCheckout: {
      failedTitle: (cents) =>
        cents === null
          ? t(`${tc}.failed.titleNoAmount`)
          : t(`${tc}.failed.title`, { amount: usd(cents) }),
      failedBody: t(`${tc}.failed.body`),
      creditsApplying: {
        title: t(`${tc}.creditsApplying.title`),
        body: t(`${tc}.creditsApplying.body`),
      },
      processing: {
        title: t(`${tc}.processing.title`),
        body: t(`${tc}.processing.body`),
      },
    },
  }))

  const topupCopy = computed<BillingBannerCopy>(() => ({
    ...copy.value,
    dismiss: t(`${tc}.dismiss`),
  }))

  function pausedView(
    canManageBilling: boolean,
    payInvoiceAmount: string | null,
  ): BillingBannerView {
    const shown = pausedBannerCopy(canManageBilling)
    const amount = shown.action ? payInvoiceAmount : null
    return {
      kind: 'paused',
      title: t(shown.titleKey),
      body: amount
        ? t(`${bs}.paused.invoiceBody`, { amount })
        : t(shown.bodyKey),
      muted: shown.muted,
      action: shown.action,
    }
  }

  const parkedView = computed<BillingBannerView>(() => ({
    kind: 'parked',
    title: t(`${bs}.parked.title`),
    body: t(`${bs}.parked.body`),
    action: 'contactSupport',
    href: CONTACT_SUPPORT_URL,
  }))

  function planNotStartedView(
    { planTier, paymentPage }: PlanNotStartedBanner,
    canOpenPlans: boolean,
  ): BillingBannerView {
    const plan = formatTierName(planTier, false)
    const title = plan
      ? t(`${bs}.planNotStarted.title`, { plan })
      : t(`${bs}.planNotStarted.titleNoPlan`)
    switch (paymentPage.kind) {
      case 'hostedPage':
        return {
          kind: 'planNotStarted',
          title,
          body: t(`${bs}.planNotStarted.body`),
          action: 'finishPayment',
          href: null,
        }
      case 'clientSecretOnly':
        return {
          kind: 'planNotStarted',
          title,
          body: t(`${bs}.planNotStarted.body`),
          action: 'verifyPayment',
          href: paymentPage.checkoutUrl,
        }
      case 'unavailable':
        return {
          kind: 'planNotStarted',
          title,
          body: t(`${bs}.planNotStarted.bodyUnavailable`),
          action: canOpenPlans ? 'viewPlans' : null,
          href: null,
        }
    }
  }

  return { copy, topupCopy, pausedView, parkedView, planNotStartedView }
}
