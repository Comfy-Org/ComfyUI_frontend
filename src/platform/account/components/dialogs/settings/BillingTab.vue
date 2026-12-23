<template>
  <div class="flex flex-col gap-12 pt-7 pb-6" data-testid="billing-tab">
    <WorkspaceHeaderMenu />
    <BillingProjectsOwnerNotice />
    <BillingBanner
      v-if="isPaused"
      :view="pausedView(capabilities.canManageBilling.value, payInvoiceAmount)"
      :copy="bannerCopy"
    >
      <template #action>
        <PaymentRecoveryActions
          surface="billing_tab_banner"
          :offers-invoice="payInvoiceAmount !== null"
          size="md"
        />
      </template>
    </BillingBanner>
    <BillingBanner
      v-if="otherPlanCheckout"
      :view="planCheckoutBannerView(otherPlanCheckout, bannerCopy)"
      :copy="bannerCopy"
      @dismiss="planCheckout.dismiss"
    />
    <BillingBanner v-if="signupBanner" :view="signupBanner" :copy="bannerCopy">
      <template #action="{ action: shown, href, label, variant }">
        <SignupPaymentBannerAction
          :visible="showSignupAction"
          :attributes="signupActionButton(shown, href)"
          :variant
          :label
          :loading="signupPayment.isOpeningPayment.value"
          @click="followSignupAction(shown)"
        />
      </template>
      <template #additional-actions>
        <SignupPaymentBannerActions :recovery="signupBannerRecovery" />
      </template>
    </BillingBanner>
    <BillingBanner
      v-if="topupCheckout.banner.value"
      :view="
        topupCheckoutBannerView(
          topupCheckout.banner.value,
          topupBannerCopy,
          capabilities.canTopUp.value,
        )
      "
      :copy="topupBannerCopy"
      :add-credits-variant="addCreditsVariant"
      @dismiss="topupCheckout.dismiss"
      @action="addCredits('settings_billing_panel')"
    />
    <BillingBanner
      v-if="
        capabilities.hasParkedBillingOperation.value &&
        capabilities.canManageBilling.value
      "
      :view="parkedView"
      :copy="bannerCopy"
    />
    <BillingStatusBanner section="billing" />
    <BillingBanner
      v-if="creditBanner"
      :view="creditBanner"
      :copy="creditBannerCopy"
      :loading="isUpdatingCreditPayment"
      :add-credits-variant="creditBannerAddCreditsVariant"
      @action="actOnCreditBanner"
      @dismiss="dismissCreditBanner"
    />
    <BillingAddressCorrectionBanner
      :auto-top-up-skipped="addressBannerExplainsSkip"
    />
    <section class="flex flex-col gap-3" data-testid="billing-plan-section">
      <h2 class="m-0 text-base font-medium text-foreground">
        {{ $t('workspacePanel.billingTab.credits.plan') }}
      </h2>
      <div
        v-if="load === 'loading'"
        class="rounded-xl border border-border px-5 py-4"
        data-testid="billing-plan-skeleton"
        aria-busy="true"
      >
        <div class="flex flex-col gap-2">
          <Skeleton class="h-6 w-1/3" />
          <Skeleton class="h-4 w-2/3" />
        </div>
      </div>
      <div
        v-else-if="load === 'error'"
        class="flex items-center justify-between gap-4 rounded-xl border border-border px-5 py-4"
        role="alert"
        data-testid="billing-load-error"
      >
        <p class="m-0 text-sm text-muted-foreground">
          {{ $t(loadErrorKey) }}
        </p>
        <Button variant="secondary" size="md" class="shrink-0" @click="retry">
          {{ $t('workspacePanel.billingTab.tryAgain') }}
        </Button>
      </div>
      <BillingPlanRow
        v-else
        :state="planRow"
        :action="action"
        :copy="planRowCopy"
        :locale
        :sales-variant="salesVariant"
        :add-credits-variant="addCreditsVariant"
        :can-manage-subscription="capabilities.canManageSubscription.value"
      >
        <template #leading>
          <BillingPlanLifecycle :state="planRow" />
        </template>
        <template #action="{ action: shown, label, variant }">
          <Button
            v-bind="planActionButton(shown)"
            :variant
            size="md"
            class="shrink-0 no-underline"
            @click="followPlanAction(shown)"
          >
            {{ label }}
            <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
          </Button>
        </template>
      </BillingPlanRow>
    </section>

    <section
      v-if="load === 'ready'"
      class="flex flex-col gap-3"
      data-testid="billing-credits-section"
    >
      <BillingCreditsSection>
        <BillingCreditsCard
          :state="creditsCard"
          :add-credits="
            addCreditsAvailability({
              resolved: capabilities.hasResolvedCapabilities.value,
              canTopUp: capabilities.canTopUp.value,
              denial: capabilities.topUpDenial.value,
            })
          "
          :add-credits-variant="addCreditsVariant"
          :plan-credit-note="planCreditNote"
          :copy="creditsCardCopy"
          :locale
          @retry="retryBalance"
          @add-credits="addCredits('credits_panel')"
          @choose-plan="openPlans"
        />
      </BillingCreditsSection>
      <BillingAutoTopUpCard
        v-if="autoTopUpSection.kind === 'card'"
        :state="autoTopUpCardState"
        :off-view="autoTopUpOffView"
        :setup="autoTopUpSetup"
        :copy="autoTopUpCardCopy"
        :locale
        :action-href="autoTopUpHref"
        :limit-includes-tax="autoTopUpLimitIncludesTax"
        @action="openAutoTopUp"
        @retry="retryAutoTopUp"
      />
      <BillingAutoTopUpMemberBlock
        v-else-if="autoTopUpSection.kind === 'memberBlock'"
        :copy="autoTopUpMemberCopy"
        :view="autoTopUpMemberView"
        :locale
      />
    </section>

    <TaxExemptionSection />

    <div class="flex flex-col gap-6">
      <BillingPlatformHandoffCard
        :audience="handoffAudience"
        :member-usage-visible="capabilities.canViewWorkspaceUsage.value"
      />

      <footer class="flex items-center gap-4" data-testid="billing-footer">
        <Button
          as="a"
          :href="partnerNodesPricingHref"
          target="_blank"
          rel="noopener"
          variant="muted-textonly"
          size="md"
          class="no-underline"
        >
          <i class="icon-[lucide--coins] size-3.5" aria-hidden="true" />
          {{ $t('workspacePanel.billingTab.footer.partnerNodesPricing') }}
        </Button>
        <Button
          variant="muted-textonly"
          size="md"
          :loading="isLoadingSupport"
          @click="handleMessageSupport"
        >
          <i
            class="icon-[lucide--message-circle] size-3.5"
            aria-hidden="true"
          />
          {{ $t('workspacePanel.billingTab.footer.messageSupport') }}
        </Button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  addCreditsAvailability,
  addCreditsEmphasis,
  CONTACT_SALES_URL,
  deriveAutoTopUpSection,
  deriveBillingTabLoad,
  planNotStartedBannerFor,
  planRowAction,
} from '@comfyorg/account-core/billing'
import type { PlanRowAction } from '@comfyorg/account-core/billing'
import type { BillingBannerAction } from '@comfyorg/account-ui/billing'
import {
  BillingAutoTopUpCard,
  BillingAutoTopUpMemberBlock,
  BillingBanner,
  BillingCreditsCard,
  BillingPlanRow,
  planCheckoutBannerView,
  suppressesCreditBanners,
  topupCheckoutBannerView,
} from '@comfyorg/account-ui/billing'
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import { useExternalLink } from '@/composables/useExternalLink'
import WorkspaceHeaderMenu from '@/platform/account/components/dialogs/settings/WorkspaceHeaderMenu.vue'
import { refreshBilling } from '@/platform/billing/billingRefresh'
import BillingAddressCorrectionBanner from '@/platform/billing/components/billingTab/BillingAddressCorrectionBanner.vue'
import BillingCreditsSection from '@/platform/billing/components/billingTab/BillingCreditsSection.vue'
import BillingPlanLifecycle from '@/platform/billing/components/billingTab/BillingPlanLifecycle.vue'
import BillingProjectsOwnerNotice from '@/platform/billing/components/billingTab/BillingProjectsOwnerNotice.vue'
import TaxExemptionSection from '@/platform/billing/components/billingTab/TaxExemptionSection.vue'
import { useBillingCreditsCard } from '@/platform/billing/components/billingTab/useBillingCreditsCard'
import { useBillingPlanRow } from '@/platform/billing/components/billingTab/useBillingPlanRow'
import PaymentRecoveryActions from '@/platform/billing/components/PaymentRecoveryActions.vue'
import BillingPlatformHandoffCard from '@/platform/billing/components/settings/BillingPlatformHandoffCard.vue'
import BillingStatusBanner from '@/platform/billing/components/settings/BillingStatusBanner.vue'
import SignupPaymentBannerAction from '@/platform/billing/components/SignupPaymentBannerAction.vue'
import SignupPaymentBannerActions from '@/platform/billing/components/SignupPaymentBannerActions.vue'
import { usePrefetchAddCreditsAutoTopUpOffer } from '@/platform/billing/composables/useAddCreditsAutoTopUpOffer'
import { useAutoTopUpCardSection } from '@/platform/billing/composables/useAutoTopUpCardSection'
import { useAutoTopUpMemberBlockCopy } from '@/platform/billing/composables/useAutoTopUpCopy'
import { useAutoTopUpTaxFacts } from '@/platform/billing/composables/useAutoTopUpTaxFacts'
import { useBillingAutoTopUpCard } from '@/platform/billing/composables/useBillingAutoTopUpCard'
import { useBillingBannerCopy } from '@/platform/billing/composables/useBillingBannerCopy'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useCreditBanner } from '@/platform/billing/composables/useCreditBanner'
import { useCreditsCardCopy } from '@/platform/billing/composables/useCreditsCardCopy'
import { usePausedBanner } from '@/platform/billing/composables/usePausedBanner'
import { usePaymentRecoveryDialog } from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { usePlanCheckoutBanner } from '@/platform/billing/composables/usePlanCheckoutBanner'
import { usePlanRowCopy } from '@/platform/billing/composables/usePlanRowCopy'
import { usePlatformPlansLink } from '@/platform/billing/composables/usePlatformHandoff'
import { useRefreshBillingOnReturn } from '@/platform/billing/composables/useRefreshBillingOnReturn'
import { useSubscriptionPaymentRecovery } from '@/platform/billing/composables/useSubscriptionPaymentRecovery'
import { useTopupCheckoutBanner } from '@/platform/billing/composables/useTopupCheckoutBanner'
import { usePlanRequiredNote } from '@/platform/billing/composables/useTopUpPlanCreditCopy'
import { useMessageSupport } from '@/platform/billing/subscription/composables/useSubscriptionActions'
import { paymentIntentSourceForAddCreditsClick } from '@/platform/billing/utils/paymentIntentSource'
import { isCloud } from '@/platform/distribution/types'
import { productLink } from '@/platform/links/productLink'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const billing = useBillingContext()
const workspaceStore = useTeamWorkspaceStore()
const capabilities = useBillingCapabilities()
const { isPaused } = usePausedBanner()
const planCheckout = usePlanCheckoutBanner()
const topupCheckout = useTopupCheckoutBanner(
  () => capabilities.canManageBilling.value,
)
const signupPayment = useSubscriptionPaymentRecovery('status')
const matchesSignup = computed(() => {
  const checkout = planCheckout.banner.value
  return (
    checkout?.opId !== undefined &&
    checkout.opId ===
      signupPayment.subscriptionPaymentRecovery.value?.billing_op_id
  )
})
const isSignupVerification = computed(
  () =>
    planCheckout.banner.value?.kind === 'verifyPayment' &&
    (planCheckout.signupVerification.value || matchesSignup.value),
)
const otherPlanCheckout = computed(() =>
  isSignupVerification.value ? null : planCheckout.banner.value,
)
const signupBannerRecovery = computed(() =>
  isSignupVerification.value && !matchesSignup.value
    ? undefined
    : signupPayment,
)
const showSignupAction = computed(
  () =>
    !signupPayment.retryUrl.value &&
    !signupPayment.isCanceling.value &&
    !signupPayment.canRecheckCancellation.value,
)
const planNotStarted = computed(() =>
  planCheckout.banner.value
    ? null
    : planNotStartedBannerFor({
        isCloud,
        recovery: billing.statusPaymentRecovery.value,
        planTier: signupPayment.recoveryPlanTier.value,
        paymentPage: signupPayment.recoveryPaymentPage.value,
      }),
)
const suppressCreditBanner = computed(() =>
  suppressesCreditBanners([
    ...(isPaused.value ? (['paused'] as const) : []),
    ...(planCheckout.banner.value ? (['planCheckout'] as const) : []),
    ...(planNotStarted.value ? (['planNotStarted'] as const) : []),
    ...(topupCheckout.banner.value ? (['topupCheckout'] as const) : []),
  ]),
)
const {
  copy: bannerCopy,
  topupCopy: topupBannerCopy,
  pausedView,
  parkedView,
  planNotStartedView,
} = useBillingBannerCopy()
const signupVerificationView = computed(() => {
  const checkout = planCheckout.banner.value
  if (!checkout || !isSignupVerification.value) return null
  const view = planCheckoutBannerView(checkout, bannerCopy.value)
  const page = signupBannerRecovery.value?.recoveryPaymentPage.value
  switch (page?.kind) {
    case 'hostedPage':
      return { ...view, action: 'verifyPayment' as const, href: null }
    case 'clientSecretOnly':
      return {
        ...view,
        action: 'verifyPayment' as const,
        href: page.checkoutUrl,
      }
    default:
      return { ...view, action: null, href: null }
  }
})
const planNotStartedBannerView = computed(() => {
  const banner = planNotStarted.value
  if (!banner) return null
  return planNotStartedView(banner, capabilities.canOpenPlans.value)
})
const signupBanner = computed(
  () => signupVerificationView.value ?? planNotStartedBannerView.value,
)
const { reportShownWhile, payInvoiceAmount } = usePaymentRecoveryDialog()
reportShownWhile('billing_tab_banner', isPaused)
const {
  view: creditBanner,
  copy: creditBannerCopy,
  isUpdatingPayment: isUpdatingCreditPayment,
  act: actOnCreditBanner,
  dismiss: dismissCreditBanner,
  addressBannerExplainsSkip,
} = useCreditBanner(suppressCreditBanner)
const { state: planRow } = useBillingPlanRow()
const planRowCopy = usePlanRowCopy()
const { locale } = useI18n()
const { state: creditsCard } = useBillingCreditsCard(planRow)
const planRequiredNote = usePlanRequiredNote()
const creditsCardCopy = useCreditsCardCopy()
const { showTopUpCreditsDialog } = useBillingDialogs()
const telemetry = useTelemetry()
const loadErrorKey = isCloud
  ? 'workspacePanel.billingTab.loadError'
  : 'workspacePanel.billingTab.localLoadError'
