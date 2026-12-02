<template>
  <Teleport to="#main-panel">
    <div
      :class="cn('pointer-events-none fixed z-1', SCRIM_CLASS[scrim])"
      :style="cover"
      aria-hidden="true"
      data-testid="blank-canvas-agent-scrim"
    />
  </Teleport>
</template>

<script setup lang="ts">
import { useElementBounding } from '@vueuse/core'
import { computed } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { usePrototypeStates } from './prototypeStates'

const SCRIM_CLASS = {
  '70': 'bg-background/70',
  '50': 'bg-background/50',
  '30': 'bg-background/30'
} as const
const { scrim } = usePrototypeStates()

const mainPanel = useElementBounding(() =>
  document.getElementById('main-panel')
)

const cover = computed(() => ({
  top: `${mainPanel.top.value}px`,
  left: `${mainPanel.left.value}px`,
  width: `${mainPanel.width.value}px`,
  height: `${mainPanel.height.value}px`
}))
</script>
