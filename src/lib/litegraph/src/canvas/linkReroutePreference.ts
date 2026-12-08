import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type { PointTuple } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'

/** Whether a node type is hidden from node lists because link reroutes replace it. */
export function isHiddenByLinkReroutePreference(
  type: Pick<typeof LGraphNode, 'skip_list'> | undefined,
): boolean {
  return LiteGraph.prefer_link_reroutes && !!type?.skip_list
}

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