const { isLoadingSupport, handleMessageSupport } = useMessageSupport()
const { buildDocsUrl, docsPaths } = useExternalLink()
const partnerNodesPricingHref = computed(() =>
  buildDocsUrl(docsPaths.partnerNodesPricing, {
    campaign: 'billing_settings',
    includeLocale: true,
  }),
)

const handoffAudience = computed(() =>
  capabilities.canManageBilling.value ? 'owner' : 'member',
)

const load = computed(() =>
  deriveBillingTabLoad({
    workspaceLoadFailed: workspaceStore.initState === 'error',
    billingError: billing.error.value,
    billingInitialized: billing.isInitialized.value,
    capabilitiesReady: capabilities.isReady.value,
    capabilitiesResolved: capabilities.hasResolvedCapabilities.value,
  }),
)

const action = computed(() =>
  planRowAction(planRow.value, {
    canOpenPlans: capabilities.canOpenPlans.value,
    planKind: capabilities.planKind.value,
  }),
)

const { state: autoTopUp } = useBillingAutoTopUpCard()
usePrefetchAddCreditsAutoTopUpOffer()
const autoTopUpSection = computed(() =>
  deriveAutoTopUpSection({
    autoTopUpEnabled: capabilities.autoTopUpEnabled.value,
    canViewAutoTopUpCard: capabilities.canViewAutoTopUpCard.value,
    canViewAutoTopUpMemberNotice:
      capabilities.canViewAutoTopUpMemberNotice.value,
  }),
)
const {
  state: autoTopUpCardState,
  offView: autoTopUpOffView,
  setup: autoTopUpSetup,
  copy: autoTopUpCardCopy,
  href: autoTopUpHref,
  open: openAutoTopUp,
  retry: retryAutoTopUp,
} = useAutoTopUpCardSection(
  () => load.value === 'ready' && autoTopUpSection.value.kind === 'card',
)
const { limitIncludesTax: autoTopUpLimitIncludesTax } = useAutoTopUpTaxFacts()
const autoTopUpMemberCopy = useAutoTopUpMemberBlockCopy()
const autoTopUpMemberView = computed(
  () => capabilities.autoTopUpMemberView.value,
)
const salesVariant = computed(() =>
  billing.subscriptionStatus.value === 'ended' ? 'inverted' : 'secondary',
)

