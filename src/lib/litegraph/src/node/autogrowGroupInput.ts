import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { shallowReadonly, shallowRef } from 'vue'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { inputHasLink } from '@/lib/litegraph/src/node/slotLinks'

const subgraphInputDragType = shallowRef<ISlotType>()

export const activeSubgraphInputDragType = shallowReadonly(
  subgraphInputDragType,
)

export function setSubgraphInputDragType(type: ISlotType | undefined): boolean {
  if (subgraphInputDragType.value === type) return false
  subgraphInputDragType.value = type
  return true
}

export function isHiddenAutogrowGroupInput(
  node: LGraphNode,
  input: INodeInputSlot,
): boolean {
  const groups = node.comfyDynamic?.autogrow
  if (input.widget || !groups || !Object.hasOwn(groups, input.name))
    return false
  const type = subgraphInputDragType.value
  if (type !== undefined && litegraph().isValidConnection(type, input.type))
    return false
  const { graph } = node
  return !graph || !inputHasLink(graph, node.id, node.inputs.indexOf(input))
}
