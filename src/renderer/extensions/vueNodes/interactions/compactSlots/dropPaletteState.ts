import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

export type DropPaletteState =
  | { phase: 'closed' }
  | { phase: 'open'; entryY: number }

const CLOSED: DropPaletteState = { phase: 'closed' }

function contains(rect: Bounds, { x, y }: Point2D): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  )
}

/** Opens when a dragged link enters `node` and closes once the pointer leaves `keep`. */
export function nextDropPaletteState(
  state: DropPaletteState,
  { pointer, node, keep }: { pointer: Point2D; node: Bounds; keep: Bounds }
): DropPaletteState {
  if (state.phase === 'open') return contains(keep, pointer) ? state : CLOSED
  if (!contains(node, pointer)) return state
  return { phase: 'open', entryY: pointer.y }
}

/** Offset from the node top to the palette top, negative when above it, that centres the default row on the entry height. */
export function dropPaletteTop({
  entryY,
  nodeTop,
  defaultRow,
  rowHeight,
  padding
}: {
  entryY: number
  nodeTop: number
  defaultRow: number
  rowHeight: number
  padding: number
}): number {
  return entryY - nodeTop - padding - (defaultRow + 0.5) * rowHeight
}