const addCreditsVariant = computed(() =>
  addCreditsEmphasis({
    availableCents:
      creditsCard.value.kind === 'unavailable'
        ? null
        : creditsCard.value.availableCents,
    canTopUp: capabilities.canTopUp.value,
    autoTopUpStatus:
      autoTopUp.value.kind === 'loaded'
        ? autoTopUp.value.settings.status
        : null,
    planActionIsPrimary:
      action.value === 'subscribe' ||
      (action.value === 'choosePlan' && isCloud) ||
      (action.value === 'contactSales' && salesVariant.value === 'inverted'),
  }),
)

const creditBannerAddCreditsVariant = computed(() =>
  planRow.value.kind === 'ended' ? 'secondary' : addCreditsVariant.value,
)

const {
  button: plansButton,
  href: plansHref,
  open: openPlans,
} = usePlatformPlansLink()
const planCreditNote = computed(() => {
  const note = planRequiredNote.value
  if (!note?.action) return note
  if (!capabilities.canOpenPlans.value)
    return { title: note.title, body: note.body }
  return plansHref.value ? { ...note, href: plansHref.value } : note
})

const CONTACT_SALES_BUTTON = {
  as: 'a',
  href: productLink(CONTACT_SALES_URL, 'billing_plan_row'),
  target: '_blank',
  rel: 'noopener',
} as const

