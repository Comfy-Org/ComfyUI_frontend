<template>
  <span
    :class="
      cn(
        'pointer-events-none absolute inset-y-0 left-0 -z-10 bg-primary/20 transition-[width] duration-500',
        pulse && 'animate-pulse',
      )
    "
    :style="{ width: `${percent}%` }"
    aria-hidden="true"
    data-testid="deployment-row-progress"
  />
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

const { percent, pulse } = defineProps<{
  percent: number
  pulse: boolean
}>()
</script>
