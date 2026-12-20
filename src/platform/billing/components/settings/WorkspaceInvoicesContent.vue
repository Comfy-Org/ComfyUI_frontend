<template>
  <div class="flex min-h-0 flex-1 flex-col gap-4">
    <div v-if="isLoading && !subscription" class="rounded-2xl border p-6">
      <div class="flex items-center gap-2 py-4 text-muted-foreground">
        <i
          class="icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none"
        />
        <span>{{ $t('g.loading') }}</span>
      </div>
    </div>

    <div
      v-else-if="error && !subscription"
      class="flex flex-col items-start gap-3 rounded-2xl border p-6"
    >
      <div class="flex items-center gap-2 text-muted-foreground">
        <i class="icon-[lucide--circle-alert] text-destructive" />
        <span class="text-sm">{{ $t('subscription.planLoadError') }}</span>
      </div>
      <Button
        variant="secondary"
        size="lg"
        class="font-normal"
        :loading="isLoading"
        @click="handleRetry"
      >
        {{ $t('subscription.planLoadErrorRetry') }}
      </Button>
    </div>

    <div
      v-else
      class="flex flex-col gap-4 rounded-2xl border border-border/60 p-4 @2xl:flex-row @2xl:items-center @2xl:justify-between"
    >
      <div v-if="upcomingAmount" class="flex flex-col gap-2">
        <span class="text-sm text-muted-foreground">
          {{ $t('workspacePanel.invoices.nextInvoice') }}
        </span>
        <p class="m-0 text-2xl font-semibold text-foreground">
          {{ upcomingAmount }}
          <span class="text-base font-normal">
            {{ $t('workspacePanel.invoices.usd') }}
          </span>
        </p>
      </div>
      <Button
        variant="secondary"
        size="lg"
        class="@2xl:ml-auto"
        :loading="isOpeningHistory"
        @click="openHistory"
      >
        {{ $t('workspacePanel.invoices.fullHistory') }}
        <i class="icon-[lucide--external-link]" />
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useNextInvoice } from '@/platform/billing/composables/useNextInvoice'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { formatUsdCents } from '@/utils/numberUtil'

const { locale } = useI18n()
const { toastErrorHandler } = useErrorHandling()
const {
  billingStatus,
  subscription,
  isLoading,
  error,
  initialize,
  manageSubscription,
} = useBillingContext()
const { nextInvoice } = useNextInvoice()

const upcomingAmount = computed(() => {
  if (billingStatus.value === 'paused') return null

  const invoice = nextInvoice.value
  return invoice ? formatUsdCents(locale.value, invoice.amountCents) : null
})

const isOpeningHistory = ref(false)

function openHistory() {
  if (isOpeningHistory.value) return

  isOpeningHistory.value = true
  void manageSubscription()
    .catch(toastErrorHandler)
    .finally(() => {
      isOpeningHistory.value = false
    })
}

function handleRetry() {
  void initialize().catch(() => undefined)
}
</script>
