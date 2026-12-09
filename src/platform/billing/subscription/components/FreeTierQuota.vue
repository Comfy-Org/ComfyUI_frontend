<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { formatMaxRuntime } from '@/platform/billing/subscription/utils/planTerms'
import { FREE_TIER_TERMS } from '@comfyorg/account-ui/billing/catalog'

const DOT_COLORS = ['bg-destructive', 'bg-warning', 'bg-success']

const { isFreeTier } = useBillingContext()
const { showSubscriptionDialog } = useSubscriptionPaywall()
const { t } = useI18n()
const duration = formatMaxRuntime(FREE_TIER_TERMS.maxRuntimeMinutes, t)
const { available, hasInvalidNodes, maxAvailable, quotaEnabled } =
  useFreeTierQuota()

const dotColor = computed(() => {
  const ratio = maxAvailable.value ? available.value / maxAvailable.value : 0
  return DOT_COLORS[
    Math.min(Math.floor(ratio * DOT_COLORS.length), DOT_COLORS.length - 1)
  ]
})
const label = computed(() =>
  t('actionbar.freeTierRuns', {
    available: available.value,
    MAX_AVAILABLE: maxAvailable.value
  })
)
</script>
<template>
  <div
    v-if="quotaEnabled && isFreeTier"
    class="mt-2 w-full cursor-pointer border-t border-border/50 bg-background px-4 pt-2 select-none"
    data-testid="free-tier-quota"
    @click="showSubscriptionDialog({ reason: 'free_tier_quota' })"
  >
    <div
      v-if="hasInvalidNodes"
      class="flex w-full items-center justify-center gap-2"
    >
      <i class="icon-[lucide--coins] bg-credit" />
      {{ t('actionbar.freeTierPartner') }}
    </div>
    <div v-else class="flex w-full items-center justify-between gap-3">
      <div class="flex shrink-0 gap-2" :aria-label="label" role="img">
        <div
          v-for="index in maxAvailable"
          :key="index"
          :class="
            cn(
              'size-1.5 rounded-full',
              index > available ? 'bg-muted' : dotColor
            )
          "
        />
      </div>
      <div class="flex items-baseline gap-1.5 whitespace-nowrap">
        <span v-text="label" />
        <span class="text-muted-foreground" aria-hidden="true">·</span>
        <span
          class="text-xs text-muted-foreground"
          data-testid="free-tier-max-duration"
          :title="t('actionbar.freeTierMaxDurationHint', { duration })"
          v-text="t('actionbar.freeTierMaxDuration', { duration })"
        />
      </div>
    </div>
  </div>
</template>
