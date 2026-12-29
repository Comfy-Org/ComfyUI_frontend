import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

import type { RowEnd } from './arrange'

export type SelectionBox = Bounds &
  (
    | { moveOnly: true }
    | { moveOnly?: false; minWidth: number; minHeight: number }
  )

export interface SelectionResizeEdges {
  x?: RowEnd
  y?: RowEnd
}

interface Interval {
  start: number
  end: number
}

interface AxisItem {
  along: Interval
  across: Interval
  minLength?: number
}

interface SliceRun {
  from: number
  to: number
}

interface Demand extends SliceRun {
  kept: number
}

interface Stretch {
  length: number
  floor: number
}

interface Travel {
  shift: number
  growth: number
}

function overlap(a: Interval, b: Interval) {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}

function lengthOf({ start, end }: Interval) {
  return end - start
}

function covers(zone: Interval, slice: Interval) {
  return zone.start <= slice.start && slice.end <= zone.end
}

function isMoveOnly(item: AxisItem) {
  return item.minLength === undefined
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0)
}

function runningTotals(values: number[]): number[] {
  const totals = [0]
  for (const value of values) totals.push(totals[totals.length - 1] + value)
  return totals
}

function facingGaps(items: AxisItem[]): Interval[] {
  return items.flatMap((a) => {
    const ahead = items.filter(
      (b) =>
        b !== a && b.along.end > a.along.end && overlap(a.across, b.across) > 0,
    )
    return ahead.flatMap((b) => {
      const gap = { start: a.along.end, end: b.along.start }
      if (lengthOf(gap) <= 0) return []
      const facing = {
        start: Math.max(a.across.start, b.across.start),
        end: Math.min(a.across.end, b.across.end),
      }
      const interrupted = ahead.some(
        (c) =>
          c !== b && overlap(c.across, facing) > 0 && overlap(c.along, gap) > 0,
      )
      return interrupted ? [] : [gap]
    })
  })
}

function elasticSlices(items: AxisItem[]): Interval[] {
  const cuts = [
    ...new Set(items.flatMap(({ along }) => [along.start, along.end])),
  ].sort((a, b) => a - b)
  const moveOnly = items.filter(isMoveOnly).map(({ along }) => along)
  const resizable = items
    .filter((item) => !isMoveOnly(item))
    .map(({ along }) => along)
  const rigid = [...facingGaps(items), ...moveOnly]
  return cuts
    .slice(1)
    .map((end, i) => ({ start: cuts[i], end }))
    .filter(
      (slice) =>
        resizable.some((zone) => covers(zone, slice)) &&
        !rigid.some((zone) => covers(zone, slice)),
    )
}

function floorsOf(lengths: number[], demands: Demand[]): number[] {
  const floors = new Map<number, number>()

  function neededScale({ from, to, kept }: Demand) {
    let settled = 0
    let pending = 0
    for (let slice = from; slice < to; slice++) {
      const floor = floors.get(slice)
      if (floor === undefined) pending += lengths[slice]
      else settled += lengths[slice] * floor
    }
    return pending > 0 ? (kept - settled) / pending : -Infinity
  }

  let open = demands
  while (open.length) {
    const needs = open.map(neededScale)
    const level = Math.min(1, Math.max(0, ...needs))
    if (level === 0) break
    open.forEach(({ from, to }, i) => {
      if (needs[i] < level) return
      for (let slice = from; slice < to; slice++)
        if (!floors.has(slice)) floors.set(slice, level)
    })
    open = open.filter((_, i) => needs[i] < level)
  }
  return lengths.map((_, slice) => floors.get(slice) ?? 0)
}

function sharedScale(stretches: Stretch[], target: number): number {
  let floored = 0
  let free = sum(stretches.map(({ length }) => length))
  for (const { length, floor } of [...stretches].sort(
    (a, b) => b.floor - a.floor,
  )) {
    const scale = (target - floored) / free
    if (scale >= floor) return scale
    floored += length * floor
    free -= length
  }
  return 0
}

function axisResizer(
  items: AxisItem[],
  edge: RowEnd | undefined,
): (delta: number) => Travel[] {
  if (!edge) return () => items.map(() => ({ shift: 0, growth: 0 }))
  const slices = elasticSlices(items)
  const lengths = slices.map(lengthOf)
  const runs = items.map(({ along }) => ({
    from: slices.filter((slice) => slice.end <= along.start).length,
    to: slices.filter((slice) => slice.end <= along.end).length,
  }))
  const floors = floorsOf(
    lengths,
    items.flatMap(({ along, minLength }, i) => {
      if (minLength === undefined) return []
      const elastic = sum(lengths.slice(runs[i].from, runs[i].to))
      return [{ ...runs[i], kept: minLength - (lengthOf(along) - elastic) }]
    }),
  )
  const stretches = lengths.map((length, i) => ({ length, floor: floors[i] }))
  const total = sum(lengths)

  return (delta) => {
    const scale = sharedScale(
      stretches,
      total + (edge === 'end' ? delta : -delta),
    )
    const grown = runningTotals(
      stretches.map(
        ({ length, floor }) => length * (Math.max(scale, floor) - 1),
      ),
    )
    const anchored = edge === 'end' ? 0 : grown[stretches.length]
    return runs.map(({ from, to }) => ({
      shift: grown[from] - anchored,
      growth: grown[to] - grown[from],
    }))
  }
}

function intervalOf(start: number, length: number): Interval {
  return { start, end: start + length }
}

/**
 * Prepares a drag of `edges` of the boxes' shared bounds; the result places every box for a pointer `delta`, with the opposite side anchored.
 * Boxes stretch between facing gaps and move-only boxes, which keep their length, and no box shrinks below its minimum.
 */
export function selectionResizer(
  boxes: SelectionBox[],
  edges: SelectionResizeEdges,
): (delta: Point2D) => Bounds[] {
  const resizeColumns = axisResizer(
    boxes.map((box) => ({
      along: intervalOf(box.x, box.width),
      across: intervalOf(box.y, box.height),
      minLength: box.moveOnly ? undefined : box.minWidth,
    })),
    edges.x,
  )
  const resizeRows = axisResizer(
    boxes.map((box) => ({
      along: intervalOf(box.y, box.height),
      across: intervalOf(box.x, box.width),
      minLength: box.moveOnly ? undefined : box.minHeight,
    })),
    edges.y,
  )

  return (delta) => {
    const columns = resizeColumns(delta.x)
    const rows = resizeRows(delta.y)
    return boxes.map((box, i) => ({
      x: box.x + columns[i].shift,
      y: box.y + rows[i].shift,
      width: box.width + columns[i].growth,
      height: box.height + rows[i].growth,
    }))
  }
}
