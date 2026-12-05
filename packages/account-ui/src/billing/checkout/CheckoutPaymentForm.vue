<template>
  <StripePaymentForm
    :publishable-key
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
import StripePaymentForm from '#/billing/stripe/StripePaymentForm.vue'
import type {
  StripePaymentCopy,
  StripePaymentPhase
} from '#/billing/stripe/stripePaymentPhase'
import CheckoutButton from './CheckoutButton.vue'

const {
  publishableKey,
  amountCents,
  currency,
  copy,
  submitLabel,
  paymentMethodConfigurationId = '',
  isLoading = false,
  verificationPending = false,
  canSubmit = true,
  themeKey
} = defineProps<{
  publishableKey: string
  amountCents: number
  currency: string
  copy: StripePaymentCopy
  submitLabel: string
  paymentMethodConfigurationId?: string
  isLoading?: boolean
  verificationPending?: boolean
  canSubmit?: boolean
  themeKey?: string
}>()

const emit = defineEmits<{
  confirm: [confirmationToken: string, paymentMethodType: string]
  submittingChange: [submitting: boolean]
  phase: [phase: StripePaymentPhase]
}>()
</script>
