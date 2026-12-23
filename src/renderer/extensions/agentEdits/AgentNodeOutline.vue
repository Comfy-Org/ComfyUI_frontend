<template>
  <div
    class="absolute border-2 border-foreground/40"
    :style="{
      left: `${rect.x - OUTLINE_GAP}px`,
      top: `${rect.y - OUTLINE_GAP}px`,
      width: `${rect.width + OUTLINE_GAP * 2}px`,
      height: `${rect.height + OUTLINE_GAP * 2}px`,
      borderRadius,
    }"
    data-testid="agent-highlight-outline"
  >
    <div
      v-if="glowId !== undefined"
      :key="glowId"
      class="absolute -inset-0.5 animate-out border-2 border-foreground duration-700 ease-in fade-out-0 fill-mode-forwards"
      :style="{ borderRadius }"
      data-testid="agent-highlight-glow"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { ScreenRect } from './agentEditGeometry'

const OUTLINE_GAP = 4
const NODE_RADIUS = 12

const { rect, scale, glowId } = defineProps<{
  rect: ScreenRect
  scale: number
  /** The outline brightens once each time this gets a new value. */
  glowId?: number
}>()

const borderRadius = computed(() => `${NODE_RADIUS * scale + OUTLINE_GAP}px`)
</script>