function planActionButton(shown: PlanRowAction) {
  return shown === 'contactSales' ? CONTACT_SALES_BUTTON : plansButton.value
}

function followPlanAction(shown: PlanRowAction) {
  if (shown !== 'contactSales') openPlans()
}

function signupActionButton(shown: BillingBannerAction, href: string | null) {
  if (shown === 'viewPlans') return plansButton.value
  return href
    ? { as: 'a', href, target: '_blank', rel: 'noopener' }
    : { as: 'button' }
}

function followSignupAction(shown: BillingBannerAction) {
  if (shown === 'verifyPayment') {
    if (signupPayment.recoveryPaymentPage.value.kind === 'hostedPage')
      void signupPayment.finishPayment()
    else signupPayment.refreshOnVerificationReturn()
  } else if (shown === 'finishPayment') void signupPayment.finishPayment()
  else if (shown === 'viewPlans') openPlans()
}

async function retryBalance() {
  await billing.fetchBalance().catch(() => undefined)
}

function addCredits(source: 'credits_panel' | 'settings_billing_panel') {
  telemetry?.trackAddApiCreditButtonClicked({ source })
  void showTopUpCreditsDialog({
    source: paymentIntentSourceForAddCreditsClick(source),
  })
}

async function retry() {
  if (workspaceStore.initState === 'error') {
    await workspaceStore.initialize().catch(() => undefined)
  }
  await Promise.allSettled([billing.initialize(), capabilities.refresh()])
}

onMounted(() => {
  if (billing.isInitialized.value) {
    void refreshBilling('account')
  } else if (!billing.isLoading.value) {
    void billing.initialize().catch(() => undefined)
  }
  void capabilities.initialize()
})

useRefreshBillingOnReturn({ includeCloud: true })
</script>
