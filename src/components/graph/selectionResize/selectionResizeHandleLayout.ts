import type { RowEnd } from '@comfyorg/graph-model/arrange/arrange'
import type { SelectionResizeEdges } from '@comfyorg/graph-model/arrange/selectionResize'
import type {
  Bounds,
  Point2D,
  Size2D,
} from '@comfyorg/shared-frontend-utils/geometry'

interface SelectionResizeHandle {
  id: string
  edges: SelectionResizeEdges
  i18nKey: string
  cursorClass: string
  markClass: string
}

function isCorner({ x, y }: SelectionResizeEdges) {
  return !!x && !!y
}

function compassOf({ x, y }: SelectionResizeEdges) {
  const vertical = y === 'start' ? 'N' : y === 'end' ? 'S' : ''
  const horizontal = x === 'start' ? 'W' : x === 'end' ? 'E' : ''
  return vertical + horizontal
}

function cursorClassOf(edges: SelectionResizeEdges) {
  if (!isCorner(edges)) return edges.x ? 'cursor-ew-resize' : 'cursor-ns-resize'
  return edges.x === edges.y ? 'cursor-nwse-resize' : 'cursor-nesw-resize'
}

function markClassOf(edges: SelectionResizeEdges) {
  if (isCorner(edges)) return 'size-2'
  return edges.x ? 'h-5 w-1' : 'h-1 w-5'
}

function handleOn(
  edges: SelectionResizeEdges,
  i18nKey: string,
): SelectionResizeHandle {
  return {
    id: compassOf(edges),
    edges,
    i18nKey,
    cursorClass: cursorClassOf(edges),
    markClass: markClassOf(edges),
  }
}

const SELECTION_RESIZE_HANDLES = [
  handleOn({ x: 'start', y: 'start' }, 'g.resizeSelectionFromTopLeft'),
  handleOn({ y: 'start' }, 'g.resizeSelectionFromTop'),
  handleOn({ x: 'end', y: 'start' }, 'g.resizeSelectionFromTopRight'),
  handleOn({ x: 'end' }, 'g.resizeSelectionFromRight'),
  handleOn({ x: 'end', y: 'end' }, 'g.resizeSelectionFromBottomRight'),
  handleOn({ y: 'end' }, 'g.resizeSelectionFromBottom'),
  handleOn({ x: 'start', y: 'end' }, 'g.resizeSelectionFromBottomLeft'),
  handleOn({ x: 'start' }, 'g.resizeSelectionFromLeft'),
]

const MIN_FRAME_SIDE = 24
const MIN_SIDE_FOR_SIDE_HANDLE = 64

function fitsFrame(edges: SelectionResizeEdges, { width, height }: Size2D) {
  if (Math.min(width, height) < MIN_FRAME_SIDE) return false
  if (isCorner(edges)) return true
  return (edges.x ? height : width) >= MIN_SIDE_FOR_SIDE_HANDLE
}

export function resizeHandlesFor(
  frameOnScreen: Size2D,
  draggedEdges?: SelectionResizeEdges,
): SelectionResizeHandle[] {
  const draggedId = draggedEdges && compassOf(draggedEdges)
  return SELECTION_RESIZE_HANDLES.filter(
    ({ id, edges }) => id === draggedId || fitsFrame(edges, frameOnScreen),
  )
}

const CORNER_REACH = 8
const SIDE_REACH = 4

export interface FrameOnScreen extends Bounds {
  padding: number
}

interface HandleHitArea extends Bounds {
  markOffset: Point2D
}

interface Reach {
  before: number
  after: number
  fraction: number
}

function reachAlong(
  edge: RowEnd | undefined,
  outward: number,
  inward: number,
  besideCorners: number,
): Reach {
  if (!edge)
    return { before: besideCorners, after: besideCorners, fraction: 0.5 }
  return edge === 'start'
    ? { before: outward, after: inward, fraction: 0 }
    : { before: inward, after: outward, fraction: 1 }
}

export function hitAreaOf(
  edges: SelectionResizeEdges,
  { x, y, width, height, padding }: FrameOnScreen,
): HandleHitArea {
  const cornerInward = Math.min(CORNER_REACH, padding)
  const outward = isCorner(edges) ? CORNER_REACH : SIDE_REACH
  const inward = Math.min(outward, padding)
  const across = reachAlong(edges.x, outward, inward, width / 2 - cornerInward)
  const down = reachAlong(edges.y, outward, inward, height / 2 - cornerInward)
  return {
    x: x + width * across.fraction - across.before,
    y: y + height * down.fraction - down.before,
    width: across.before + across.after,
    height: down.before + down.after,
    markOffset: { x: across.before, y: down.before },
  }
}
