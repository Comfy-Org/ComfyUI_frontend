import { showNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { getCanvasContextMenuTarget } from '@/lib/litegraph/src/canvas/getCanvasContextMenuTarget'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'

function shouldUseLegacyContextMenu(
  canvas: LGraphCanvas,
  node: LGraphNode | undefined
) {
  return Boolean(node) || !LiteGraph.vueNodesMode || !canvas.graph
}

function groupUnderBareCursor(canvas: LGraphCanvas, x: number, y: number) {
  const { reroute, link, stack, group } = getCanvasContextMenuTarget(
    canvas,
    x,
    y
  )
  return reroute || link || stack ? undefined : group
}

function openGroupMenu(
  canvas: LGraphCanvas,
  node: LGraphNode | undefined,
  event: CanvasPointerEvent
): boolean {
  if (shouldUseLegacyContextMenu(canvas, node)) return false

  const group = groupUnderBareCursor(canvas, event.canvasX, event.canvasY)
  if (!group) return false

  const groupIsOnlySelection =
    canvas.selectedItems.size === 1 && canvas.selectedItems.has(group)

  if (!groupIsOnlySelection && !canvas.selectOnly) {
    canvas.deselectAll({ notify: false })
    canvas.select(group, { notify: false, selectGroupChildren: false })
    canvas.onSelectionChange?.(
      Object.fromEntries(
        [...canvas.selectedItems]
          .filter((item) => item instanceof LGraphNode)
          .map((node) => [node.id, node])
      )
    )
    canvas.setDirty(true)
  }
  showNodeOptions(event)
  return true
}

/**
 * Routes Nodes 2.0 group right-clicks to Vue while nodes, reroutes,
 * background, and legacy mode stay on litegraph.
 */
export function useGroupContextMenu() {
  graphMenuHooks.openContextMenu = openGroupMenu
}
