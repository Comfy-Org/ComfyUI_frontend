<template>
  <BillingBanner v-if="view" :view :copy>
    <template #action="{ label, variant }">
      <Button
        :variant
        size="md"
        class="shrink-0"
        :loading="opening"
        @click="open"
      >
        {{ label }}
        <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
      </Button>
    </template>
  </BillingBanner>
</template>

<script setup lang="ts">
import { BillingBanner } from '@comfyorg/account-ui/billing'
import Button from '@comfyorg/design-system/button/Button'

import { httpBillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { useBillingAddressCorrection } from '@/platform/billing/composables/useBillingAddressCorrection'
import { useBillingBannerCopy } from '@/platform/billing/composables/useBillingBannerCopy'

const { port = httpBillingAddressPort, autoTopUpSkipped = false } =
  defineProps<{
    port?: BillingAddressPort
    autoTopUpSkipped?: boolean
  }>()

const { view, opening, open } = useBillingAddressCorrection(
  port,
  () => autoTopUpSkipped,
)
const { copy } = useBillingBannerCopy()
</script>
