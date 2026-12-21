<template>
  <section
    class="flex flex-col gap-3 rounded-xl border border-credit/30 bg-credit/8 p-3"
    :aria-label="t('queue.capacity.planStripTitle')"
    data-testid="run-capacity-plan-strip"
  >
    <div class="flex items-center gap-2 text-sm/5 font-medium text-foreground">
      <i class="icon-[lucide--gauge] text-credit" aria-hidden="true" />
      {{ t('queue.capacity.planStripTitle') }}
    </div>
    <div class="flex items-center gap-2">
      <div
        v-for="column in columns"
        :key="column.label"
        :class="
          cn(
            'flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg p-2.5',
            column.next ? 'bg-background' : 'bg-transparent',
          )
        "
      >
        <span class="truncate text-xs/4 text-muted-foreground">
          {{ column.label }}
        </span>
        <span class="flex flex-wrap gap-0.5" aria-hidden="true">
          <span
            v-for="dot in column.dots"
            :key="dot"
            :class="
              cn(
                'h-1.5 w-2.5 rounded-full',
                column.next && dot > currentLimit
                  ? 'bg-credit'
                  : 'bg-foreground/60',
              )
            "
          />
        </span>
        <span class="text-[13px]/4 font-medium text-foreground tabular-nums">
          {{ t('queue.capacity.planStripLimit', { limit: column.limit }) }}
        </span>
      </div>
    </div>
    <p class="m-0 text-xs/4 text-muted-foreground">
      {{ t('queue.capacity.planStripNote') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { METER_SEGMENT_LIMIT } from './runCapacity'

const { currentLimit, planName, limit } = defineProps<{
  currentLimit: number
  planName: string
  limit: number
}>()

const { t } = useI18n()

const columns = computed(() => [
  {
    label: t('queue.capacity.planStripNow'),
    limit: currentLimit,
    dots: Math.min(currentLimit, METER_SEGMENT_LIMIT),
    next: false,
  },
  {
    label: planName,
    limit,
    dots: Math.min(limit, METER_SEGMENT_LIMIT),
    next: true,
  },
])
</script>
