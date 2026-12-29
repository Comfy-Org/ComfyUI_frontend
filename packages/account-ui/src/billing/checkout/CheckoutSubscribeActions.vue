<template>
  <CheckoutPaymentNotices
    :embedded-checkout-enabled
    :reconciliation-operation-id
    :authentication-state
    :authentication-error
    :copy
  />

  <div v-if="payAction === 'parked'" class="flex flex-col gap-2">
    <div
      role="alert"
      class="rounded-lg border bg-secondary p-4 text-sm text-foreground"
    >
      {{ copy.parkedCheckoutDetail }}
    </div>
    <CheckoutButton
      variant="inverted"
      size="lg"
      class="w-full rounded-lg"
      :loading="isLoading"
      :disabled="payDisabled"
      @click="emit('addCreditCard')"
    >
      {{ copy.completePayment }}
    </CheckoutButton>
  </div>

  <CheckoutVerificationPrompt
    v-if="verificationUrl"
    :action-url="verificationUrl"
    :copy
  />

  <CheckoutPaymentForm
    v-if="formQuote"
    :key="paymentFormKey"
    :quote-id="collectAddress ? formQuote.quote_id : undefined"
    :quote-version="collectAddress ? formQuote.quote_version : undefined"
    :address-only="payAction === 'pay'"
    :billing-address-prefill="
      collectAddress ? formQuote.billing_address_prefill : undefined
    "
    :locked="addressLocked"
    :publishable-key
    :amount-cents="formQuote.amount_due_cents ?? 0"
    :currency="formQuote.currency ?? ''"
    :copy="copy.payment"
    :submit-label="copy.payAndSubscribe"
    :payment-method-configuration-id="
      formQuote.payment_method_configuration_id ?? ''
    "
    :is-loading
    :verification-pending
    :can-submit="quoteIsCurrent"
    :theme-key
    @submitting-change="emit('submittingChange', $event)"
    @confirm="(token, methodType) => emit('confirmPayment', token, methodType)"
    @billing-address-change="emit('billingAddressChange', $event)"
    @phase="emit('paymentPhase', $event)"
  />

  <CheckoutButton
    v-if="payAction === 'pay' || payAction === 'subscribe'"
    :variant="payAction === 'pay' ? 'inverted' : 'tertiary'"
    size="lg"
    class="w-full rounded-lg"
    :loading="isLoading"
    :disabled="payDisabled"
    @click="emit('addCreditCard')"
  >
    {{
      payAction === 'pay'
        ? copy.payAndSubscribe
        : copy.subscribeToPlan(planName)
    }}
  </CheckoutButton>

  <CheckoutTermsNote class="mt-2" :copy="copy.terms" />
</template>

<script setup lang="ts">
import type {
  BillingAuthenticationState,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
/**
 * The new-subscription confirm's pay column: what an earlier attempt left to
 * read or finish, then the one way to pay `payAction` names, then the terms.
 */
import { computed } from 'vue'

import type {
  BillingAddressChange,
  StripePaymentPhase,
} from '#/billing/stripe/stripePaymentPhase'

import CheckoutButton from './CheckoutButton.vue'
import type { CheckoutCopy } from './checkoutCopy'
import CheckoutPaymentForm from './CheckoutPaymentForm.vue'
import CheckoutPaymentNotices from './CheckoutPaymentNotices.vue'
import type { CheckoutPayAction } from './checkoutRecovery'
import CheckoutTermsNote from './CheckoutTermsNote.vue'
import CheckoutVerificationPrompt from './CheckoutVerificationPrompt.vue'

const {
  payAction,
  collectAddress,
  addressLocked,
  copy,
  planName,
  previewData,
  publishableKey,
  themeKey,
  isLoading,
  payDisabled,
  verificationUrl,
  verificationPending,
  quoteIsCurrent,
  embeddedCheckoutEnabled,
  reconciliationOperationId,
  authenticationState,
  authenticationError,
} = defineProps<{
  payAction: CheckoutPayAction
  collectAddress: boolean
  addressLocked: boolean
  copy: CheckoutCopy
  planName: string
  previewData: SubscriptionPreview | null
  publishableKey: string
  themeKey?: string
  isLoading: boolean
  payDisabled: boolean
  /** Set while a 3DS verification is on offer. */
  verificationUrl: string | null
  verificationPending: boolean
  quoteIsCurrent: boolean
  embeddedCheckoutEnabled: boolean
  reconciliationOperationId: string | null
  authenticationState: BillingAuthenticationState | null
  authenticationError: string | null
}>()

const formQuote = computed(() =>
  payAction === 'form' || (collectAddress && payAction === 'pay')
    ? previewData
    : null,
)
const paymentFormKey = computed(() =>
  collectAddress
    ? 'address'
    : `${formQuote.value?.quote_id}:${formQuote.value?.quote_version}`,
)

const emit = defineEmits<{
  billingAddressChange: [address: BillingAddressChange]
  addCreditCard: []
  confirmPayment: [confirmationToken: string, paymentMethodType: string]
  submittingChange: [submitting: boolean]
  paymentPhase: [phase: StripePaymentPhase]
}>()
</script>
