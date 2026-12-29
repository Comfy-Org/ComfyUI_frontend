export interface GraphView {
  offset: [number, number]
  scale: number
}

interface Placed {
  readonly boundingRect: ArrayLike<number>
}

interface PlacedNode extends Placed {
  readonly type: string
}

interface PlacedGraph {
  readonly nodes: readonly PlacedNode[]
  readonly groups: readonly Placed[]
}

type Bounds = readonly [number, number, number, number]
type Rect = readonly [number, number, number, number]

interface Area {
  left: number
  top: number
  right: number
  bottom: number
}

const NOTE_TYPES = new Set(['MarkdownNote', 'Note'])
const MIN_SCALE = 0.55
const MAX_SCALE = 1.5
const PAD = 24
const ZOOM_BAR_HEIGHT = 56

function rectOf(selector: string): DOMRect | undefined {
  const rect = document.querySelector(selector)?.getBoundingClientRect()
  return rect && rect.width > 0 ? rect : undefined
}

function visibleCanvasArea(canvasEl: HTMLCanvasElement): Area {
  const canvas = canvasEl.getBoundingClientRect()
  const left = Math.max(
    canvas.left,
    rectOf('.side-tool-bar-container')?.right ?? 0,
  )
  const top = Math.max(
    canvas.top,
    rectOf('.workflow-tabs-container')?.bottom ?? 0,
    rectOf('.actionbar-container')?.bottom ?? 0,
  )
  const bottom = Math.min(
    canvas.bottom - ZOOM_BAR_HEIGHT,
    rectOf('.minimap-main-container')?.top ?? Infinity,
  )
  return {
    left: left - canvas.left + PAD,
    top: top - canvas.top + PAD,
    right: canvas.right - canvas.left - PAD,
    bottom: bottom - canvas.top - PAD,
  }
}

function rectOfItem({ boundingRect }: Placed): Rect {
  return [boundingRect[0], boundingRect[1], boundingRect[2], boundingRect[3]]
}

function boundsOf(rects: readonly Rect[]): Bounds {
  return rects.reduce<Bounds>(
    ([ax, ay, bx, by], [x, y, w, h]) => [
      Math.min(ax, x),
      Math.min(ay, y),
      Math.max(bx, x + w),
      Math.max(by, y + h),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  )
}

function overlaps([x0, y0, x1, y1]: Bounds, [gx, gy, gw, gh]: Rect) {
  return gx < x1 && gx + gw > x0 && gy < y1 && gy + gh > y0
}

function withWholeGroups(graph: PlacedGraph, bounds: Bounds): Bounds {
  const groups = graph.groups
    .map(rectOfItem)
    .filter((rect) => overlaps(bounds, rect))
  const [x0, y0, x1, y1] = bounds
  return boundsOf([[x0, y0, x1 - x0, y1 - y0], ...groups])
}

function savedViewShowsAll(
  view: GraphView,
  [x0, y0, x1, y1]: Bounds,
  area: Area,
): boolean {
  const { scale, offset } = view
  return (
    scale >= MIN_SCALE &&
    scale <= MAX_SCALE &&
    (x0 + offset[0]) * scale >= area.left &&
    (y0 + offset[1]) * scale >= area.top &&
    (x1 + offset[0]) * scale <= area.right &&
    (y1 + offset[1]) * scale <= area.bottom
  )
}

function fitScale(
  [x0, y0, x1, y1]: Bounds,
  width: number,
  height: number,
): number {
  const widthFit = width / (x1 - x0)
  const fit = Math.min(widthFit, height / (y1 - y0))
  const tall = y1 - y0 > x1 - x0 && fit < MIN_SCALE
  return tall
    ? Math.min(MAX_SCALE, Math.max(fit, Math.min(MIN_SCALE, widthFit)))
    : Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit))
}

export function sharedGraphView(
  graph: PlacedGraph,
  canvasEl: HTMLCanvasElement,
  saved: GraphView | undefined,
): GraphView | undefined {
  const working = graph.nodes.filter((node) => !NOTE_TYPES.has(node.type))
  if (!working.length) return undefined
  const area = visibleCanvasArea(canvasEl)
  const width = area.right - area.left
  const height = area.bottom - area.top
  const workingBounds = boundsOf(working.map(rectOfItem))
  if (saved && savedViewShowsAll(saved, workingBounds, area)) return saved

  const [spanLeft, , spanRight] = workingBounds
  const notesInSpan = graph.nodes.filter(
    (node) =>
      NOTE_TYPES.has(node.type) &&
      node.boundingRect[0] >= spanLeft &&
      node.boundingRect[0] + node.boundingRect[2] <= spanRight,
  )
  const leftToRight = [...working, ...notesInSpan]
    .map(rectOfItem)
    .sort((a, b) => a[0] - b[0])
  const rightFrom = leftToRight.reduceRight<number[]>(
    (rights, [x, , w], index) => {
      rights[index] = Math.max(x + w, rights[index + 1] ?? -Infinity)
      return rights
    },
    [],
  )
  const firstFitting = leftToRight.findIndex(
    ([x0], start) => (rightFrom[start] - x0) * MIN_SCALE <= width,
  )
  const shown = leftToRight.slice(
    firstFitting === -1 ? leftToRight.length - 1 : firstFitting,
  )
  const bounds = withWholeGroups(graph, boundsOf(shown))
  const [x0, y0, x1, y1] = bounds
  const scale = fitScale(bounds, width, height)
  const left = area.left + (width - (x1 - x0) * scale) / 2
  const top = area.top + Math.max(0, (height - (y1 - y0) * scale) / 2)
  return { scale, offset: [left / scale - x0, top / scale - y0] }
}
