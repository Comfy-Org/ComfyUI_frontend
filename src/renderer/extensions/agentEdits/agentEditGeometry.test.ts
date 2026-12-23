import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { describe, expect, it } from 'vitest'

import { createTestDragAndScale } from '@/utils/__tests__/canvasTestUtils'

import {
  areasAround,
  framingFor,
  inReadingOrder,
  isInView,
  placeCrossing,
  placeCursor,
  pointPastEdge,
  seatOn,
} from './agentEditGeometry'

const view = { x: 100, y: 100, width: 800, height: 600 }

function box(x: number, y: number, width = 200, height = 100) {
  return { x, y, width, height }
}

describe(isInView, () => {
  it.for([
    { name: 'fully inside', rect: box(300, 300), inView: true },
    { name: '40px showing', rect: box(-60, 300), inView: true },
    { name: 'a sliver showing', rect: box(-80, 300), inView: false },
    { name: 'a sliver at the bottom', rect: box(300, 680), inView: false },
    {
      name: 'a third of a small node showing',
      rect: box(80, 300, 30, 30),
      inView: true,
    },
    { name: 'beside the view', rect: box(1000, 300), inView: false },
    { name: 'below the view', rect: box(300, 900), inView: false },
    {
      name: 'larger than the view and filling it',
      rect: box(-5000, -5000, 10000, 10000),
      inView: true,
    },
  ])('$name: $inView', ({ rect, inView }) => {
    expect(isInView(rect, view)).toBe(inView)
  })
})

describe(seatOn, () => {
  const minimap = box(700, 500)
  const areas = areasAround(view, minimap)

  it.for([
    { name: 'in the open', rect: box(300, 300), seat: { x: 492, y: 392 } },
    {
      name: 'above the minimap',
      rect: box(710, 420, 150, 200),
      seat: { x: 852, y: 455 },
    },
    {
      name: 'beside the minimap when nothing shows above it',
      rect: box(600, 520, 250, 150),
      seat: { x: 676, y: 655 },
    },
    { name: 'behind the minimap', rect: box(710, 510, 100, 80), seat: null },
    {
      name: 'at the right edge',
      rect: box(860, 300),
      seat: { x: 876, y: 392 },
    },
  ])('rests $name', ({ rect, seat }) => {
    expect(seatOn(rect, 1, areas, { hasCursor: false })).toEqual(seat)
  })

  it('stays a little longer than it would take to arrive', () => {
    const rect = box(875, 300)
    expect(seatOn(rect, 1, areas, { hasCursor: false })).toBeNull()
    expect(seatOn(rect, 1, areas, { hasCursor: true })).not.toBeNull()
    expect(seatOn(box(885, 300), 1, areas, { hasCursor: true })).toBeNull()
  })
})

describe(framingFor, () => {
  const viewport = [0, 0, 1000, 800] as const

  function scaleFor(target: ReadOnlyRect) {
    const ds = createTestDragAndScale(1000, 800)
    const { bounds, ...framing } = framingFor(target, viewport)
    ds.fitToBounds(bounds, framing)
    return ds.scale
  }

  it('shows a small node at 100%, not closer', () => {
    expect(scaleFor([3000, 300, 200, 100])).toBe(1)
  })

  it('zooms out until a wide group fits', () => {
    expect(scaleFor([0, 0, 3000, 300])).toBe(0.25)
  })

  it('keeps the target centered', () => {
    const { bounds } = framingFor([3000, 300, 200, 100], viewport)
    expect(bounds).toEqual([2725, 50, 750, 600])
  })
})

describe(inReadingOrder, () => {
  it('reads rows from the top, each from the left, allowing for uneven tops', () => {
    const items = [
      { name: 'lower', rect: box(0, 260) },
      { name: 'right', rect: box(500, 100) },
      { name: 'left', rect: box(0, 130) },
    ]
    expect(inReadingOrder(items).map(({ name }) => name)).toEqual([
      'left',
      'right',
      'lower',
    ])
  })
})

describe(placeCursor, () => {
  const label = { width: 110, height: 26 }
  const minimap = box(700, 500)
  const areas = areasAround(view, minimap)

  it.for([
    {
      name: 'leaves it alone in the open',
      tip: { x: 300, y: 300 },
      pointer: { x: 300, y: 300 },
      labelX: 316,
    },
    {
      name: 'slides only the label at the right edge',
      tip: { x: 860, y: 300 },
      pointer: { x: 860, y: 300 },
      labelX: 790,
    },
    {
      name: 'moves above the minimap',
      tip: { x: 760, y: 480 },
      pointer: { x: 760, y: 455 },
      labelX: 776,
    },
    {
      name: 'moves beside the minimap when that is closer',
      tip: { x: 690, y: 640 },
      pointer: { x: 676, y: 640 },
      labelX: 590,
    },
    {
      name: 'moves up from the bottom edge',
      tip: { x: 300, y: 900 },
      pointer: { x: 300, y: 655 },
      labelX: 316,
    },
  ])('$name', ({ tip, pointer, labelX }) => {
    const place = placeCursor(tip, label, areas)
    expect(place.pointer).toEqual(pointer)
    expect(place.label.x).toBe(labelX)
  })
})

describe(placeCrossing, () => {
  it('starts where the cursor was held inside the edge and then moves in a straight line', () => {
    const label = { width: 110, height: 26 }
    const inner = { x: 860, y: 300 }
    const place = (x: number, pull: number) =>
      placeCrossing({ x, y: 300 }, { inner, pull }, label, [view])

    expect(placeCursor(inner, label, [view])).toMatchObject(place(860, 1))
    expect(place(890, 0.5).label.x).toBe(863)
    expect(place(920, 0)).toEqual({
      pointer: { x: 920, y: 300 },
      label: { x: 936, y: 319 },
    })
  })
})

describe(pointPastEdge, () => {
  it.for([
    { name: 'right', toward: { x: 90000, y: 400 }, x: 950, y: 400 },
    { name: 'left', toward: { x: 400, y: 400 }, x: -100, y: 400 },
    { name: 'bottom', toward: { x: 500, y: 9000 }, x: 500, y: 750 },
    { name: 'top', toward: { x: 500, y: -9000 }, x: 500, y: 0 },
    {
      name: 'the edge it reaches first',
      toward: { x: 1000, y: 800 },
      x: 937.5,
      y: 750,
    },
  ])('stops just past the edge: $name', ({ toward, x, y }) => {
    const point = pointPastEdge(view, { x: 500, y: 400 }, toward)
    expect(point.x).toBeCloseTo(x)
    expect(point.y).toBeCloseTo(y)
  })

  it('stays put without a direction', () => {
    const from = { x: 500, y: 400 }
    expect(pointPastEdge(view, from, from)).toEqual(from)
  })
})
