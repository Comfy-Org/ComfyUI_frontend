<template>
  <div
    ref="layer"
    class="absolute top-0 left-0 origin-top-left"
    data-testid="agent-highlight-outlines"
  >
    <AgentNodeOutline
      v-for="{ nodeId, bounds } in outlines"
      :key="nodeId"
      :bounds
      :scale
    />
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'

import type { Point } from './agentEditGeometry'
import AgentNodeOutline from './AgentNodeOutline.vue'
import type { NodeOutline } from './useAgentHighlight'

const { outlines, origin, scale, stretch } = defineProps<{
  outlines: readonly NodeOutline[]
  origin: Point
  scale: number
  stretch: number
}>()

const layer = useTemplateRef<HTMLElement>('layer')
const { setTransform } = useCompositedTransform(layer)

watch(
  [() => origin.x, () => origin.y, () => stretch, layer],
  ([x, y, stretch]) =>
    setTransform(
      `translate(${snapToDevicePixel(x)}px, ${snapToDevicePixel(y)}px) scale(${stretch})`,
    ),
  { immediate: true, flush: 'post' },
)

function snapToDevicePixel(position: number): number {
  return Math.round(position * devicePixelRatio) / devicePixelRatio
}
</script>
