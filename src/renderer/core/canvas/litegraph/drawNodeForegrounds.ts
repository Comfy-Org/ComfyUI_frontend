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

type FrameRadius = number | DOMPointInit

type FrameRect = [x: number, y: number, width: number, height: number]

interface VueFrameStyle {
  radius: (width: number, height: number) => FrameRadius
  collapsedHeight: number
}

const ROOT_FONT_SIZE_PX = 16

function frameRadius(token: string): VueFrameStyle['radius'] {
  const length = Math.max(0, parseFloat(token) || 0)
  if (token.endsWith('%'))
    return (width, height) => ({
      x: (width * length) / 100,
      y: (height * length) / 100,
    })
  const px = token.endsWith('rem') ? length * ROOT_FONT_SIZE_PX : length
  return () => px
}

function vueFrameStyle(): VueFrameStyle {
  const tokens = useThemeStore().activeTheme.cssTokens
  return {
    radius: frameRadius(tokens['node-radius'] ?? '0.75rem'),
    collapsedHeight: themePx(tokens, 'node-header-height'),
  }
}

function vueFrameRadii(shape: RenderShape | undefined, radius: FrameRadius) {
  if (shape === RenderShape.BOX) return [0]
  if (shape === RenderShape.CARD) return [radius, 0, radius, 0]
  return [radius]
}

function vueFrameRect(
  node: LGraphNode,
  style: ForegroundStyle,
  frame: VueFrameStyle,
): FrameRect {
  const [x, y] = readNodePosition(node)
  const [width, height] = node.renderingSize
  const frameHeight =
    node.flags.collapsed && height === 0
      ? frame.collapsedHeight
      : height + style.titleHeight
  return [x, y - style.titleHeight, width, frameHeight]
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

function overlapsArea(
  [x, y, width, height]: FrameRect,
  area: LGraphCanvas['visible_area'],
) {
  return (
    x < area[0] + area[2] &&
    x + width > area[0] &&
    y < area[1] + area[3] &&
    y + height > area[1]
  )
}

function hideBehind(
  ctx: CanvasRenderingContext2D,
  node: LGraphNode,
  [x, y, width, height]: FrameRect,
  frame: VueFrameStyle,
) {
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.roundRect(
    x,
    y,
    width,
    height,
    vueFrameRadii(node.shape, frame.radius(width, height)),
  )
  ctx.fill()
  ctx.beginPath()
  ctx.globalCompositeOperation = 'source-over'
}

function disableForeground(
  canvas: LGraphCanvas,
  node: LGraphNode,
  hook: LGraphNode['onDrawForeground'],
  error: unknown,
) {
  failedCallbacks.set(node, hook)
  canvas.setDirty(true)
  reportError(error, {
    surface: 'graph',
    errorType: 'error_rendering_node_foreground',
    tags: { node_type: node.type },
  })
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
  const { save, restore, reset } = ctx
  let unmatchedSaves = 0
  const hookCalls = { reset: false }
  ctx.reset = () => {
    hookCalls.reset = true
  }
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
    const drawn: unknown = hook.call(node, ctx, canvas, ctx.canvas)
    if (drawn instanceof Promise)
      drawn.catch((error: unknown) =>
        disableForeground(canvas, node, hook, error),
      )
    if (hookCalls.reset)
      disableForeground(
        canvas,
        node,
        hook,
        new Error('onDrawForeground called ctx.reset() on the overlay canvas'),
      )
  } catch (error) {
    disableForeground(canvas, node, hook, error)
  } finally {
    ctx.save = save
    ctx.restore = restore
    ctx.reset = reset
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
    const rect = vueFrameRect(node, style, frame)
    if (culled && !overlapsArea(rect, area)) continue
    ctx.setTransform(graphSpace)
    if (drewBelow) hideBehind(ctx, node, rect, frame)
    if (culled || !hasForeground(node)) continue
    drawForeground(ctx, canvas, node, style)
    drewBelow = true
  }
  ctx.setTransform(graphSpace)
  canvas.current_node = previousNode
}
