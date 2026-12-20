<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { isLocked } from '@/checkout/checkoutPage'
import { endingOf } from '@/checkout/endingScreen'
import { buildTopupLedger } from '@/checkout/topupLedger'
import HostedTopupCheckoutColumn from '@/components/fullPage/HostedTopupCheckoutColumn.vue'
import AutoTopUpConsentCard from '@/components/fullPage/AutoTopUpConsentCard.vue'
import CheckoutEnding from '@/components/fullPage/CheckoutEnding.vue'
import type { CheckoutCharge } from '@/components/fullPage/CheckoutPaymentColumn.vue'
import CheckoutPaymentColumn from '@/components/fullPage/CheckoutPaymentColumn.vue'
import CheckoutSummaryColumn from '@/components/fullPage/CheckoutSummaryColumn.vue'
import CarriedBalanceCheckout from '@/components/fullPage/CarriedBalanceCheckout.vue'
import HostedMethodsOption from '@/components/fullPage/HostedMethodsOption.vue'
import { useFullPageTopup } from '@/composables/useFullPageTopup'
import { useBillingWebStripeKey } from '@/config/stripeKey'
import { useBilledScope } from '@/session/billingWebAuth'
import { reportReturnClicked } from '@/telemetry/webReturnTelemetry'

const { t, locale } = useI18n()
const session = useBilledScope()
const stripeKey = useBillingWebStripeKey()
const {
  page,
  quote,
  paysOnce,
  autoTopUpConsent,
  enrollmentConfirmed,
  activationUnconfirmed,
  activationOutcome,
  autoTopUpPaysHosted,
  hostedTax,
  savedMethods,
  canPay,
  returnLink,
  settingsLink,
  openedByScript,
  close,
  retryLoad,
  pay,
  offersHostedMethods,
  canPayHosted,
  payWithHostedMethods,
  offersCarriedBalanceCheckout,
  payCarriedBalanceCheckout,
  reopening,
  continueVerification,
  onPaymentPhase,
  retryElement,
  retrySaved,
  retryColumn,
  selectTab,
} = useFullPageTopup()

const charge = computed<CheckoutCharge | undefined>(() => {
  const configurationId = quote.value?.paymentMethodConfigurationId
  if (!paysOnce.value || !quote.value || configurationId === undefined)
    return undefined
  return {
    amountCents: quote.value.amountCents,
    currency: 'usd',
    paymentMethodConfigurationId: configurationId,
  }
})

const ledger = computed(() => {
  const quoted = quote.value
  const shown = page.value.kind === 'capture' || page.value.kind === 'waiting'
  if (!quoted || !shown) return undefined
  const summary = buildTopupLedger(quoted, {
    workspace: session.value?.workspace.name,
    t,
    locale: locale.value,
  })
  if (!hostedTax.value) return summary
  return {
    ...summary,
    tax: t('checkout.fullPage.taxAtCheckout'),
    total: t('checkout.fullPage.totalPlusTax', { amount: summary.total }),
  }
})

const ending = computed(() => endingOf(page.value))

const recoveryColumn = computed(() =>
  offersCarriedBalanceCheckout.value ? CarriedBalanceCheckout : null,
)
const carriedBalanceCheckoutError = computed(() => {
  if (page.value.kind !== 'capture') return undefined
  const outcome = page.value.outcome
  return outcome?.kind === 'processing_error' && 'code' in outcome
    ? outcome
    : undefined
})
const paymentPage = computed(() => {
  if (recoveryColumn.value) return undefined
  const current = page.value
  return current.kind === 'resolving' ||
    current.kind === 'capture' ||
    current.kind === 'waiting'
    ? current
    : undefined
})
const hostedPage = computed(() =>
  !recoveryColumn.value &&
  (hostedTax.value || (autoTopUpPaysHosted.value && autoTopUpConsent.value)) &&
  page.value.kind === 'capture'
    ? page.value
    : undefined,
)

const publishableKey = computed(() => stripeKey.value ?? '')

const savesCardOffSession = computed(
  () => autoTopUpConsent.value?.card.kind === 'none',
)

const endingWorkspace = computed(
  () =>
    session.value?.workspace.name ??
    t('checkout.fullPage.ending.thisWorkspace'),
)

const locked = computed(() => isLocked(page.value))

function returnToProduct() {
  window.location.assign(returnLink.value)
}

function goBack() {
  reportReturnClicked('back')
  returnToProduct()
}

function openBillingSettings() {
  window.location.assign(settingsLink.value)
}
</script>

<template>
  <CheckoutEnding
    v-if="ending"
    :screen="ending"
    :activation-outcome
    :activation-unconfirmed
    :workspace="endingWorkspace"
    :closes-itself="openedByScript"
    @close="close"
    @retry="retryLoad"
    @view-plans="returnToProduct"
    @add-credits="openBillingSettings"
  />
  <main v-else class="fixed inset-0 overflow-auto bg-secondary font-inter">
    <h1 class="sr-only">{{ t('hosted.title.checkout') }}</h1>
    <div class="flex min-h-full flex-col lg:flex-row">
      <CheckoutSummaryColumn :ledger :locked @back="goBack" />
      <component
        :is="recoveryColumn"
        :can-pay="canPayHosted"
        :consent="autoTopUpConsent"
        :outcome="carriedBalanceCheckoutError"
        @pay="payCarriedBalanceCheckout"
      />
      <HostedTopupCheckoutColumn
        v-if="hostedPage"
        v-model:confirmed="enrollmentConfirmed"
        :page="hostedPage"
        :hosted-tax
        :consent="autoTopUpConsent"
        :can-pay="canPay"
        @pay="pay(undefined)"
      />
      <CheckoutPaymentColumn
        v-else-if="paymentPage"
        :page="paymentPage"
        :charge
        :publishable-key="publishableKey"
        :can-pay="canPay"
        :reopening
        purchase="credits"
        :saved-methods="savedMethods"
        :saves-card-off-session="savesCardOffSession"
        :option-below="offersHostedMethods"
        @phase="onPaymentPhase"
        @pay="pay"
        @retry-element="retryElement"
        @retry-saved="retrySaved"
        @retry-column="retryColumn"
        @select-tab="selectTab"
        @continue-verification="continueVerification"
      >
        <template v-if="autoTopUpConsent && page.kind !== 'resolving'" #before>
          <AutoTopUpConsentCard class="mb-6" :consent="autoTopUpConsent" />
        </template>
        <template v-if="offersHostedMethods" #after="{ busy, outcome }">
          <HostedMethodsOption
            :can-pay="canPayHosted"
            :busy
            :outcome
            @pay="payWithHostedMethods"
          />
        </template>
      </CheckoutPaymentColumn>
    </div>
  </main>
</template>
