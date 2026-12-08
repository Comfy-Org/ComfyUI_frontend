import type { SelectionHandle } from '@comfyorg/graph-model/arrange/selectionResize'
import type { Point2D, Size2D } from '@comfyorg/shared-frontend-utils/geometry'

export interface ResizeHandle {
  id: string
  edges: SelectionHandle
  across: number
  down: number
  cursorClass: string
  markClass: string
  i18nKey: string
}

const CORNER_MARK = 'size-2'
const SIDE_MARK_X = 'h-5 w-1'
const SIDE_MARK_Y = 'h-1 w-5'

const RESIZE_HANDLES: ResizeHandle[] = [
  {
    id: 'NW',
    edges: { x: 'start', y: 'start' },
    across: 0,
    down: 0,
    cursorClass: 'cursor-nwse-resize',
    markClass: CORNER_MARK,
    i18nKey: 'g.resizeSelectionFromTopLeft'
  },
  {
    id: 'N',
    edges: { y: 'start' },
    across: 0.5,
    down: 0,
    cursorClass: 'cursor-ns-resize',
    markClass: SIDE_MARK_Y,
    i18nKey: 'g.resizeSelectionFromTop'
  },
  {
    id: 'NE',
    edges: { x: 'end', y: 'start' },
    across: 1,
    down: 0,
    cursorClass: 'cursor-nesw-resize',
    markClass: CORNER_MARK,
    i18nKey: 'g.resizeSelectionFromTopRight'
  },
  {
    id: 'E',
    edges: { x: 'end' },
    across: 1,
    down: 0.5,
    cursorClass: 'cursor-ew-resize',
    markClass: SIDE_MARK_X,
    i18nKey: 'g.resizeSelectionFromRight'
  },
  {
    id: 'SE',
    edges: { x: 'end', y: 'end' },
    across: 1,
    down: 1,
    cursorClass: 'cursor-nwse-resize',
    markClass: CORNER_MARK,
    i18nKey: 'g.resizeSelectionFromBottomRight'
  },
  {
    id: 'S',
    edges: { y: 'end' },
    across: 0.5,
    down: 1,
    cursorClass: 'cursor-ns-resize',
    markClass: SIDE_MARK_Y,
    i18nKey: 'g.resizeSelectionFromBottom'
  },
  {
    id: 'SW',
    edges: { x: 'start', y: 'end' },
    across: 0,
    down: 1,
    cursorClass: 'cursor-nesw-resize',
    markClass: CORNER_MARK,
    i18nKey: 'g.resizeSelectionFromBottomLeft'
  },
  {
    id: 'W',
    edges: { x: 'start' },
    across: 0,
    down: 0.5,
    cursorClass: 'cursor-ew-resize',
    markClass: SIDE_MARK_X,
    i18nKey: 'g.resizeSelectionFromLeft'
  }
]

const MIN_FRAME_SIDE = 24
const MIN_SIDE_FOR_SIDE_HANDLE = 64

function fitsFrame({ edges }: ResizeHandle, { width, height }: Size2D) {
  if (Math.min(width, height) < MIN_FRAME_SIDE) return false
  if (edges.x && edges.y) return true
  return (edges.x ? height : width) >= MIN_SIDE_FOR_SIDE_HANDLE
}

/** The handles a selection frame of this on-screen size has room for: none when it is tiny, corners only when a side is short. */
export function resizeHandlesFor(frame: Size2D): ResizeHandle[] {
  return RESIZE_HANDLES.filter((handle) => fitsFrame(handle, frame))
}

const CORNER_REACH = 8
const SIDE_REACH = 4

interface Reach {
  before: number
  after: number
}

function reachAcross(
  edge: SelectionHandle['x'],
  outward: number,
  inward: number,
  alongEdge: number
): Reach {
  if (!edge) return { before: alongEdge, after: alongEdge }
  return edge === 'start'
    ? { before: outward, after: inward }
    : { before: inward, after: outward }
}

interface FrameOnScreen extends Size2D {
  padding: number
}

interface HandleHitArea extends Size2D {
  anchor: Point2D
}

/** A handle's hit area around `anchor`, its point on the frame edge. A corner's is a square; a side's runs the length of its edge between the corners. Neither reaches into the frame further than the on-screen `padding` between the frame and the nodes inside it. */
export function hitAreaOf(
  { edges }: ResizeHandle,
  { width, height, padding }: FrameOnScreen
): HandleHitArea {
  const cornerInward = Math.min(CORNER_REACH, padding)
  const outward = edges.x && edges.y ? CORNER_REACH : SIDE_REACH
  const inward = Math.min(outward, padding)
  const x = reachAcross(edges.x, outward, inward, width / 2 - cornerInward)
  const y = reachAcross(edges.y, outward, inward, height / 2 - cornerInward)
  return {
    anchor: { x: x.before, y: y.before },
    width: x.before + x.after,
    height: y.before + y.after
  }
}
