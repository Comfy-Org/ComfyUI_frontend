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
      :glow-id="glowIdOf(nodeId)"
    />
  </div>
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { useTemplateRef, watch } from 'vue'

import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'

import type { Point } from './agentEditGeometry'
import AgentNodeOutline from './AgentNodeOutline.vue'
import type { NodeOutline } from './useAgentHighlight'

const { outlines, origin, scale, stretch, glowIdOf } = defineProps<{
  outlines: readonly NodeOutline[]
  /** Where the canvas origin is on screen. Moving the view moves all outlines at once, without laying them out again. */
  origin: Point
  /** The zoom to lay the outlines out for. */
  scale: number
  /** Scales everything on top of that, borders included. */
  stretch: number
  glowIdOf: (nodeId: NodeId) => number | undefined
}>()

const layer = useTemplateRef<HTMLElement>('layer')
const { setTransform } = useCompositedTransform(layer)

watch(
  [() => origin.x, () => origin.y, () => stretch, layer],
  ([x, y, stretch]) =>
    setTransform(
      `translate(${toDevicePixel(x)}px, ${toDevicePixel(y)}px) scale(${stretch})`,
    ),
  { immediate: true, flush: 'post' },
)

/** Between two pixels the outlines would look blurred. */
function toDevicePixel(position: number): number {
  return Math.round(position * devicePixelRatio) / devicePixelRatio
}
</script>
