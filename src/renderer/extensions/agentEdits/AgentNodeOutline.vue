<template>
  <div
    class="absolute border-2 border-foreground/40"
    :style="{
      left: `${bounds[0] * scale - OUTLINE_GAP}px`,
      top: `${bounds[1] * scale - OUTLINE_GAP}px`,
      width: `${bounds[2] * scale + OUTLINE_GAP * 2}px`,
      height: `${bounds[3] * scale + OUTLINE_GAP * 2}px`,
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
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { computed } from 'vue'

import { OUTLINE_GAP } from './agentEditGeometry'

const NODE_RADIUS = 12

const { bounds, scale, glowId } = defineProps<{
  bounds: ReadOnlyRect
  scale: number
  /** The outline brightens once each time this gets a new value. */
  glowId?: number
}>()

const borderRadius = computed(() => `${NODE_RADIUS * scale + OUTLINE_GAP}px`)
</script>
