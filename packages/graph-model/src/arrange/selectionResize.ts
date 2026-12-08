import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

type ResizeEdge = 'start' | 'end'

/** A selected item's bounds with the smallest size it accepts; `fixed` items only move. */
export interface ResizableBox extends Bounds {
  minWidth: number
  minHeight: number
  fixed?: boolean
}

/** The dragged side or corner of the selection: an edge per axis, or neither for an axis left alone. */
export interface SelectionHandle {
  x?: ResizeEdge
  y?: ResizeEdge
}

interface Interval {
  start: number
  end: number
}

interface AxisItem {
  along: Interval
  across: Interval
  min: number
  fixed: boolean
}

interface Stretch extends Interval {
  floor: number
}

function shared(a: Interval, b: Interval) {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start)
}

function lengthOf({ start, end }: Interval) {
  return end - start
}

function merged(intervals: Interval[]): Interval[] {
  return intervals
    .filter((interval) => lengthOf(interval) > 0)
    .sort((a, b) => a.start - b.start)
    .reduce<Interval[]>((result, next) => {
      const last = result.at(-1)
      if (!last || next.start > last.end) return [...result, next]
      return [
        ...result.slice(0, -1),
        { start: last.start, end: Math.max(last.end, next.end) }
      ]
    }, [])
}

function between(zones: Interval[], extent: Interval): Interval[] {
  const starts = [extent.start, ...zones.map((zone) => zone.end)]
  const ends = [...zones.map((zone) => zone.start), extent.end]
  return starts
    .map((start, i) => ({ start, end: ends[i] }))
    .filter((interval) => lengthOf(interval) > 0)
}

function facingGaps(items: AxisItem[]): Interval[] {
  return items.flatMap((a) =>
    items.flatMap((b) => {
      const gap = { start: a.along.end, end: b.along.start }
      const facing = {
        start: Math.max(a.across.start, b.across.start),
        end: Math.min(a.across.end, b.across.end)
      }
      if (lengthOf(gap) <= 0 || lengthOf(facing) <= 0) return []
      const interrupted = items.some(
        (c) =>
          c !== a &&
          c !== b &&
          shared(c.across, facing) > 0 &&
          shared(c.along, gap) > 0
      )
      return interrupted ? [] : [gap]
    })
  )
}

function stretchesOf(items: AxisItem[], extent: Interval): Stretch[] {
  const resizable = items.filter((item) => !item.fixed)
  const occupied = merged(resizable.map((item) => item.along))
  const rigidZones = merged([
    ...facingGaps(items),
    ...between(occupied, extent),
    ...items.filter((item) => item.fixed).map((item) => item.along)
  ])
  const stretches = between(rigidZones, extent)

  function floorOf(item: AxisItem) {
    const elastic = stretches.reduce(
      (sum, stretch) => sum + Math.max(0, shared(item.along, stretch)),
      0
    )
    if (elastic <= 0) return 0
    const rigid = lengthOf(item.along) - elastic
    return Math.min(1, Math.max(0, (item.min - rigid) / elastic))
  }

  return stretches.map((stretch) => ({
    ...stretch,
    floor: Math.max(
      0,
      ...resizable
        .filter((item) => shared(item.along, stretch) > 0)
        .map(floorOf)
    )
  }))
}

function sharedScale(stretches: Stretch[], target: number): number {
  let pinned = 0
  let free = stretches.reduce((sum, stretch) => sum + lengthOf(stretch), 0)
  for (const stretch of [...stretches].sort((a, b) => b.floor - a.floor)) {
    const scale = (target - pinned) / free
    if (scale >= stretch.floor) return scale
    pinned += lengthOf(stretch) * stretch.floor
    free -= lengthOf(stretch)
  }
  return 0
}

function axisResizer(items: AxisItem[]) {
  const extent = {
    start: Math.min(...items.map((item) => item.along.start)),
    end: Math.max(...items.map((item) => item.along.end))
  }
  const stretches = stretchesOf(items, extent)
  const total = stretches.reduce((sum, stretch) => sum + lengthOf(stretch), 0)

  return (edge: ResizeEdge, delta: number): Interval[] => {
    const scale = sharedScale(
      stretches,
      total + (edge === 'end' ? delta : -delta)
    )
    function growthWithin(range: Interval) {
      return stretches.reduce(
        (sum, stretch) =>
          sum +
          Math.max(0, shared(stretch, range)) *
            (Math.max(scale, stretch.floor) - 1),
        0
      )
    }
    function moved(position: number) {
      return edge === 'end'
        ? position + growthWithin({ start: extent.start, end: position })
        : position - growthWithin({ start: position, end: extent.end })
    }

    return items.map(({ along, fixed }) => {
      const start = moved(along.start)
      const end = moved(along.end)
      if (!fixed) return { start, end }
      return edge === 'end'
        ? { start, end: start + lengthOf(along) }
        : { start: end - lengthOf(along), end }
    })
  }
}

/**
 * Prepares a drag on a handle of the boxes' shared bounds; the result resizes every box for a pointer `delta`, anchored opposite.
 * Boxes stretch, gaps between facing neighbours stay fixed, and a box at its minimum stops while the others absorb the rest.
 */
export function selectionResizer(
  boxes: ResizableBox[]
): (handle: SelectionHandle, delta: Point2D) => Bounds[] {
  const columns = boxes.map(({ x, y, width, height }) => ({
    start: x,
    end: x + width,
    across: { start: y, end: y + height }
  }))
  const rows = boxes.map(({ x, y, width, height }) => ({
    start: y,
    end: y + height,
    across: { start: x, end: x + width }
  }))
  function itemsOf(
    extents: typeof columns,
    min: (box: ResizableBox) => number
  ) {
    return extents.map(({ start, end, across }, i) => ({
      along: { start, end },
      across,
      min: min(boxes[i]),
      fixed: !!boxes[i].fixed
    }))
  }
  const resizeColumns = axisResizer(itemsOf(columns, (box) => box.minWidth))
  const resizeRows = axisResizer(itemsOf(rows, (box) => box.minHeight))

  return (handle, delta) => {
    const xs = handle.x ? resizeColumns(handle.x, delta.x) : columns
    const ys = handle.y ? resizeRows(handle.y, delta.y) : rows
    return boxes.map((_, i) => ({
      x: xs[i].start,
      y: ys[i].start,
      width: lengthOf(xs[i]),
      height: lengthOf(ys[i])
    }))
  }
}
