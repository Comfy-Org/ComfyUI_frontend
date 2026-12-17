<script setup lang="ts">
import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  SavedPaymentMethod,
  SubscriptionPreview
} from '@comfyorg/account-core/billing'
import type {
  StripePaymentCopy,
  StripePaymentPhase
} from '@comfyorg/account-ui/billing/stripe'
import { StripePaymentForm } from '@comfyorg/account-ui/billing/stripe'

import type {
  CheckoutPage,
  PaymentTab,
  RailView
} from '@/checkout/checkoutPage'
import type { KeepSubscriptionCopy } from '@/checkout/keepSubscription'
import type { PlanPurchase } from '@/checkout/summaryLedger'
import { isLocked, railView, submitPhaseOf } from '@/checkout/checkoutPage'
import type { PayContext } from '@/components/fullPage/CheckoutPayAction.vue'
import CheckoutReplacementAction from '@/components/fullPage/CheckoutReplacementAction.vue'
import CheckoutPayAction from '@/components/fullPage/CheckoutPayAction.vue'
import MethodOnFile from '@/components/fullPage/MethodOnFile.vue'
import PaymentFormError from '@/components/fullPage/PaymentFormError.vue'
import PaymentTabsRail from '@/components/fullPage/PaymentTabsRail.vue'
import type { PayChoice } from '@/composables/useFullPageCheckout'

export interface CheckoutCharge {
  readonly quoteId?: string
  readonly quoteVersion?: number
  readonly billingAddressPrefill?: SubscriptionPreview['billing_address_prefill']
  readonly amountCents: number
  readonly currency: string
  readonly paymentMethodConfigurationId: string
}

const {
  page,
  charge,
  publishableKey,
  canPay,
  reopening,
  keepSubscription,
  savedMethods = [],
  purchase = 'subscribe',
  savesCardOffSession = false,
  optionBelow = false,
  requiresBillingAddress = false
} = defineProps<{
  page: Extract<CheckoutPage, { kind: 'resolving' | 'capture' | 'waiting' }>
  charge?: CheckoutCharge
  publishableKey: string
  canPay: boolean
  /** The page is re-opening the challenge on its own, so Complete verification waits. */
  reopening: boolean
  /** The notice a plan set to end shows above Pay, worded for this quote. */
  keepSubscription?: KeepSubscriptionCopy
  savedMethods?: readonly SavedPaymentMethod[]
  purchase?: PlanPurchase | 'credits'
  /** A new card is saved for off-session charges, as auto top-up with no default card requires. */
  savesCardOffSession?: boolean
  /** Another way to pay sits under Pay, so the terms note moves below it. */
  optionBelow?: boolean
  requiresBillingAddress?: boolean
}>()

const emit = defineEmits<{
  phase: [phase: StripePaymentPhase]
  billingAddressChange: [
    address: StripeAddressElementChangeEvent['value']['address'] | undefined
  ]
  pay: [choice: PayChoice]
  retryElement: []
  retrySaved: []
  retryColumn: []
  selectTab: [tab: PaymentTab]
  confirmReactivation: [confirmed: boolean]
  consentMissing: []
  cancel: []
  continueVerification: []
}>()

const { t } = useI18n()

const SECTION_LABEL = 'm-0 text-base font-normal text-foreground'

const tokenizing = ref(false)

const phase = computed(() => submitPhaseOf(page))
const locked = computed(() => isLocked(page))

const methodTypeOf = (id: string) =>
  savedMethods.find((method) => method.id === id)?.type ?? ''

const failureHidesPay = (current: RailView) =>
  current.kind === 'column_error' ||
  (current.kind === 'tabs' &&
    current.tab === 'new' &&
    current.element === 'failed')

/**
 * A Pay that collided with another operation keeps the form, with Pay
 * locked, until it is re-read. Money in flight shows the rail its quote
 * asks for, locked, once the quote is in, unless a rail failure would
 * take the payment's status and verification action with it.
 */
const view = computed(() => {
  if (page.kind === 'capture') return railView(page.rail)
  if (page.kind !== 'waiting' || !page.rail) return undefined
  const current = railView(page.rail)
  return failureHidesPay(current) ? undefined : current
})

const payContext = computed<PayContext>(() => {
  if (page.kind !== 'capture') return {}
  const { outcome, reactivation } = page
  return {
    ...(outcome === undefined || outcome.kind === 'reconciling'
      ? {}
      : { outcome }),
    ...(reactivation === 'not_required' || keepSubscription === undefined
      ? {}
      : { consent: { state: reactivation, copy: keepSubscription } }),
    termsBelow: optionBelow
  }
})

const tabbed = computed(() =>
  view.value?.kind === 'tabs' ? view.value : undefined
)

/** The card form stays mounted behind the Saved tab; only the shown pay action carries the phase. */
const formShown = computed(() => !tabbed.value || tabbed.value.tab === 'new')

const elementLive = computed(() => {
  const current = view.value
  return (
    (current?.kind === 'tabs' || current?.kind === 'element_only') &&
    current.element !== 'failed'
  )
})

const formMounted = computed(() => elementLive.value && charge !== undefined)
const savedPayId = useId()
const savedPayTarget = computed(() =>
  requiresBillingAddress ? savedPayId : undefined
)
const showSavedPay = computed(
  () =>
    requiresBillingAddress &&
    tabbed.value?.tab === 'saved' &&
    tabbed.value.saved === 'ready'
)
const addressOnly = computed(() => requiresBillingAddress && !formShown.value)
const canSubmit = computed(() => canPay && formShown.value)
const formVisible = computed(() => formShown.value || requiresBillingAddress)
const formPhase = computed(() => (formShown.value ? phase.value : undefined))

