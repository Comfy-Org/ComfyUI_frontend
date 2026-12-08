<template>
  <canvas
    ref="layerRef"
    data-testid="link-lights-canvas"
    class="pointer-events-none absolute inset-0 size-full"
  />
</template>

<script setup lang="ts">
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

import { useTemplateRef, watchEffect } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import { linkLightsLayer } from '@/renderer/core/canvas/litegraph/linkLightsLayer'

const { canvas } = defineProps<{
  canvas: LGraphCanvas
}>()

const layerRef = useTemplateRef('layerRef')

watchEffect((onCleanup) => {
  if (!layerRef.value) return
  const layer = linkLightsLayer(layerRef.value, canvas)
  const stopBeforeDraw = onCanvasFrame(canvas, 'update', layer.beforeDraw)
  const stopAfterDraw = onCanvasFrame(canvas, 'present', layer.afterDraw)
  onCleanup(() => {
    stopBeforeDraw()
    stopAfterDraw()
  })
})
</script>
