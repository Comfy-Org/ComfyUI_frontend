<template>
  <svg
    v-if="phase === 'building' && progressStyle === 'ring'"
    viewBox="0 0 20 20"
    class="size-4 -rotate-90"
    aria-hidden="true"
    data-testid="publish-progress-ring"
  >
    <circle
      cx="10"
      cy="10"
      :r="RADIUS"
      fill="none"
      stroke="currentColor"
      stroke-opacity="0.25"
      stroke-width="2.5"
    />
    <circle
      cx="10"
      cy="10"
      :r="RADIUS"
      fill="none"
      stroke="currentColor"
      stroke-width="2.5"
      stroke-linecap="round"
      :stroke-dasharray="CIRCUMFERENCE"
      :stroke-dashoffset="CIRCUMFERENCE * (1 - progress)"
      class="transition-[stroke-dashoffset] duration-300"
    />
  </svg>
  <i
    v-else-if="phase === 'building' && progressStyle === 'spinner'"
    class="icon-[lucide--loader-circle] animate-spin"
    aria-hidden="true"
  />
  <i
    v-else-if="phase === 'failed'"
    class="icon-[lucide--circle-alert] text-destructive"
    aria-hidden="true"
  />
  <i
    v-else-if="phase === 'ready'"
    class="icon-[lucide--user-plus]"
    aria-hidden="true"
  />
  <i v-else :class="iconClass" aria-hidden="true" />
</template>

<script setup lang="ts">
import type {
  ProgressStyle,
  PublishPhase
} from '@/platform/workflow/publish/publishPrototype'

const RADIUS = 8
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

const { phase, progressStyle, progress, iconClass } = defineProps<{
  phase: PublishPhase
  progressStyle: ProgressStyle
  progress: number
  iconClass: string
}>()
</script>
