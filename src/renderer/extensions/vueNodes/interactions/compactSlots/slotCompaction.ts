import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { TitleMode } from '@comfyorg/graph-model/globalEnums'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'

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

/** A column of rows an open compact surface lists for one slot direction. */
export interface CompactSlotColumn {
  direction: SlotDirection
  rows: CompactSlotRow[]
}

/** Distance from the node edge to the centre of a title-bar slot bundle. */
export const COMPACT_BUNDLE_INSET = 12

/** Border plus padding between a compact surface's edge and its rows. */
export const COMPACT_SURFACE_INSET = 5

/** Link anchors, relative to `node.pos`, for the rows of an open compact surface whose first row starts `top` below `node.pos`. */
export function compactSurfaceAnchors({
  columns,
  top,
  rowHeight,
  inset,
  width
}: {
  columns: readonly CompactSlotColumn[]
  top: number
  rowHeight: number
  inset: number
  width: number
}): Partial<Record<SlotDirection, Map<number, Point2D>>> {
  return Object.fromEntries(
    columns.map(({ direction, rows }) => [
      direction,
      new Map(
        rows.map(({ index }, row): [number, Point2D] => [
          index,
          {
            x: direction === 'input' ? inset : width - inset,
            y: top + (row + 0.5) * rowHeight
          }
        ])
      )
    ])
  )
}