watch(formMounted, (mounted) => {
  if (!mounted) tokenizing.value = false
})

const offerReplacement = computed(() => {
  const capture = tabbed.value
  const outcome = payContext.value.outcome
  return (
    purchase === 'subscribe' &&
    capture?.tab === 'saved' &&
    capture.element !== 'failed' &&
    outcome?.kind === 'declined' &&
    outcome.replacePaymentMethod === true
  )
})

const outcomeBesideColumn = computed(() =>
  tabbed.value?.tab === 'saved' || elementLive.value
    ? undefined
    : payContext.value.outcome
)

const tabsLocked = computed(() => locked.value || tokenizing.value)

const copy = computed<StripePaymentCopy>(() => ({
  paymentMethod: t('checkout.paymentMethod'),
  methodChoice: t('checkout.methodChoice'),
  billingAddress: t('checkout.billingAddress'),
  addressReview: {
    confirm: t('checkout.confirmAddress'),
    edit: t('checkout.editAddress')
  },
  alipayRenewalNote: t('checkout.alipayRenewalNote'),
  unavailable: t('checkout.unavailable'),
  genericError: t('checkout.genericError')
}))
</script>

<template>
  <section
    class="flex justify-center lg:w-1/2 lg:justify-start"
    :data-testid="page.kind === 'waiting' ? 'checkout-waiting' : undefined"
  >
    <div class="flex w-full max-w-lg flex-col px-6 py-12 lg:px-16">
      <slot name="before" />
      <div v-if="!view" class="flex flex-col gap-6">
        <div class="flex flex-col gap-3">
          <h3 :class="SECTION_LABEL">{{ t('checkout.paymentMethod') }}</h3>
          <div
            class="h-84 rounded-lg bg-accent"
            aria-busy="true"
            data-testid="checkout-skeleton"
          />
        </div>
        <div class="flex flex-col gap-3">
          <h4 :class="SECTION_LABEL">{{ t('checkout.billingAddress') }}</h4>
          <div
            class="h-84 rounded-lg bg-accent"
            aria-busy="true"
            data-testid="checkout-skeleton"
          />
        </div>
        <CheckoutPayAction
          :purchase
          disabled
          :loading="locked"
          :locked
          :reopening
          :phase
          @cancel="emit('cancel')"
          @continue-verification="emit('continueVerification')"
        />
      </div>
      <PaymentFormError
        v-else-if="view.kind === 'column_error'"
        @retry="emit('retryColumn')"
      />
      <form
        v-else-if="view.kind === 'on_file'"
        class="flex flex-col gap-6"
        @submit.prevent="emit('pay', undefined)"
      >
        <MethodOnFile :methods="savedMethods" />
        <CheckoutPayAction
          :purchase
          v-bind="payContext"
          :disabled="!canPay"
          :loading="locked"
          :locked
          :reopening
          :phase
          @confirm-reactivation="emit('confirmReactivation', $event)"
          @consent-missing="emit('consentMissing')"
          @cancel="emit('cancel')"
          @continue-verification="emit('continueVerification')"
        />
      </form>
      <div v-else class="flex flex-col gap-3">
        <h3 :class="SECTION_LABEL">{{ t('checkout.paymentMethod') }}</h3>
        <CheckoutReplacementAction
          :available="offerReplacement"
          :disabled="tabsLocked"
          @replace="emit('selectTab', 'new')"
        />
        <PaymentTabsRail
          v-if="tabbed"
          :rail="tabbed"
          :methods="savedMethods"
          :locked="tabsLocked"
          :saved-pay-target
          @select-tab="emit('selectTab', $event)"
          @pay-saved="
            emit('pay', {
              savedMethodId: $event,
              methodType: methodTypeOf($event)
            })
          "
          @retry-saved="emit('retrySaved')"
          @retry-element="emit('retryElement')"
        >
          <template #pay>
            <CheckoutPayAction
              :purchase
              v-bind="payContext"
              :disabled="!canPay"
              :loading="locked"
              :locked
              :reopening
              :phase
              @confirm-reactivation="emit('confirmReactivation', $event)"
              @consent-missing="emit('consentMissing')"
              @cancel="emit('cancel')"
              @continue-verification="emit('continueVerification')"
            />
          </template>
        </PaymentTabsRail>
        <StripePaymentForm
          v-if="elementLive && charge"
          v-show="formVisible"
          :address-only
          :quote-id="charge.quoteId"
          :quote-version="charge.quoteVersion"
          :billing-address-prefill="charge.billingAddressPrefill"
          :publishable-key
          :amount-cents="charge.amountCents"
          :currency="charge.currency"
          :copy
          :payment-method-configuration-id="charge.paymentMethodConfigurationId"
          :is-loading="locked"
          :can-submit
          :locked
          :pay-once="purchase === 'credits'"
          :saves-card-off-session
          page-layout
          @phase="emit('phase', $event)"
          @billing-address-change="emit('billingAddressChange', $event)"
          @submitting-change="tokenizing = $event"
          @confirm="
            (token, methodType) =>
              emit('pay', { confirmationToken: token, methodType })
          "
        >
          <template #submit="{ disabled, loading }">
            <CheckoutPayAction
              :purchase
              v-bind="payContext"
              :disabled
              :loading
              :locked
              :reopening
              :phase="formPhase"
              @confirm-reactivation="emit('confirmReactivation', $event)"
              @consent-missing="emit('consentMissing')"
              @cancel="emit('cancel')"
              @continue-verification="emit('continueVerification')"
            />
          </template>
        </StripePaymentForm>
        <div v-if="showSavedPay" :id="savedPayId" />
      </div>
      <slot name="after" :busy="tabsLocked" :outcome="outcomeBesideColumn" />
    </div>
  </section>
</template>
