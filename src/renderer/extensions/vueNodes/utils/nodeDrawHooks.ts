import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { reportError } from '@comfyorg/telemetry/reportError'

type ForegroundHook = NonNullable<LGraphNode['onDrawForeground']>

const frontendDrawHooks = new WeakSet<object>()
const reportedNodeTypes = new Set<string>()

/** Marks a node draw hook as the frontend's own, so Vue nodes, which render its output themselves, never call it. */
export function markFrontendDrawHook<Hook extends object>(hook: Hook): Hook {
  frontendDrawHooks.add(hook)
  return hook
}

/** Marks a frontend hook chained after `previous` as the frontend's own unless `previous` is an extension hook, which Vue nodes must still call. */
export function markChainedFrontendDrawHook<Hook extends object>(
  previous: object | undefined,
  chained: Hook
): Hook {
  return isExtensionHook(previous) ? chained : markFrontendDrawHook(chained)
}

function isExtensionHook<Hook extends object>(
  hook: Hook | undefined
): hook is Hook {
  return !!hook && !frontendDrawHooks.has(hook)
}

function drawsLegacyManagerBadge(node: LGraphNode): boolean {
  return (
    Object.hasOwn(node, 'onDrawForeground') &&
    'badge_enabled' in node &&
    node.badge_enabled === true
  )
}

function prototypeForegroundHook(node: LGraphNode): ForegroundHook | undefined {
  const prototype: Partial<LGraphNode> | null = Object.getPrototypeOf(node)
  return prototype?.onDrawForeground
}

function extensionForegroundHook(node: LGraphNode): ForegroundHook | undefined {
  const hook = drawsLegacyManagerBadge(node)
    ? prototypeForegroundHook(node)
    : node.onDrawForeground
  return isExtensionHook(hook) ? hook : undefined
}

export function hasExtensionDrawHooks(node: LGraphNode): boolean {
  return (
    isExtensionHook(node.onDrawBackground) || !!extensionForegroundHook(node)
  )
}

function withSavedState(ctx: CanvasRenderingContext2D, draw: () => void) {
  ctx.save()
  try {
    draw()
  } finally {
    ctx.restore()
  }
}

/** Calls the node's extension `onDrawBackground` then `onDrawForeground`, in that order and context state, as the canvas renderer does; `ctx` must already be placed at `node.pos`. */
export function drawExtensionHooks(
  node: LGraphNode,
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas
): void {
  const background = node.onDrawBackground
  if (isExtensionHook(background))
    withSavedState(ctx, () => background.call(node, ctx))
  const foreground = extensionForegroundHook(node)
  if (foreground)
    withSavedState(ctx, () => {
      ctx.strokeStyle = LiteGraph.NODE_BOX_OUTLINE_COLOR
      foreground.call(node, ctx, canvas, canvas.canvas)
    })
}

/** Reports a draw hook failure once per node type for the session. */
export function reportDrawHookFailure(node: LGraphNode, error: unknown): void {
  if (reportedNodeTypes.has(node.type)) return
  reportedNodeTypes.add(node.type)
  reportError(error, {
    surface: 'graph',
    errorType: 'failure_invoking_node_draw_hook',
    tags: { node_type: node.type }
  })
}
