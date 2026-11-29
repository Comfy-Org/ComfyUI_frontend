import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { TitleMode } from '@comfyorg/graph-model/globalEnums'

export interface CompactSlotRow {
  slot: INodeSlot
  index: number
  connected: boolean
}

/** Whether a node of this type and title mode can bundle its slots into a title bar. */
export function supportsSlotCompaction(
  type: string | undefined,
  titleMode: TitleMode | undefined
): boolean {
  return type !== 'Reroute' && titleMode !== TitleMode.NO_TITLE
}
