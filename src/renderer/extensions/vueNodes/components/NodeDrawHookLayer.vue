<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { ref, toRaw, useTemplateRef, watch, watchEffect } from 'vue'

import { onNodeFrame } from '@/lib/litegraph/src/canvas/nodeFrame'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  drawExtensionHooks,
  hasExtensionDrawHooks
} from '@/renderer/extensions/vueNodes/utils/nodeDrawHooks'
import { reportError } from '@comfyorg/telemetry/reportError'

const { node } = defineProps<{
  node: LGraphNode
}>()

const canvasStore = useCanvasStore()
const drawsOnNode = ref(hasExtensionDrawHooks(node))
const layer = useTemplateRef<HTMLCanvasElement>('layer')
const { width, height } = useElementSize(layer)
const reportedNodeTypes = new Set<string>()

watch([width, height], () => canvasStore.canvas?.setDirty(true))

function fitBitmap(element: HTMLCanvasElement, pixelRatio: number) {
  const bitmapWidth = Math.ceil(width.value * pixelRatio)
  const bitmapHeight = Math.ceil(height.value * pixelRatio)
  if (element.width !== bitmapWidth) element.width = bitmapWidth
  if (element.height !== bitmapHeight) element.height = bitmapHeight
}

function reportDrawFailure(node: LGraphNode, error: unknown) {
  if (reportedNodeTypes.has(node.type)) return
  reportedNodeTypes.add(node.type)
  reportError(error, {
    surface: 'graph',
    errorType: 'failure_invoking_node_draw_hook',
    tags: { node_type: node.type }
  })
}

function draw(node: LGraphNode) {
  drawsOnNode.value = hasExtensionDrawHooks(node)
  const element = layer.value
  const canvas = canvasStore.canvas
  const ctx = element?.getContext('2d')
  if (!element || !canvas || !ctx) return

  const pixelRatio = canvas.ds.scale * canvas.dpr
  fitBitmap(element, pixelRatio)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, element.width, element.height)
  ctx.setTransform(
    pixelRatio,
    0,
    0,
    pixelRatio,
    0,
    LiteGraph.NODE_TITLE_HEIGHT * pixelRatio
  )
  try {
    drawExtensionHooks(node, ctx, canvas)
  } catch (error) {
    reportDrawFailure(node, error)
  }
}

watchEffect((onCleanup) => {
  const target = toRaw(node)
  onCleanup(onNodeFrame(target, () => draw(target)))
})
</script>

<template>
  <canvas
    v-if="drawsOnNode"
    ref="layer"
    data-testid="node-draw-hook-layer"
    class="pointer-events-none absolute top-0 left-0 size-full"
  />
</template>
