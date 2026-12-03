<template>
  <Teleport to="#main-panel">
    <Transition v-bind="fade">
      <div
        v-if="shown && !noScrim"
        class="pointer-events-none fixed z-1 bg-background/20"
        :style="cover"
        aria-hidden="true"
        data-testid="blank-canvas-agent-scrim"
      />
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { usePrototypeStates } from './prototypeStates'
import { useStartScreenArea } from './startScreenArea'

const { exit, version, scrim } = usePrototypeStates()
const cover = useStartScreenArea()
const { shown } = defineProps<{ shown: boolean }>()
// Version B can drop the scrim so the canvas shows at full strength.
const noScrim = computed(() => version.value === 'b' && scrim.value === 'none')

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
