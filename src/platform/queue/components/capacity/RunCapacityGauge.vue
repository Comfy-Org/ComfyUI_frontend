<template>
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
      :class="
        cn(
          'absolute inset-y-0 left-0 rounded-full transition-[width] duration-200',
          fillClass,
        )
      "
      :style="{ width: `${fillPercent}%` }"
      data-testid="run-capacity-bar"
    />
  </span>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import type { RunCapacity } from './runCapacity'
import { isAtCapacity, meterSegments } from './runCapacity'

const { capacity } = defineProps<{ capacity: RunCapacity }>()

const segments = computed(() => meterSegments(capacity))
const fillClass = computed(() =>
  isAtCapacity(capacity) ? 'bg-foreground' : 'bg-foreground/70',
)
const fillPercent = computed(() =>
  Math.round(
    (Math.min(capacity.running, capacity.limit) / capacity.limit) * 100,
  ),
)
</script>
