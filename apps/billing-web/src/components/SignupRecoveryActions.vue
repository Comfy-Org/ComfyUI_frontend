<template>
  <div class="flex flex-wrap justify-center gap-4 text-sm">
    <button
      v-if="canReplace"
      type="button"
      class="font-semibold underline"
      @click="emit('replace')"
    >
      {{ t('checkout.fullPage.outcome.tryAnotherPaymentMethod') }}
    </button>
    <button
      v-if="showCancel"
      type="button"
      class="font-semibold underline"
      :disabled="cancelingPayment"
      @click="emit('cancel')"
    >
      {{
        t(
          cancelingPayment
            ? 'checkout.fullPage.phase.canceling'
            : 'checkout.fullPage.phase.cancel',
        )
      }}
    </button>
    <button
      v-if="canRetryRecovery"
      type="button"
      class="font-semibold underline"
      @click="emit('retryRecovery')"
    >
      {{ t('checkout.fullPage.ending.actions.retry') }}
    </button>
    <a v-if="supportUrl" class="font-semibold underline" :href="supportUrl">
      {{ t('checkout.fullPage.outcome.contactSupport') }}
    </a>
    <p v-if="cancelPaymentError" role="status">
      {{ cancelPaymentError }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{
  canReplace: boolean
  showCancel: boolean
  cancelingPayment: boolean
  cancelPaymentError?: string
  canRetryRecovery: boolean
  supportUrl?: string
}>()
const emit = defineEmits<{ replace: []; cancel: []; retryRecovery: [] }>()
const { t } = useI18n()
</script>
