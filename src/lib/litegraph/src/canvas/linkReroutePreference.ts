import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { PointTuple } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

/** Adds a floating link reroute at `pos` from `slot` as one undoable change. */
export function addFloatingRerouteAtSlot(
  canvas: Pick<
    LGraphCanvas,
    'emitBeforeChange' | 'emitAfterChange' | 'setDirty'
  >,
  node: LGraphNode,
  slot: INodeInputSlot | INodeOutputSlot,
  pos: PointTuple,
): void {
  canvas.emitBeforeChange()
  try {
    node.connectFloatingReroute(pos, slot)
    canvas.setDirty(false, true)
  } finally {
    canvas.emitAfterChange()
  }
}
