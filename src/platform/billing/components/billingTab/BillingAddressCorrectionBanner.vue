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
import Button from '@comfyorg/design-system/button/Button'
import { BillingBanner } from '@comfyorg/account-ui/billing'

import { unsyncedBillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import type { BillingAddressPort } from '@/platform/billing/billingAddress/billingAddressPort'
import { useBillingAddressCorrection } from '@/platform/billing/composables/useBillingAddressCorrection'
import { useBillingBannerCopy } from '@/platform/billing/composables/useBillingBannerCopy'

const { port = unsyncedBillingAddressPort } = defineProps<{
  port?: BillingAddressPort
}>()

const { view, opening, open } = useBillingAddressCorrection(port)
const { copy } = useBillingBannerCopy()
</script>
