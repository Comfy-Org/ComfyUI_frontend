import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { useLinkStore } from '@/stores/linkStore'

/** Whether a slot has any link attached, floating links included. */
export function slotHasLinks(
  graph: LGraph,
  direction: SlotDirection,
  nodeId: NodeId,
  index: number,
): boolean {
  const scope = graphScopeOf(graph)
  const linkStore = useLinkStore()
  const linked =
    direction === 'input'
      ? linkStore.isInputSlotConnected(scope, nodeId, index)
      : linkStore.isOutputSlotConnected(scope, nodeId, index)
  return linked || slotFloatingLinks(graph, direction, nodeId, index).length > 0
}

/** Removes every link attached to one of `node`'s slots. */
export function disconnectSlot(
  node: LGraphNode,
  direction: SlotDirection,
  index: number,
): void {
  if (direction === 'input') node.disconnectInput(index, true)
  else node.disconnectOutput(index)
}
