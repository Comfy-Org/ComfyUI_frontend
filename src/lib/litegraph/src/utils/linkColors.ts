import type { CanvasColour, ISlotType } from '@comfyorg/graph-model/interfaces'

import { litegraph } from '@/lib/litegraph/src/litegraphInstance'

export function resolveConnectingLinkColor(
  type: ISlotType | undefined,
): CanvasColour {
  return type === litegraph().EVENT
    ? litegraph().EVENT_LINK_COLOR
    : litegraph().CONNECTING_LINK_COLOR
}
