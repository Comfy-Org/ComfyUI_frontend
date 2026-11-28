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

export interface CanvasRect {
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

function slabInterval(start: number, speed: number, min: number, max: number) {
  if (speed === 0)
    return start >= min && start <= max
      ? { near: -Infinity, far: Infinity }
      : { near: Infinity, far: -Infinity }
  const toMin = (min - start) / speed
  const toMax = (max - start) / speed
  return { near: Math.min(toMin, toMax), far: Math.max(toMin, toMax) }
}

function timeToEnter(
  rect: CanvasRect,
  pointer: Point2D,
  velocity: Point2D
): number | undefined {
  const x = slabInterval(pointer.x, velocity.x, rect.x, rect.x + rect.width)
  const y = slabInterval(pointer.y, velocity.y, rect.y, rect.y + rect.height)
  const entry = Math.max(x.near, y.near)
  const exit = Math.min(x.far, y.far)
  if (entry > exit || exit < 0) return undefined
  return Math.max(0, entry)
}

function entrySideOf(
  node: CanvasRect,
  pointer: Point2D,
  velocity: Point2D
): EntrySide {
  if (Math.abs(velocity.x) > STILL) return velocity.x > 0 ? 'left' : 'right'
  return pointer.x < node.x + node.width / 2 ? 'left' : 'right'
}

function predictedEntry(
  node: CanvasRect,
  pointer: Point2D,
  velocity: Point2D
): Point2D | undefined {
  const t = timeToEnter(node, pointer, velocity)
  if (t === undefined || t > DROP_PALETTE_TIMING.predictMs) return undefined
  return { x: pointer.x + t * velocity.x, y: pointer.y + t * velocity.y }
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
  if (timeToEnter(keep, pointer, velocity) !== undefined) {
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

/** Offset from the node top to the palette top, negative when above it, that puts the default row at the entry height, or `lift` above it so a finger does not cover it. */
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
  return entryY - lift - nodeTop - padding - (defaultRow + 0.5) * rowHeight
}
