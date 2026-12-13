<template>
  <div
    v-if="isPaused"
    role="status"
    class="flex flex-col gap-3 rounded-xl border border-border bg-background p-3 sm:flex-row sm:items-center sm:gap-2"
    data-testid="billing-paused-banner"
  >
    <div class="flex min-w-0 flex-1 flex-col gap-2">
      <div class="flex items-center gap-2">
        <i
          :class="
            paused.muted
              ? 'icon-[lucide--circle-alert] text-muted-foreground'
              : 'icon-[lucide--triangle-alert] text-warning'
          "
        />
        <span class="text-sm text-foreground">{{ $t(paused.titleKey) }}</span>
      </div>
      <p class="m-0 pl-6 text-sm text-muted-foreground">
        {{ $t(paused.bodyKey) }}
      </p>
    </div>
    <Button
      v-if="paused.action === 'updatePayment'"
      variant="inverted"
      size="md"
      class="shrink-0"
      :loading="isUpdatingPayment"
      @click="updatePayment('billing_tab_banner')"
    >
      {{ $t('workspacePanel.billingStatus.updatePayment') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import {
  pausedBannerCopy,
  usePausedBanner
} from '@/platform/billing/composables/usePausedBanner'
import { usePaymentRecoveryDialog } from '@/platform/billing/composables/usePaymentRecoveryDialog'

const { canManageBilling } = defineProps<{
  canManageBilling: boolean
}>()

const { isPaused } = usePausedBanner()
const paused = computed(() => pausedBannerCopy(canManageBilling))
const { updatePayment, reportShownWhile, isUpdatingPayment } =
  usePaymentRecoveryDialog()
reportShownWhile('billing_tab_banner', isPaused)
</script>
