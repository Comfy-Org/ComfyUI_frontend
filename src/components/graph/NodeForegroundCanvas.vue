<template>
  <canvas
    ref="surface"
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 size-full"
  />
</template>

<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { vueNodeOpacity } from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'
import { reportError } from '@comfyorg/telemetry/reportError'

const { canvas } = defineProps<{ canvas: LGraphCanvas }>()
const surface = useTemplateRef<HTMLCanvasElement>('surface')
const failedNodes = new WeakSet<LGraphNode>()

function hasForeground(node: LGraphNode) {
  return !!node.onDrawForeground && !failedNodes.has(node)
}

function inStackingOrder(canvas: LGraphCanvas): LGraphNode[] {
  const rootGraphId = canvas.graph?.rootGraph.id
  const zIndex = new Map(
    canvas.visible_nodes.map((node) => [
      node,
      (rootGraphId &&
        layoutStore.getNodeLayout(rootGraphId, node.id)?.zIndex) ||
        0
    ])
  )
  return [...canvas.visible_nodes].sort(
    (a, b) => (zIndex.get(a) ?? 0) - (zIndex.get(b) ?? 0)
  )
}

function renderedOpacity(node: LGraphNode) {
  return vueNodeOpacity(
    { mode: node.mode, ghost: node.flags.ghost },
    LiteGraph.nodeOpacity
  )
}

function hideBehind(ctx: CanvasRenderingContext2D, node: LGraphNode) {
  const [x, y, width, height] = node.boundingRect
  ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = renderedOpacity(node)
  ctx.fillStyle = '#000'
  ctx.fillRect(x, y, width, height)
  ctx.globalCompositeOperation = 'source-over'
}

function drawForeground(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  node: LGraphNode
) {
  ctx.save()
  ctx.translate(node.pos[0], node.pos[1])
  ctx.globalAlpha = renderedOpacity(node)
  ctx.font = canvas.inner_text_font
  ctx.strokeStyle = LiteGraph.NODE_BOX_OUTLINE_COLOR
  canvas.current_node = node
  const { save, restore } = ctx
  let unmatchedSaves = 0
  ctx.save = () => {
    unmatchedSaves++
    save.call(ctx)
  }
  ctx.restore = () => {
    unmatchedSaves--
    restore.call(ctx)
  }
  try {
    node.onDrawForeground?.(ctx, canvas, canvas.canvas)
  } catch (error) {
    failedNodes.add(node)
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_drawing_node_foreground',
      tags: { node_type: node.type }
    })
  } finally {
    ctx.save = save
    ctx.restore = restore
    for (; unmatchedSaves > 0; unmatchedSaves--) ctx.restore()
    ctx.restore()
  }
}

function drawForegrounds(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  painted: boolean
): boolean {
  const element = ctx.canvas
  const drawing = canvas.visible_nodes.some(hasForeground)
  ctx.resetTransform()
  if (painted || drawing) ctx.clearRect(0, 0, element.width, element.height)
  if (!drawing) return false

  const scale = element.width / (element.clientWidth || 1)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  canvas.ds.toCanvasContext(ctx)
  const graphSpace = ctx.getTransform()
  const previousNode = canvas.current_node
  let drewBelow = false
  for (const node of inStackingOrder(canvas)) {
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node)
    if (!hasForeground(node)) continue
    drawForeground(ctx, canvas, node)
    drewBelow = true
  }
  canvas.current_node = previousNode
  return true
}

watch(
  [() => canvas, surface],
  ([canvas, element], _, onCleanup) => {
    const ctx = element?.getContext('2d')
    if (!element || !ctx) return
    let painted = false
    onCleanup(
      onCanvasFrame(canvas, 'draw', () => {
        const { width, height } = canvas.canvas
        if (element.width !== width || element.height !== height) {
          element.width = width
          element.height = height
          painted = false
        }
        painted = drawForegrounds(ctx, canvas, painted)
      })
    )
    canvas.setDirty(true)
  },
  { flush: 'post', immediate: true }
)
</script>
