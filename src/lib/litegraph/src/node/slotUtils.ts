import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { SharedIntersection } from '@comfyorg/graph-model/interfaces'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type {
  ISerialisableNodeInput,
  ISerialisableNodeOutput,
} from '@comfyorg/graph-model/serialisation'
import type {
  IWidgetInputSlot,
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'

import { inputLinkId, outputLinkIds } from '@/lib/litegraph/src/node/slotLinks'

type CommonIoSlotProps = SharedIntersection<
  ISerialisableNodeInput,
  ISerialisableNodeOutput
>

function serializesLegacyLinkPresence(
  slot: INodeOutputSlot,
): slot is INodeOutputSlot & {
  _serialiseLinkIds(ids: LinkId[]): LinkId[] | null
} {
  return (
    '_serialiseLinkIds' in slot && typeof slot._serialiseLinkIds === 'function'
  )
}

function shallowCloneCommonProps(slot: CommonIoSlotProps): CommonIoSlotProps {
  const {
    color_off,
    color_on,
    dir,
    label,
    localized_name,
    locked,
    name,
    nameLocked,
    removable,
    shape,
    type,
  } = slot
  return {
    color_off,
    color_on,
    dir,
    label,
    localized_name,
    locked,
    name,
    nameLocked,
    removable,
    shape,
    type,
  }
}

export function inputAsSerializable(
  slot: INodeInputSlot,
  node: LGraphNode,
  slotIndex: number,
): ISerialisableNodeInput {
  const widgetOrPos = slot.widget
    ? { widget: { name: slot.widget.name } }
    : { pos: slot.pos }
  const link = node.graph
    ? (inputLinkId(node.graph, node.id, slotIndex) ?? null)
    : null

  return {
    ...shallowCloneCommonProps(slot),
    ...widgetOrPos,
    link,
  }
}

export function outputAsSerializable(
  slot: INodeOutputSlot,
  node: LGraphNode,
  slotIndex: number,
): ISerialisableNodeOutput {
  const { pos, slot_index, widget } = slot
  // Output widgets do not exist in Litegraph; this is a temporary downstream workaround.
  const outputWidget = widget ? { widget: { name: widget.name } } : null
  const ids = node.graph ? outputLinkIds(node.graph, node.id, slotIndex) : []
  const links = node.graph
    ? serializesLegacyLinkPresence(slot)
      ? slot._serialiseLinkIds(ids)
      : ids.length
        ? ids
        : null
    : serializesLegacyLinkPresence(slot)
      ? slot._serialiseLinkIds([])
      : null

  return {
    ...shallowCloneCommonProps(slot),
    ...outputWidget,
    pos,
    slot_index,
    links,
  }
}

/**
 * Type guard: Whether this input slot is attached to a widget.
 * @param slot The slot to check.
 */

export function isWidgetInputSlot(
  slot: INodeInputSlot,
): slot is IWidgetInputSlot {
  return !!slot.widget
}
