import { shallowRef } from 'vue'

import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { inputHasLink } from '@/lib/litegraph/src/node/slotLinks'

/** Type of the subgraph input link being dragged onto node inputs, if any. */
const dragType = shallowRef<ISlotType>()

export function setSubgraphInputDragType(type: ISlotType | undefined): boolean {
  if (dragType.value === type) return false
  dragType.value = type
  return true
}

/**
 * An autogrow group's own input only accepts a link from a subgraph input, so
 * it stays hidden unless linked or a compatible subgraph input link is being
 * dragged.
 */
export function isHiddenAutogrowGroupInput(
  node: LGraphNode,
  input: INodeInputSlot
): boolean {
  const groups = node.comfyDynamic?.autogrow
  if (input.widget || !groups || !Object.hasOwn(groups, input.name))
    return false
  const type = dragType.value
  if (type !== undefined && litegraph().isValidConnection(type, input.type))
    return false
  const { graph } = node
  return !graph || !inputHasLink(graph, node.id, node.inputs.indexOf(input))
}
