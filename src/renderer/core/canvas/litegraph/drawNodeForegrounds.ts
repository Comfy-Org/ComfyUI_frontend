import type {
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { reportError } from '@comfyorg/telemetry/reportError'
import { themePx } from '@comfyorg/theme-core/themePresetSchema'

import { useThemeStore } from '@/platform/theme/themeStore'
import { nodesInRenderOrder } from '@/renderer/core/canvas/litegraph/arrangeForLegacyRender'
import { clipToNodeShape } from '@/renderer/core/canvas/litegraph/clipToNodeShape'
import { readNodePosition } from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { vueNodeOpacity } from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'

interface ForegroundStyle {
  nodeOpacity: number
  outlineColor: string
  roundRadius: number
  titleHeight: number
}

interface VueFrameStyle {
  radius: number
  collapsedHeight: number
}

const ROOT_FONT_SIZE_PX = 16

function vueFrameStyle(): VueFrameStyle {
  const tokens = useThemeStore().activeTheme.cssTokens
  const radius = tokens['node-radius'] ?? '0.75rem'
  const length = parseFloat(radius) || 0
  return {
    radius: radius.endsWith('rem') ? length * ROOT_FONT_SIZE_PX : length,
    collapsedHeight: themePx(tokens, 'node-header-height'),
  }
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

function frameMayBeVisible(
  node: LGraphNode,
  area: LGraphCanvas['visible_area'],
  titleHeight: number,
) {
  const bounds = node.renderArea
  return (
    bounds[0] < area[0] + area[2] &&
    bounds[0] + bounds[2] > area[0] &&
    bounds[1] - titleHeight < area[1] + area[3] &&
    bounds[1] + bounds[3] > area[1]
  )
}

function hideBehind(
  ctx: CanvasRenderingContext2D,
  node: LGraphNode,
  style: ForegroundStyle,
  frame: VueFrameStyle,
) {
  const [x, y] = readNodePosition(node)
  const [width, height] = node.renderingSize
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.roundRect(
    x,
    y - style.titleHeight,
    width,
    node.flags.collapsed ? frame.collapsedHeight : height + style.titleHeight,
    vueFrameRadii(node.shape, frame.radius),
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
  const { graph, visible_area: area } = canvas
  if (!graph || !canvas.visible_nodes.some(hasForeground)) return

  const graphSpace = ctx.getTransform()
  const previousNode = canvas.current_node
  const frame = vueFrameStyle()
  const visible = new Set(canvas.visible_nodes)
  let drewBelow = false
  for (const node of nodesInRenderOrder(graph)) {
    const culled = !visible.has(node)
    if (culled && !frameMayBeVisible(node, area, style.titleHeight)) continue
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node, style, frame)
    if (culled || !hasForeground(node)) continue
    drawForeground(ctx, canvas, node, style)
    drewBelow = true
  }
  ctx.setTransform(graphSpace)
  canvas.current_node = previousNode
}
