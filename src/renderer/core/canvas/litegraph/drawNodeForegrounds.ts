import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { vueNodeOpacity } from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'

interface ForegroundStyle {
  nodeOpacity: number
  outlineColor: string
  selectedTitleColor: string
}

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

function renderedOpacity(node: LGraphNode, style: ForegroundStyle) {
  return vueNodeOpacity(
    { mode: node.mode, ghost: node.flags.ghost },
    style.nodeOpacity
  )
}

function hideBehind(
  ctx: CanvasRenderingContext2D,
  node: LGraphNode,
  style: ForegroundStyle
) {
  const [x, y, width, height] = node.boundingRect
  ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = renderedOpacity(node, style)
  ctx.fillStyle = '#000'
  ctx.fillRect(x, y, width, height)
  ctx.globalCompositeOperation = 'source-over'
}

function drawForeground(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  node: LGraphNode,
  style: ForegroundStyle
) {
  ctx.save()
  ctx.translate(node.pos[0], node.pos[1])
  ctx.globalAlpha = renderedOpacity(node, style)
  ctx.font = node.titleFontStyle
  ctx.fillStyle = canvas.selectedItems.has(node)
    ? style.selectedTitleColor
    : node.constructor.title_text_color || canvas.node_title_color
  ctx.strokeStyle = style.outlineColor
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

/** Draws each visible node's `onDrawForeground` in graph space, hiding it under nodes stacked above. */
export function drawNodeForegrounds(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  style: ForegroundStyle
): void {
  if (!canvas.visible_nodes.some(hasForeground)) return

  const graphSpace = ctx.getTransform()
  const previousNode = canvas.current_node
  let drewBelow = false
  for (const node of inStackingOrder(canvas)) {
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node, style)
    if (!hasForeground(node)) continue
    drawForeground(ctx, canvas, node, style)
    drewBelow = true
  }
  ctx.setTransform(graphSpace)
  canvas.current_node = previousNode
}
