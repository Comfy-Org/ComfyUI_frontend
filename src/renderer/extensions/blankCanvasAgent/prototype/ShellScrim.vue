<template>
  <Teleport to="#main-panel">
    <Transition v-bind="fade">
      <div
        v-if="shown"
        :class="cn('pointer-events-none fixed z-1', SCRIM_CLASS[scrim])"
        :style="cover"
        aria-hidden="true"
        data-testid="blank-canvas-agent-scrim"
      />
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { usePrototypeStates } from './prototypeStates'
import { useStartScreenArea } from './startScreenArea'

const SCRIM_CLASS = {
  '70': 'bg-background/70',
  '50': 'bg-background/50',
  '30': 'bg-background/30'
} as const

const { scrim, exit } = usePrototypeStates()
const cover = useStartScreenArea()
const { shown } = defineProps<{ shown: boolean }>()

const FADE =
  'transition-opacity duration-200 ease-out motion-reduce:transition-none'
// Fades in while the side panel slides out, and out while it slides back.
const fade = computed(() =>
  exit.value === 'animated'
    ? {
        enterActiveClass: FADE,
        enterFromClass: 'opacity-0',
        leaveActiveClass: FADE,
        leaveToClass: 'opacity-0'
      }
    : {}
)
</script>
