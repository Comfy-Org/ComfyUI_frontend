import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'

import { getCanvasContextMenuTarget } from '@/lib/litegraph/src/canvas/getCanvasContextMenuTarget'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { showNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'

function shouldUseLegacyGroupMenu(canvas: LGraphCanvas) {
  return !LiteGraph.vueNodesMode || !canvas.graph
}

function groupUnderBareCursor(canvas: LGraphCanvas, x: number, y: number) {
  const { reroute, link, stack, group } = getCanvasContextMenuTarget(
    canvas,
    x,
    y,
  )
  return reroute || link || stack ? undefined : group
}

function openNodeMenu(
  _canvas: LGraphCanvas,
  node: LGraphNode,
  event: CanvasPointerEvent,
) {
  showNodeOptions(event, {
    nodeId: node.id,
    widgetName: node.getWidgetOnPos(event.canvasX, event.canvasY, true)?.name,
  })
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
          .map((node) => [node.id, node]),
      ),
    )
    canvas.setDirty(true)
  }
  showNodeOptions(event)
  return true
}

function openContextMenu(
  canvas: LGraphCanvas,
  node: LGraphNode | undefined,
  event: CanvasPointerEvent,
): boolean {
  return !node && openGroupMenu(canvas, event)
}

/** Opens right-clicks on canvas-drawn nodes, and on groups in Nodes 2.0 mode, in the Vue node menu. */
export function useCanvasContextMenus() {
  graphMenuHooks.openNodeMenu = openNodeMenu
  graphMenuHooks.openContextMenu = openContextMenu
}
