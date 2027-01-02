import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { findFirstNode } from '@/lib/litegraph/src/utils/collections'
import { nodesInRenderOrder } from '@/renderer/core/canvas/litegraph/arrangeForLegacyRender'

export function getDomWidgetZIndex(
  node: LGraphNode,
  currentGraph: LGraphNode['graph'] | undefined,
): number {
  if (!currentGraph) return node.order

  const graphOrder = nodesInRenderOrder(currentGraph).indexOf(node)
  if (graphOrder === -1) return node.order

  return graphOrder
}

export function getDomWidgetClipNode(canvas: LGraphCanvas) {
  return findFirstNode(canvas.selectedItems) ?? canvas.visible_nodes.at(-1)
}
