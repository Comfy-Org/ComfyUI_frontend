<template>
  <StripePaymentForm
    :publishable-key
    :quote-id
    :quote-version
    :address-only
    :billing-address-prefill
    :locked
    :amount-cents
    :currency
    :copy
    :payment-method-configuration-id
    :is-loading
    :verification-pending
    :can-submit
    :theme-key
    @confirm="(token, methodType) => emit('confirm', token, methodType)"
    @submitting-change="emit('submittingChange', $event)"
    @billing-address-change="emit('billingAddressChange', $event)"
    @phase="emit('phase', $event)"
  >
    <template #submit="{ disabled, loading, verificationPending: pending }">
      <CheckoutButton
        type="submit"
        :variant="pending ? 'tertiary' : 'inverted'"
        size="lg"
        class="w-full rounded-lg"
        :disabled
        :loading
      >
        {{ submitLabel }}
      </CheckoutButton>
    </template>
  </StripePaymentForm>
</template>

<script setup lang="ts">
/**
 * The payment form with the checkout's pay button: the card entry both the
 * cloud app and billing-web show when no saved method stands in for it.
 */
import type { SubscriptionPreview } from '@comfyorg/account-core/billing'

import StripePaymentForm from '#/billing/stripe/StripePaymentForm.vue'
import type {
  BillingAddressChange,
  StripePaymentCopy,
  StripePaymentPhase,
} from '#/billing/stripe/stripePaymentPhase'

import CheckoutButton from './CheckoutButton.vue'

const {
  publishableKey,
  quoteId,
  quoteVersion,
  billingAddressPrefill,
  addressOnly = false,
  locked = false,
  amountCents,
  currency,
  copy,
  submitLabel,
  paymentMethodConfigurationId = '',
  isLoading = false,
  verificationPending = false,
  canSubmit = true,
  themeKey,
} = defineProps<{
  publishableKey: string
  quoteId?: string
  quoteVersion?: number
  billingAddressPrefill?: SubscriptionPreview['billing_address_prefill']
  addressOnly?: boolean
  locked?: boolean
  amountCents: number
  currency: string
  copy: StripePaymentCopy
  submitLabel: string
  /** Governs which methods Elements offers (served per environment). */
  paymentMethodConfigurationId?: string
  isLoading?: boolean
  /** A 3DS verification is pending: the pay button steps back. */
  verificationPending?: boolean
  canSubmit?: boolean
  themeKey?: string
}>()

const emit = defineEmits<{
  billingAddressChange: [address: BillingAddressChange]
  confirm: [confirmationToken: string, paymentMethodType: string]
  submittingChange: [submitting: boolean]
  phase: [phase: StripePaymentPhase]
}>()
</script>
