<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import type { CheckoutPage } from '@/checkout/checkoutPage'
import { isLocked, submitPhaseOf } from '@/checkout/checkoutPage'
import type { AutoTopUpConsent } from '@/checkout/topupRequest'
import AutoTopUpConsentCard from '@/components/fullPage/AutoTopUpConsentCard.vue'
import CheckoutPayAction from '@/components/fullPage/CheckoutPayAction.vue'

const { page, consent, canPay, hostedTax } = defineProps<{
  page: Extract<CheckoutPage, { kind: 'capture' }>
  consent?: AutoTopUpConsent
  hostedTax: boolean
  canPay: boolean
}>()

const emit = defineEmits<{
  pay: []
}>()

const { t } = useI18n()
const confirmed = defineModel<boolean>('confirmed', { required: true })
const termsId = useId()

const purchase = computed(() => {
  if (!hostedTax) return 'credits'
  return consent && !consent.hostedCard ? 'reviewEnrollment' : 'hostedCredits'
})
const locked = computed(() => isLocked(page))
const phase = computed(() => submitPhaseOf(page))
const outcome = computed(() =>
  page.outcome === undefined || page.outcome.kind === 'reconciling'
    ? undefined
    : page.outcome,
)
</script>

<template>
  <section class="flex justify-center lg:w-1/2 lg:justify-start">
    <form
      class="flex w-full max-w-lg flex-col gap-6 px-6 py-12 lg:px-16"
      @submit.prevent="emit('pay')"
    >
      <AutoTopUpConsentCard v-if="consent" :id="termsId" :consent />
      <label
        v-if="consent?.hostedCard"
        class="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm text-foreground has-disabled:cursor-not-allowed has-disabled:opacity-50"
      >
        <input
          v-model="confirmed"
          type="checkbox"
          class="mt-0.5 size-4 shrink-0 cursor-pointer accent-foreground focus-visible:ring-2 focus-visible:ring-foreground disabled:cursor-not-allowed"
          :aria-describedby="termsId"
          :disabled="locked"
          required
        />
        {{ t('checkout.fullPage.autoTopUp.authorize') }}
      </label>
      <p class="m-0 text-sm text-muted-foreground">
        {{
          hostedTax
            ? t('checkout.fullPage.reviewTopupTax')
            : t('checkout.fullPage.autoTopUp.hostedNote')
        }}
      </p>
      <CheckoutPayAction
        :purchase
        :outcome
        :disabled="!canPay"
        :loading="locked"
        :locked
        :phase
      />
    </form>
  </section>
</template>
