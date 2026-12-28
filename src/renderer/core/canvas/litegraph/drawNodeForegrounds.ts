import type {
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { vueNodeOpacity } from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'

interface ForegroundStyle {
  nodeOpacity: number
  outlineColor: string
}

const failedCallbacks = new WeakMap<
  LGraphNode,
  LGraphNode['onDrawForeground']
>()

function hasForeground(node: LGraphNode) {
  return (
    !!node.onDrawForeground &&
    failedCallbacks.get(node) !== node.onDrawForeground
  )
}

function renderedOpacity(node: LGraphNode, style: ForegroundStyle) {
  return vueNodeOpacity(
    { mode: node.mode, ghost: node.flags.ghost },
    style.nodeOpacity,
  )
}

function hideBehind(
  ctx: CanvasRenderingContext2D,
  node: LGraphNode,
  style: ForegroundStyle,
) {
  const [x, y, width, height] = node.boundingRect
  ctx.globalCompositeOperation = 'destination-out'
  ctx.globalAlpha = renderedOpacity(node, style)
  ctx.fillStyle = '#000'
  ctx.fillRect(x, y, width, height)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
}

function drawForeground(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  node: LGraphNode,
  style: ForegroundStyle,
) {
  ctx.save()
  ctx.translate(node.pos[0], node.pos[1])
  ctx.globalAlpha = renderedOpacity(node, style)
  ctx.font = canvas.inner_text_font
  ctx.strokeStyle = style.outlineColor
  canvas.current_node = node
  const { save, restore } = ctx
  let unmatchedSaves = 0
  ctx.save = () => {
    unmatchedSaves++
    save.call(ctx)
  }
  ctx.restore = () => {
    if (unmatchedSaves === 0) return
    unmatchedSaves--
    restore.call(ctx)
  }
  try {
    node.onDrawForeground?.(ctx, canvas, canvas.canvas)
  } catch (error) {
    failedCallbacks.set(node, node.onDrawForeground)
    canvas.setDirty(true)
    reportError(error, {
      surface: 'graph',
      errorType: 'error_rendering_node_foreground',
      tags: { node_type: node.type },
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
  style: ForegroundStyle,
): void {
  if (!canvas.visible_nodes.some(hasForeground)) return

  const graphSpace = ctx.getTransform()
  const previousNode = canvas.current_node
  let drewBelow = false
  for (const node of canvas.visible_nodes) {
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node, style)
    if (!hasForeground(node)) continue
    drawForeground(ctx, canvas, node, style)
    drewBelow = true
  }
  ctx.setTransform(graphSpace)
  canvas.current_node = previousNode
}
