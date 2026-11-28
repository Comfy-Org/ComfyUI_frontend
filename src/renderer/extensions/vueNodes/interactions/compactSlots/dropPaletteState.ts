import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import type { Point2D } from '@comfyorg/shared-frontend-utils/geometry'

export type SlotSide = 'input' | 'output'

export interface CompactSlotRow {
  slot: INodeSlot
  index: number
  connected: boolean
}

export const COMPACT_SLOT_SURFACE_CLASS =
  'absolute inset-x-0 z-40 rounded-lg border border-node-border bg-node shadow-lg'

interface CanvasRect {
  x: number
  y: number
  width: number
  height: number
}

type EntrySide = 'left' | 'right'

export type DropPaletteState =
  | { phase: 'closed' }
  | { phase: 'open'; entrySide: EntrySide; entryY: number; leftAt?: number }

/** One pointer frame of a link drag, in canvas coordinates; velocity is canvas units per millisecond. */
export interface DropPaletteSample {
  pointer: Point2D
  velocity: Point2D
  now: number
  node: CanvasRect
  keep: CanvasRect
}

export const DROP_PALETTE_TIMING = { predictMs: 120, graceMs: 200 } as const

const STILL = 0.01

function contains(rect: CanvasRect, { x, y }: Point2D): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  )
}

function headingInto(rect: CanvasRect, pointer: Point2D, velocity: Point2D) {
  const towardX = rect.x + rect.width / 2 - pointer.x
  const towardY = rect.y + rect.height / 2 - pointer.y
  return towardX * velocity.x + towardY * velocity.y > 0
}

function entrySideOf(
  node: CanvasRect,
  pointer: Point2D,
  velocity: Point2D
): EntrySide {
  if (Math.abs(velocity.x) > STILL) return velocity.x > 0 ? 'left' : 'right'
  return pointer.x < node.x + node.width / 2 ? 'left' : 'right'
}

function slabEntry(start: number, delta: number, min: number, max: number) {
  if (delta === 0) return start >= min && start <= max ? 0 : Infinity
  const near = ((delta > 0 ? min : max) - start) / delta
  const far = ((delta > 0 ? max : min) - start) / delta
  return far < 0 ? Infinity : Math.max(0, near)
}

function predictedEntry(
  node: CanvasRect,
  pointer: Point2D,
  velocity: Point2D
): Point2D | undefined {
  const dx = velocity.x * DROP_PALETTE_TIMING.predictMs
  const dy = velocity.y * DROP_PALETTE_TIMING.predictMs
  const t = Math.max(
    slabEntry(pointer.x, dx, node.x, node.x + node.width),
    slabEntry(pointer.y, dy, node.y, node.y + node.height)
  )
  if (t > 1) return undefined
  return { x: pointer.x + t * dx, y: pointer.y + t * dy }
}

/** Opens where the pointer enters the node or will cross its edge within the prediction window, stays open inside `keep` or while heading back in, and closes after a grace period outside. */
export function nextDropPaletteState(
  state: DropPaletteState,
  { pointer, velocity, now, node, keep }: DropPaletteSample
): DropPaletteState {
  if (state.phase === 'closed') {
    const entry = predictedEntry(node, pointer, velocity)
    if (!entry) return state
    return {
      phase: 'open',
      entrySide: entrySideOf(node, pointer, velocity),
      entryY: entry.y
    }
  }
  if (contains(keep, pointer) || headingInto(keep, pointer, velocity)) {
    if (state.leftAt === undefined) return state
    return {
      phase: 'open',
      entrySide: state.entrySide,
      entryY: state.entryY
    }
  }
  if (state.leftAt === undefined) return { ...state, leftAt: now }
  return now - state.leftAt >= DROP_PALETTE_TIMING.graceMs
    ? { phase: 'closed' }
    : state
}

/** Distance from the node top to the palette top that puts the default row at the entry height, or `lift` above it so a finger does not cover it. */
export function dropPaletteTop({
  entryY,
  nodeTop,
  defaultRow,
  rowHeight,
  padding,
  lift
}: {
  entryY: number
  nodeTop: number
  defaultRow: number
  rowHeight: number
  padding: number
  lift: number
}): number {
  return Math.max(
    0,
    entryY - lift - nodeTop - padding - (defaultRow + 0.5) * rowHeight
  )
}
