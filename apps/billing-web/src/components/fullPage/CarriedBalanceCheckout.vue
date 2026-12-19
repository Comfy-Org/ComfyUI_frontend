<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { buttonVariants } from '@comfyorg/design-system/button.variants'

import type { InlineOutcome } from '@/checkout/checkoutPage'
import type { AutoTopUpConsent } from '@/checkout/topupRequest'
import AutoTopUpConsentCard from '@/components/fullPage/AutoTopUpConsentCard.vue'
import InlineOutcomeCard from '@/components/fullPage/InlineOutcomeCard.vue'

defineProps<{
  canPay: boolean
  consent?: AutoTopUpConsent
  outcome?: Extract<InlineOutcome, { kind: 'processing_error' }>
}>()

const emit = defineEmits<{ pay: [] }>()
const { t } = useI18n()
</script>

<template>
  <section class="flex flex-1 flex-col items-center px-6 py-12">
    <div class="flex w-full max-w-md flex-col gap-4">
      <div role="status">
        <h2 class="text-lg font-semibold">
          {{ t('checkout.fullPage.carriedBalance.title') }}
        </h2>
        <p>{{ t('checkout.fullPage.carriedBalance.description') }}</p>
      </div>
      <AutoTopUpConsentCard v-if="consent" :consent />
      <InlineOutcomeCard v-if="outcome" :outcome="outcome" />
      <button
        type="button"
        :class="buttonVariants({ size: 'lg' })"
        :disabled="!canPay"
        @click="emit('pay')"
      >
        {{ t('checkout.fullPage.carriedBalance.continue') }}
      </button>
    </div>
  </section>
</template>
