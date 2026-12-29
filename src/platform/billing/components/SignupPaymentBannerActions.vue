<template>
  <template v-if="recovery">
    <Button
      v-if="recovery.retryUrl.value"
      as="a"
      :href="recovery.retryUrl.value"
      target="_blank"
      rel="noopener"
      @click="recovery.refreshOnVerificationReturn"
    >
      {{ t('subscription.signupPaymentRecovery.tryAnotherPaymentMethod') }}
    </Button>
    <Button
      v-if="recovery.canRecheckCancellation.value"
      @click="recovery.recheckCancellation"
    >
      {{ t('g.refresh') }}
    </Button>
    <Button
      v-if="recovery.canCancel.value || recovery.isCanceling.value"
      :disabled="recovery.isCanceling.value"
      @click="recovery.cancelPayment"
    >
      {{
        t(
          recovery.isCanceling.value
            ? 'subscription.signupPaymentRecovery.cancelingPayment'
            : 'subscription.signupPaymentRecovery.cancelPayment',
        )
      }}
    </Button>
    <Button
      v-else-if="
        recovery.recoveryPaymentPage.value.kind === 'unavailable' &&
        !recovery.retryUrl.value
      "
      as="a"
      :href="recovery.supportUrl.value"
    >
      {{ t('subscription.signupPaymentRecovery.contactSupport') }}
    </Button>
  </template>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import type { useSubscriptionPaymentRecovery } from '@/platform/billing/composables/useSubscriptionPaymentRecovery'

defineProps<{ recovery?: ReturnType<typeof useSubscriptionPaymentRecovery> }>()
const { t } = useI18n()
</script>
