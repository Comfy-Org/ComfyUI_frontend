<template>
  <div
    role="meter"
    :aria-valuemin="0"
    :aria-valuemax="capacity.limit"
    :aria-valuenow="Math.min(capacity.running, capacity.limit)"
    :aria-label="
      t('queue.capacity.meterAria', {
        running: capacity.running,
        limit: capacity.limit,
        waiting: capacity.waiting,
      })
    "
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
            'h-1.5 w-2.5 rounded-full transition-colors duration-200',
            filled
              ? full
                ? 'bg-foreground'
                : 'bg-foreground/70'
              : 'bg-foreground/15',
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
        :class="
          cn(
            'absolute inset-y-0 left-0 rounded-full transition-[width] duration-200',
            full ? 'bg-foreground' : 'bg-foreground/70',
          )
        "
        :style="{ width: `${fillPercent}%` }"
      />
    </span>
    <span :class="cn('truncate', full && 'text-foreground')">
      {{
        capacity.limit === 1 && capacity.running <= 1
          ? t('queue.capacity.oneAtATime')
          : t(
              compact
                ? 'queue.capacity.meterCompact'
                : 'queue.capacity.meterLabel',
              {
                running: capacity.running,
                limit: capacity.limit,
              },
            )
      }}
    </span>
    <span v-if="!compact && capacity.waiting > 0" class="shrink-0">
      {{ t('queue.capacity.meterWaiting', { count: capacity.waiting }) }}
    </span>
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
const fillPercent = computed(() =>
  Math.min(100, Math.round((capacity.running / capacity.limit) * 100)),
)
</script>
