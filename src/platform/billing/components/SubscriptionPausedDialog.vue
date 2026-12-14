<template>
  <AppDialogPanel size="compact" class="w-90 max-w-full" @close="onClose">
    <template #title>
      {{ $t(titleKey) }}
    </template>

    <p class="m-0 font-inter text-sm text-muted-foreground">
      {{ $t(descriptionKey) }}
    </p>

    <template #footer>
      <Button
        :variant="canManage ? 'inverted' : 'secondary'"
        size="lg"
        :disabled="canManage && isUpdatingPayment"
        @click="canManage ? onUpdatePayment() : onClose()"
      >
        <i
          v-if="canManage && isUpdatingPayment"
          class="icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none"
        />
        {{ ctaLabel }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

const {
  canManage,
  status,
  isUpdatingPayment = false,
  payInvoiceAmount = null,
  onClose,
  onUpdatePayment
} = defineProps<{
  canManage: boolean
  status: 'paused' | 'payment_failed'
  isUpdatingPayment?: boolean
  payInvoiceAmount?: string | null
  onClose: () => void
  onUpdatePayment: () => void
}>()

const { t } = useI18n()

const ctaLabel = computed(() => {
  if (!canManage) return t('subscription.paymentRecovery.memberCta')
  return payInvoiceAmount
    ? t('subscription.paymentRecovery.payInvoiceCta', {
        amount: payInvoiceAmount
      })
    : t('subscription.paymentRecovery.ownerCta')
})

const titleKey = computed(() =>
  status === 'payment_failed'
    ? canManage
      ? 'subscription.paymentRecovery.paymentFailedOwnerTitle'
      : 'subscription.paymentRecovery.paymentFailedMemberTitle'
    : 'subscription.paymentRecovery.title'
)

const descriptionKey = computed(() =>
  canManage
    ? status === 'payment_failed'
      ? 'subscription.paymentRecovery.paymentFailedOwnerDescription'
      : 'subscription.paymentRecovery.ownerDescription'
    : status === 'payment_failed'
      ? 'subscription.paymentRecovery.paymentFailedMemberDescription'
      : 'subscription.paymentRecovery.memberDescription'
)
</script>
