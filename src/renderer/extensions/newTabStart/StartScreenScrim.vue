<template>
  <Teleport to="#main-panel">
    <Transition
      enter-active-class="transition-opacity duration-200 ease-out motion-reduce:transition-none"
      enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-200 ease-out motion-reduce:transition-none"
      leave-to-class="opacity-0"
    >
      <div
        v-if="shown"
        class="pointer-events-none fixed z-1 bg-background/50"
        :style="area"
        aria-hidden="true"
        data-testid="new-tab-start-scrim"
      />
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { useStartScreenArea } from './useStartScreenArea'

/**
 * Dims the whole canvas area, side panel space included, while the start
 * screen shows. It fades in while the side panel slides out, and out while
 * the panel slides back.
 */
const { shown } = defineProps<{ shown: boolean }>()
const area = useStartScreenArea()
</script>
