<template>
  <div class="flex flex-col gap-3 rounded-lg border border-border p-4 text-sm">
    <div class="wrap-anywhere">
      <div>{{ address.line1 }}</div>
      <div v-if="address.line2">{{ address.line2 }}</div>
      <div>{{ locality }}</div>
      <div>{{ address.country }}</div>
    </div>
    <div class="flex flex-wrap gap-3">
      <CheckoutButton
        v-if="!confirmed"
        variant="inverted"
        size="sm"
        @click="confirmAddress"
      >
        {{ copy.confirm }}
      </CheckoutButton>
      <CheckoutButton variant="tertiary" size="sm" @click="emit('edit')">
        {{ copy.edit }}
      </CheckoutButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import type { SubscriptionPreview } from '@comfyorg/account-core/billing'

import CheckoutButton from '#/billing/checkout/CheckoutButton.vue'
import type {
  BillingAddressChange,
  StripePaymentCopy
} from './stripePaymentPhase'

const { address, copy } = defineProps<{
  address: NonNullable<SubscriptionPreview['billing_address_prefill']>
  copy: NonNullable<StripePaymentCopy['addressReview']>
}>()

const emit = defineEmits<{
  confirm: [address: BillingAddressChange]
  edit: []
}>()

const confirmed = ref(false)
const locality = computed(() =>
  [address.city, address.state, address.postal_code].filter(Boolean).join(' ')
)

function confirmAddress() {
  confirmed.value = true
  emit('confirm', {
    line1: address.line1,
    line2: address.line2 ?? null,
    city: address.city ?? '',
    state: address.state ?? '',
    postal_code: address.postal_code ?? '',
    country: address.country
  })
}
</script>
