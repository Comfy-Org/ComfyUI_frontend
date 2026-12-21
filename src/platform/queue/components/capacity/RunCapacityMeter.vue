<template>
  <div
    role="meter"
    :aria-valuemin="0"
    :aria-valuemax="capacity.limit"
    :aria-valuenow="valueNow"
    :aria-label="ariaLabel"
    class="flex min-w-0 items-center gap-2 text-xs/4 text-muted-foreground tabular-nums"
    data-testid="run-capacity-meter"
  >
    <span
      v-if="segments.length"
      class="flex shrink-0 items-center gap-0.5"
      aria-hidden="true"
    >
      <span
        v-for="(filled, slot) in segments"
        :key="slot"
        :class="
          cn(
            'h-1.5 w-2.5 rounded-full',
            filled ? fillClass : 'bg-foreground/15',
          )
        "
        data-testid="run-capacity-segment"
        :data-filled="filled"
      />
    </span>
    <span
      v-else
      class="relative h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-foreground/15"
      aria-hidden="true"
    >
      <span
        :class="cn('absolute inset-y-0 left-0 rounded-full', fillClass)"
        :style="{ width: `${fillPercent}%` }"
        data-testid="run-capacity-bar"
      />
    </span>
    <span :class="cn('truncate', full && 'text-foreground')">{{ label }}</span>
    <span v-if="waitingLabel" class="shrink-0">{{ waitingLabel }}</span>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from './runCapacity'
import { isAtCapacity, meterSegments } from './runCapacity'

const { capacity, compact = false } = defineProps<{
  capacity: RunCapacity
  compact?: boolean
}>()

const { t } = useI18n()

const segments = computed(() => meterSegments(capacity))
const full = computed(() => isAtCapacity(capacity))
const fillClass = computed(() =>
  full.value ? 'bg-foreground' : 'bg-foreground/70',
)
const valueNow = computed(() => Math.min(capacity.running, capacity.limit))
const fillPercent = computed(() =>
  Math.round((valueNow.value / capacity.limit) * 100),
)

const label = computed(() => {
  const counts = { running: capacity.running, limit: capacity.limit }
  if (capacity.limit === 1 && capacity.running <= 1)
    return t('queue.capacity.oneAtATime')
  return compact
    ? t('queue.capacity.meterCompact', counts)
    : t('queue.capacity.meterLabel', counts)
})

const waitingLabel = computed(() =>
  compact || capacity.waiting === 0
    ? ''
    : t('queue.capacity.meterWaiting', { count: capacity.waiting }),
)

const ariaLabel = computed(() =>
  t('queue.capacity.meterAria', {
    running: capacity.running,
    limit: capacity.limit,
    waiting: capacity.waiting,
  }),
)
</script>
