import { showNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { getCanvasContextMenuTarget } from '@/lib/litegraph/src/canvas/getCanvasContextMenuTarget'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'

function shouldUseLegacyGroupMenu(canvas: LGraphCanvas) {
  return !LiteGraph.vueNodesMode || !canvas.graph
}

function groupUnderBareCursor(canvas: LGraphCanvas, x: number, y: number) {
  const { reroute, link, stack, group } = getCanvasContextMenuTarget(
    canvas,
    x,
    y
  )
  return reroute || link || stack ? undefined : group
}

function openNodeMenu(node: LGraphNode, event: CanvasPointerEvent): boolean {
  const { canvasX, canvasY } = event
  if (node.getSlotInPosition(canvasX, canvasY)) return false
  showNodeOptions(event, {
    nodeId: node.id,
    widgetName: node.getWidgetOnPos(canvasX, canvasY, true)?.name
  })
  return true
}

function openGroupMenu(canvas: LGraphCanvas, event: CanvasPointerEvent) {
  if (shouldUseLegacyGroupMenu(canvas)) return false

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

function openContextMenu(
  canvas: LGraphCanvas,
  node: LGraphNode | undefined,
  event: CanvasPointerEvent
): boolean {
  return node ? openNodeMenu(node, event) : openGroupMenu(canvas, event)
}

/** Opens canvas-drawn node right-clicks, and Nodes 2.0 group right-clicks, in the Vue node menu; slots and everything else stay on litegraph. */
export function useCanvasContextMenus() {
  graphMenuHooks.openContextMenu = openContextMenu
}
