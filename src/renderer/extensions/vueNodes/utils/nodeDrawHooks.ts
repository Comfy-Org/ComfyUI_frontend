import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'

const frontendDrawHooks = new WeakSet<object>()

/** Marks a node draw hook as the frontend's own, so Vue nodes, which render its output themselves, never call it. */
export function markFrontendDrawHook<Hook extends object>(hook: Hook): Hook {
  frontendDrawHooks.add(hook)
  return hook
}

function isExtensionHook<Hook extends object>(
  hook: Hook | undefined
): hook is Hook {
  return !!hook && !frontendDrawHooks.has(hook)
}

export function hasExtensionDrawHooks(node: LGraphNode): boolean {
  return (
    isExtensionHook(node.onDrawBackground) ||
    isExtensionHook(node.onDrawForeground)
  )
}

/** Calls the node's extension `onDrawBackground` then `onDrawForeground`, in that order and context state, as the canvas renderer does; `ctx` must already be placed at `node.pos`. */
export function drawExtensionHooks(
  node: LGraphNode,
  ctx: CanvasRenderingContext2D,
  canvas: LGraphCanvas
): void {
  if (isExtensionHook(node.onDrawBackground)) {
    ctx.save()
    node.onDrawBackground(ctx)
    ctx.restore()
  }
  if (isExtensionHook(node.onDrawForeground)) {
    ctx.strokeStyle = LiteGraph.NODE_BOX_OUTLINE_COLOR
    node.onDrawForeground(ctx, canvas, canvas.canvas)
  }
}
