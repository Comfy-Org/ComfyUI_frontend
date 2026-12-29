import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import { isHiddenAutogrowGroupInput } from '@/lib/litegraph/src/node/autogrowGroupInput'

function isUserHiddenWidgetSlot(input: INodeInputSlot): boolean {
  const suppression = input._widget?.visibility?.suppression
  return !!suppression?.byUser && !suppression.byConnection
}

/** Whether the legacy canvas draws and hit-tests no slot for this input. */
export function isHiddenInputSlot(
  node: LGraphNode,
  input: INodeInputSlot,
): boolean {
  return (
    isUserHiddenWidgetSlot(input) || isHiddenAutogrowGroupInput(node, input)
  )
}
