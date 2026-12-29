import type {
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useThemeStore } from '@/platform/theme/themeStore'
import { clipToNodeShape } from '@/renderer/core/canvas/litegraph/clipToNodeShape'
import { readNodePosition } from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { vueNodeOpacity } from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'

interface ForegroundStyle {
  nodeOpacity: number
  outlineColor: string
  roundRadius: number
  titleHeight: number
}

const ROOT_FONT_SIZE_PX = 16

function vueNodeRadius() {
  const token =
    useThemeStore().activeTheme.cssTokens['node-radius'] ?? '0.75rem'
  const length = parseFloat(token) || 0
  return token.endsWith('rem') ? length * ROOT_FONT_SIZE_PX : length
}

function vueFrameRadii(shape: RenderShape | undefined, radius: number) {
  if (shape === RenderShape.BOX) return [0]
  if (shape === RenderShape.CARD) return [radius, 0, radius, 0]
  return [radius]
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
  radius: number,
) {
  const [x, boundsTop, width, boundsHeight] = node.boundingRect
  const top = readNodePosition(node)[1] - style.titleHeight
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.roundRect(
    x,
    top,
    width,
    boundsTop + boundsHeight - top,
    vueFrameRadii(node.shape, radius),
  )
  ctx.fill()
  ctx.beginPath()
  ctx.globalCompositeOperation = 'source-over'
}

function drawForeground(
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas,
  node: LGraphNode,
  style: ForegroundStyle,
) {
  const hook = node.onDrawForeground
  if (!hook) return
  const [x, y] = readNodePosition(node)
  ctx.save()
  ctx.translate(x, y)
  if (node.clip_area)
    clipToNodeShape(
      ctx,
      node.renderingShape,
      node.renderingSize,
      style.roundRadius,
    )
  ctx.beginPath()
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
    hook.call(node, ctx, canvas, canvas.canvas)
  } catch (error) {
    failedCallbacks.set(node, hook)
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
    ctx.beginPath()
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
  const radius = vueNodeRadius()
  let drewBelow = false
  for (const node of canvas.visible_nodes) {
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node, style, radius)
    if (!hasForeground(node)) continue
    drawForeground(ctx, canvas, node, style)
    drewBelow = true
  }
  ctx.setTransform(graphSpace)
  canvas.current_node = previousNode
}
