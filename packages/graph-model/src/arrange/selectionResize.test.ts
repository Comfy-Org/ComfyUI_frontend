import { describe, expect, it } from 'vitest'

import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

import { selectionResizer } from './selectionResize'
import type { ResizableBox, SelectionHandle } from './selectionResize'

function box(
  x: number,
  y: number,
  width: number,
  height: number,
  rest: Partial<ResizableBox> = {}
): ResizableBox {
  return { x, y, width, height, minWidth: 10, minHeight: 10, ...rest }
}

function rects(boxes: Bounds[]) {
  return boxes.map(({ x, y, width, height }) => [x, y, width, height])
}

function overlaps(a: Bounds, b: Bounds) {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  )
}

describe('selectionResizer', () => {
  it.for<{
    name: string
    boxes: ResizableBox[]
    handle: SelectionHandle
    delta: Point2D
    expected: number[][]
  }>([
    {
      name: 'grows side-by-side boxes in proportion and keeps their gap',
      boxes: [box(0, 0, 100, 50), box(150, 0, 200, 50)],
      handle: { x: 'end' },
      delta: { x: 150, y: 70 },
      expected: [
        [0, 0, 150, 50],
        [200, 0, 300, 50]
      ]
    },
    {
      name: 'anchors on the far side when the near side is dragged',
      boxes: [box(0, 0, 100, 50), box(150, 0, 200, 50)],
      handle: { x: 'start' },
      delta: { x: -150, y: 0 },
      expected: [
        [-150, 0, 150, 50],
        [50, 0, 300, 50]
      ]
    },
    {
      name: 'stretches stacked boxes together and keeps their offset in proportion',
      boxes: [box(0, 0, 200, 50), box(50, 80, 100, 50)],
      handle: { x: 'end' },
      delta: { x: 100, y: 0 },
      expected: [
        [0, 0, 300, 50],
        [75, 80, 150, 50]
      ]
    },
    {
      name: 'keeps the gap between stacked boxes when a taller neighbour spans it',
      boxes: [
        box(0, 0, 100, 100),
        box(0, 130, 100, 100),
        box(130, 0, 100, 230)
      ],
      handle: { y: 'end' },
      delta: { x: 0, y: 100 },
      expected: [
        [0, 0, 100, 150],
        [0, 180, 100, 150],
        [130, 0, 100, 330]
      ]
    },
    {
      name: 'hands the shrink to the boxes that still have room',
      boxes: [
        box(0, 0, 100, 50, { minWidth: 100 }),
        box(150, 0, 200, 50, { minWidth: 50 })
      ],
      handle: { x: 'end' },
      delta: { x: -100, y: 0 },
      expected: [
        [0, 0, 100, 50],
        [150, 0, 100, 50]
      ]
    },
    {
      name: 'stops once every box is at its minimum',
      boxes: [
        box(0, 0, 100, 50, { minWidth: 100 }),
        box(150, 0, 200, 50, { minWidth: 50 })
      ],
      handle: { x: 'end' },
      delta: { x: -500, y: 0 },
      expected: [
        [0, 0, 100, 50],
        [150, 0, 50, 50]
      ]
    },
    {
      name: 'moves a fixed box without resizing it',
      boxes: [box(0, 0, 100, 50), box(150, 0, 30, 50, { fixed: true })],
      handle: { x: 'end' },
      delta: { x: 50, y: 0 },
      expected: [
        [0, 0, 150, 50],
        [200, 0, 30, 50]
      ]
    },
    {
      name: 'does not push a neighbour into a fixed box when shrinking',
      boxes: [
        box(0, 0, 300, 50),
        box(0, 80, 100, 30, { fixed: true }),
        box(120, 80, 180, 50)
      ],
      handle: { x: 'end' },
      delta: { x: -90, y: 0 },
      expected: [
        [0, 0, 210, 50],
        [0, 80, 100, 30],
        [120, 80, 90, 50]
      ]
    },
    {
      name: 'resizes both axes from a corner',
      boxes: [box(0, 0, 100, 50), box(150, 100, 200, 100)],
      handle: { x: 'end', y: 'start' },
      delta: { x: 150, y: -75 },
      expected: [
        [0, -75, 150, 75],
        [200, 50, 300, 150]
      ]
    }
  ])('$name', ({ boxes, handle, delta, expected }) => {
    expect(rects(selectionResizer(boxes)(handle, delta))).toEqual(expected)
  })

  const limits = { minWidth: 100, minHeight: 60 }
  const grid: ResizableBox[] = [
    box(0, 0, 200, 100, limits),
    box(240, 0, 300, 180, limits),
    box(0, 140, 200, 240, limits),
    box(240, 220, 300, 160, limits)
  ]

  it.for<{ handle: SelectionHandle; delta: Point2D }>([
    { handle: { x: 'end', y: 'end' }, delta: { x: 300, y: 200 } },
    { handle: { x: 'end', y: 'end' }, delta: { x: -400, y: -400 } },
    { handle: { x: 'start', y: 'start' }, delta: { x: 250, y: 150 } },
    { handle: { x: 'start', y: 'end' }, delta: { x: -120, y: -90 } }
  ])(
    'never overlaps separate boxes or shrinks one below its minimum ($handle.x/$handle.y by $delta.x, $delta.y)',
    ({ handle, delta }) => {
      const after = selectionResizer(grid)(handle, delta)

      expect(
        after.flatMap((a, i) => after.slice(i + 1).map((b) => overlaps(a, b)))
      ).not.toContain(true)
      expect(
        after.map(
          ({ width, height }) =>
            width >= limits.minWidth && height >= limits.minHeight
        )
      ).not.toContain(false)
    }
  )
})
