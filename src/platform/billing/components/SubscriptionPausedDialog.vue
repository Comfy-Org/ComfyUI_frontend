<template>
  <AppDialogPanel size="compact" class="w-90 max-w-full" @close="onClose">
    <template #title>
      {{ $t(titleKey) }}
    </template>

    <p class="m-0 font-inter text-sm text-muted-foreground">
      {{ description }}
    </p>

    <template #footer>
      <template v-if="canManage">
        <Button
          v-for="choice in ownerChoices"
          :key="choice.action"
          :variant="choice.variant"
          size="lg"
          :disabled="isUpdatingPayment"
          :aria-busy="isOpening(choice.action) || undefined"
          @click="choose(choice.action)"
        >
          <i
            v-if="isOpening(choice.action)"
            class="icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none"
          />
          {{ $t(choice.labelKey) }}
        </Button>
      </template>
      <Button v-else variant="secondary" size="lg" @click="onClose()">
        {{ $t('subscription.paymentRecovery.memberCta') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { paymentRecoveryChoices } from '@/platform/billing/utils/paymentRecoveryChoices'
import type { PaymentRecoveryAction } from '@/platform/billing/utils/paymentRecoveryChoices'

type DialogStatus = 'paused' | 'payment_failed' | 'outstanding_payment'

const TITLE_KEYS: Record<DialogStatus, { owner: string; member: string }> = {
  paused: {
    owner: 'subscription.paymentRecovery.title',
    member: 'subscription.paymentRecovery.title',
  },
  payment_failed: {
    owner: 'subscription.paymentRecovery.paymentFailedOwnerTitle',
    member: 'subscription.paymentRecovery.paymentFailedMemberTitle',
  },
  outstanding_payment: {
    owner: 'subscription.paymentRecovery.outstandingPaymentTitle',
    member: 'subscription.paymentRecovery.outstandingPaymentTitle',
  },
}

const DESCRIPTION_KEYS: Record<
  DialogStatus,
  { owner: string; member: string; invoice: string }
> = {
  paused: {
    owner: 'subscription.paymentRecovery.ownerDescription',
    member: 'subscription.paymentRecovery.memberDescription',
    invoice: 'subscription.paymentRecovery.ownerInvoiceDescription',
  },
  payment_failed: {
    owner: 'subscription.paymentRecovery.paymentFailedOwnerDescription',
    member: 'subscription.paymentRecovery.paymentFailedMemberDescription',
    invoice: 'subscription.paymentRecovery.ownerInvoiceDescription',
  },
  outstanding_payment: {
    owner: 'subscription.paymentRecovery.outstandingPaymentDescription',
    member: 'subscription.pastDueNoticeMember',
    invoice:
      'subscription.paymentRecovery.outstandingPaymentInvoiceDescription',
  },
}

const {
  canManage,
  status,
  isUpdatingPayment = false,
  payInvoiceAmount = null,
  onClose,
  onUpdatePayment,
  onPayInvoice,
} = defineProps<{
  canManage: boolean
  status: DialogStatus
  isUpdatingPayment?: boolean
  payInvoiceAmount?: string | null
  onClose: () => void
  onUpdatePayment: () => void
  onPayInvoice?: () => void
}>()

const { t } = useI18n()

const chosenAction = ref<PaymentRecoveryAction>('update_payment')

const invoiceAmount = computed(() =>
  canManage && onPayInvoice ? payInvoiceAmount : null,
)

const ownerChoices = computed(() =>
  paymentRecoveryChoices({
    offersInvoice: invoiceAmount.value !== null,
    updatePaymentLabelKey: 'subscription.paymentRecovery.ownerCta',
  }),
)

const titleKey = computed(
  () => TITLE_KEYS[status][canManage ? 'owner' : 'member'],
)

const description = computed(() => {
  const keys = DESCRIPTION_KEYS[status]
  if (invoiceAmount.value !== null)
    return t(keys.invoice, { amount: invoiceAmount.value })
  return t(canManage ? keys.owner : keys.member)
})

function isOpening(action: PaymentRecoveryAction) {
  return isUpdatingPayment && chosenAction.value === action
}

function choose(action: PaymentRecoveryAction) {
  chosenAction.value = action
  if (action === 'pay_invoice') onPayInvoice?.()
  else onUpdatePayment()
}
</script>
