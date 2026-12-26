import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

export type DropPaletteState = { phase: 'closed' } | { phase: 'open' }

const CLOSED: DropPaletteState = { phase: 'closed' }
const OPEN: DropPaletteState = { phase: 'open' }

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
  { pointer, node, keep }: { pointer: Point2D; node: Bounds; keep: Bounds },
): DropPaletteState {
  if (state.phase === 'open') return contains(keep, pointer) ? state : CLOSED
  if (!contains(node, pointer)) return state
  return OPEN
}
