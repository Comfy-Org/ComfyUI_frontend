<template>
  <Button
    v-for="choice in choices"
    :key="choice.action"
    :variant="choice.variant"
    :size
    :disabled="isUpdatingPayment"
    :loading="isOpening(choice.action)"
    @click="choose(choice.action)"
  >
    {{ $t(choice.labelKey) }}
  </Button>
</template>

<script setup lang="ts">
import type { ButtonVariants } from '@comfyorg/design-system/button.variants'
import Button from '@comfyorg/design-system/button/Button'
import type { PaymentRecoverySurface } from '@comfyorg/telemetry/types'
import { computed, shallowRef } from 'vue'

import { usePaymentRecoveryDialog } from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { paymentRecoveryChoices } from '@/platform/billing/utils/paymentRecoveryChoices'
import type { PaymentRecoveryAction } from '@/platform/billing/utils/paymentRecoveryChoices'

const {
  surface,
  offersInvoice,
  size = 'lg',
} = defineProps<{
  surface: PaymentRecoverySurface
  offersInvoice: boolean
  size?: ButtonVariants['size']
}>()

const { updatePayment, isUpdatingPayment } = usePaymentRecoveryDialog()

const chosenAction = shallowRef<PaymentRecoveryAction>('update_payment')

const choices = computed(() =>
  paymentRecoveryChoices({
    offersInvoice,
    updatePaymentLabelKey: 'workspacePanel.billingStatus.updatePayment',
  }),
)

function isOpening(action: PaymentRecoveryAction) {
  return isUpdatingPayment.value && chosenAction.value === action
}

function choose(action: PaymentRecoveryAction) {
  chosenAction.value = action
  void updatePayment(surface, action)
}
</script>
