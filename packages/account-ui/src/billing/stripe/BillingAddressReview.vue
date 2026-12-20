<template>
  <div
    :class="
      cn(
        'flex items-start justify-between gap-3 rounded-lg p-4 text-sm',
        pageLayout ? 'bg-background' : 'bg-secondary',
      )
    "
  >
    <div class="min-w-0 wrap-anywhere">
      <div>{{ address.line1 }}</div>
      <div v-if="address.line2">{{ address.line2 }}</div>
      <div>{{ locality }}</div>
      <div>{{ address.country }}</div>
    </div>
    <CheckoutButton
      variant="link"
      size="link"
      class="-my-2 shrink-0 underline underline-offset-2"
      @click="emit('edit')"
    >
      {{ updateLabel }}
    </CheckoutButton>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { SubscriptionPreview } from '@comfyorg/account-core/billing'
import { cn } from '@comfyorg/tailwind-utils'

import CheckoutButton from '#/billing/checkout/CheckoutButton.vue'

const { address, updateLabel, pageLayout } = defineProps<{
  pageLayout: boolean
  address: NonNullable<SubscriptionPreview['billing_address_prefill']>
  updateLabel: string
}>()

const emit = defineEmits<{ edit: [] }>()

const locality = computed(() => {
  const region = [address.state, address.postal_code].filter(Boolean).join(' ')
  return [address.city, region].filter(Boolean).join(', ')
})
</script>
