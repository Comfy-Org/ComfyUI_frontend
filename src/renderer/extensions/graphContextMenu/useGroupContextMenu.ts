import { showNodeOptions } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { getCanvasContextMenuTarget } from '@/lib/litegraph/src/canvas/getCanvasContextMenuTarget'
import {
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'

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

/**
 * Routes Nodes 2.0 group right-clicks to Vue while nodes, reroutes,
 * background, and legacy mode stay on litegraph.
 */
export function useGroupContextMenu() {
  const original = LGraphCanvas.prototype.processContextMenu

  function processContextMenuWithVueGroupMenu(
    this: LGraphCanvas,
    ...args: Parameters<typeof original>
  ): void {
    const [node, event] = args

    if (shouldUseLegacyContextMenu(this, node)) {
      original.apply(this, args)
      return
    }

    const group = groupUnderBareCursor(this, event.canvasX, event.canvasY)
    if (!group) {
      original.apply(this, args)
      return
    }

    const groupIsOnlySelection =
      this.selectedItems.size === 1 && this.selectedItems.has(group)

    if (!groupIsOnlySelection && !this.selectOnly) {
      this.deselectAll({ notify: false })
      this.select(group, { notify: false, selectGroupChildren: false })
      this.onSelectionChange?.(
        Object.fromEntries(
          [...this.selectedItems]
            .filter((item) => item instanceof LGraphNode)
            .map((node) => [node.id, node])
        )
      )
      this.setDirty(true)
    }
    showNodeOptions(event)
  }

  LGraphCanvas.prototype.processContextMenu = processContextMenuWithVueGroupMenu
}
