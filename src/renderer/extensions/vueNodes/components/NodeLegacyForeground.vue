<template>
  <canvas
    ref="surface"
    aria-hidden="true"
    class="pointer-events-none absolute left-0 z-10"
    :style="{ top: `${LiteGraph.NODE_TITLE_HEIGHT}px` }"
  />
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { reportError } from '@comfyorg/telemetry/reportError'

const { node } = defineProps<{ node: LGraphNode }>()
const surface = useTemplateRef<HTMLCanvasElement>('surface')
const canvasStore = useCanvasStore()

watch(
  [() => canvasStore.canvas, surface, () => node],
  ([canvas, element, host], _, onCleanup) => {
    if (!canvas || !element) return
    const ctx = element.getContext('2d')
    if (!ctx) return
    let failed = false
    onCleanup(
      onCanvasFrame(canvas, 'draw', () => {
        if (failed || !canvas.isNodeVisible(host)) return
        const [width, height] = host.size
        const ratio = window.devicePixelRatio
        element.width = Math.ceil(width * ratio)
        element.height = Math.ceil(height * ratio)
        element.style.width = `${width}px`
        element.style.height = `${height}px`
        ctx.scale(ratio, ratio)
        ctx.font = canvas.inner_text_font
        ctx.strokeStyle = LiteGraph.NODE_BOX_OUTLINE_COLOR
        const previousNode = canvas.current_node
        canvas.current_node = host
        try {
          host.onDrawForeground?.(ctx, canvas, canvas.canvas)
        } catch (error) {
          failed = true
          reportError(error, {
            surface: 'graph',
            errorType: 'failure_drawing_node_foreground',
            tags: { node_type: host.type }
          })
        } finally {
          canvas.current_node = previousNode
        }
      })
    )
    canvas.setDirty(true)
  },
  { flush: 'post' }
)
</script>
