<template>
  <div
    role="status"
    data-testid="pricing-signup-payment-notice"
    class="flex items-center gap-2 rounded-full bg-foreground px-3 py-1.5 text-background"
  >
    <i class="icon-[lucide--circle-alert] bg-background" aria-hidden="true" />
    <span>
      {{ title }}
      {{ body }}
    </span>
    <a
      :href="signupSupportUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="font-inter font-bold text-background no-underline hover:opacity-80"
    >
      {{ t('subscription.signupPaymentRecovery.contactSupport') }}
    </a>
    <a
      v-if="paymentLink"
      :href="paymentLink.href"
      target="_blank"
      rel="noopener noreferrer"
      class="font-inter font-bold text-background no-underline hover:opacity-80"
      @click="refreshOnVerificationReturn"
    >
      {{ paymentLink.label }}
    </a>
    <button
      v-else-if="recoveryPaymentPage.kind === 'hostedPage'"
      type="button"
      class="cursor-pointer border-none bg-transparent p-0 font-inter text-sm font-bold text-background hover:opacity-80 disabled:cursor-default disabled:opacity-60"
      :disabled="isOpeningPayment"
      @click="finishPayment"
    >
      {{ t('subscription.signupPaymentRecovery.finishPayment') }}
    </button>
    <button
      v-if="canRecheckCancellation"
      type="button"
      class="font-inter font-bold text-background hover:opacity-80"
      @click="recheckCancellation"
    >
      {{ t('g.refresh') }}
    </button>
    <button
      v-if="canCancel || isCanceling"
      type="button"
      :disabled="isCanceling"
      class="font-inter font-bold text-background hover:opacity-80"
      @click="cancelPayment"
    >
      {{
        t(
          isCanceling
            ? 'subscription.signupPaymentRecovery.cancelingPayment'
            : 'subscription.signupPaymentRecovery.cancelPayment',
        )
      }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { useSubscriptionPaymentRecovery } from '@/platform/billing/composables/useSubscriptionPaymentRecovery'

const { recovery, title } = defineProps<{
  recovery: ReturnType<typeof useSubscriptionPaymentRecovery>
  title: string
}>()
const { t } = useI18n()
const {
  supportUrl: signupSupportUrl,
  retryUrl: signupRetryUrl,
  recoveryPaymentPage,
  canCancel,
  isCanceling,
  canRecheckCancellation,
  recheckCancellation,
  isOpeningPayment,
  finishPayment,
  cancelPayment,
  refreshOnVerificationReturn,
} = recovery

const body = computed(() => {
  if (isCanceling.value)
    return t('subscription.signupPaymentRecovery.waitingForCancellation')
  if (signupRetryUrl.value)
    return t('subscription.signupPaymentRecovery.paymentDeclined')
  switch (recoveryPaymentPage.value.kind) {
    case 'loading':
      return ''
    case 'unavailable':
      return t('subscription.signupPaymentRecovery.unavailable')
    default:
      return t('subscription.signupPaymentRecovery.body')
  }
})

const paymentLink = computed(() => {
  if (signupRetryUrl.value)
    return {
      href: signupRetryUrl.value,
      label: t('subscription.signupPaymentRecovery.tryAnotherPaymentMethod'),
    }
  const page = recoveryPaymentPage.value
  if (page.kind === 'clientSecretOnly')
    return {
      href: page.checkoutUrl,
      label: t('subscription.signupPaymentRecovery.completeVerification'),
    }
  return undefined
})
</script>
