<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatUsd } from '@/platform/billing/subscription/utils/planTerms'

const { valueUsd, credits, bonusPercent, videoEstimate, yearly } = defineProps<{
  valueUsd: number
  credits: number
  bonusPercent: number
  videoEstimate: number
  yearly: boolean
}>()

const { t, n } = useI18n()

const creditCountLine = computed(() =>
  [
    t('subscription.creditCount', { count: n(credits) }),
    ...(bonusPercent > 0
      ? [t('subscription.creditBonus', { percent: bonusPercent })]
      : [])
  ].join(' · ')
)
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="flex items-center gap-2">
      <i class="icon-[lucide--coins] bg-credit" aria-hidden="true" />
      <span class="text-sm/normal font-bold tabular-nums">
        {{ formatUsd(valueUsd) }}
      </span>
      <span class="text-sm text-muted-foreground">
        {{
          t(
            yearly
              ? 'subscription.yearlyCredits'
              : 'subscription.monthlyCredits'
          )
        }}
      </span>
    </div>
    <span class="text-sm text-muted-foreground tabular-nums">
      {{ creditCountLine }}
    </span>
    <span class="text-sm text-muted-foreground">
      {{ t('subscription.videoEstimate', { count: n(videoEstimate) }) }}
    </span>
  </div>
</template>
