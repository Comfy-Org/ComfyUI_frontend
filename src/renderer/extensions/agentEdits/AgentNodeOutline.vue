<template>
  <div
    class="absolute border-2 border-foreground/50"
    :style="{
      left: `${bounds[0] * scale - OUTLINE_GAP}px`,
      top: `${bounds[1] * scale - OUTLINE_GAP}px`,
      width: `${bounds[2] * scale + OUTLINE_GAP * 2}px`,
      height: `${bounds[3] * scale + OUTLINE_GAP * 2}px`,
      borderRadius,
    }"
    data-testid="agent-highlight-outline"
  />
</template>

<script setup lang="ts">
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { computed } from 'vue'

import { OUTLINE_GAP } from './agentEditGeometry'

const NODE_RADIUS = 12

const { bounds, scale } = defineProps<{
  bounds: ReadOnlyRect
  scale: number
}>()

const borderRadius = computed(() => `${NODE_RADIUS * scale + OUTLINE_GAP}px`)
</script>
