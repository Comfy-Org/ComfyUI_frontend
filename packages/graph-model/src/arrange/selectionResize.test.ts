import { describe, expect, it } from 'vitest'

import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

import { selectionResizer } from './selectionResize'
import type { SelectionBox, SelectionResizeEdges } from './selectionResize'

function box(
  x: number,
  y: number,
  width: number,
  height: number,
  minimum: { minWidth?: number; minHeight?: number } = {},
): SelectionBox {
  return { x, y, width, height, minWidth: 10, minHeight: 10, ...minimum }
}

function moveOnlyBox(
  x: number,
  y: number,
  width: number,
  height: number,
): SelectionBox {
  return { x, y, width, height, moveOnly: true }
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
    boxes: SelectionBox[]
    edges: SelectionResizeEdges
    delta: Point2D
    expected: number[][]
  }>([
    {
      name: 'grows side-by-side boxes in proportion and keeps their gap',
      boxes: [box(0, 0, 100, 50), box(150, 0, 200, 50)],
      edges: { x: 'end' },
      delta: { x: 150, y: 70 },
      expected: [
        [0, 0, 150, 50],
        [200, 0, 300, 50],
      ],
    },
    {
      name: 'anchors on the far side when the near side is dragged',
      boxes: [box(0, 0, 100, 50), box(150, 0, 200, 50)],
      edges: { x: 'start' },
      delta: { x: -150, y: 0 },
      expected: [
        [-150, 0, 150, 50],
        [50, 0, 300, 50],
      ],
    },
    {
      name: 'stretches stacked boxes together and keeps their offset in proportion',
      boxes: [box(0, 0, 200, 50), box(50, 80, 100, 50)],
      edges: { x: 'end' },
      delta: { x: 100, y: 0 },
      expected: [
        [0, 0, 300, 50],
        [75, 80, 150, 50],
      ],
    },
    {
      name: 'keeps the gap between stacked boxes when a taller neighbour spans it',
      boxes: [
        box(0, 0, 100, 100),
        box(0, 130, 100, 100),
        box(130, 0, 100, 230),
      ],
      edges: { y: 'end' },
      delta: { x: 70, y: 100 },
      expected: [
        [0, 0, 100, 150],
        [0, 180, 100, 150],
        [130, 0, 100, 330],
      ],
    },
    {
      name: 'hands the shrink to the boxes that still have room',
      boxes: [
        box(0, 0, 100, 50, { minWidth: 100 }),
        box(150, 0, 200, 50, { minWidth: 50 }),
      ],
      edges: { x: 'end' },
      delta: { x: -100, y: 0 },
      expected: [
        [0, 0, 100, 50],
        [150, 0, 100, 50],
      ],
    },
    {
      name: 'stops once every box is at its minimum',
      boxes: [
        box(0, 0, 100, 50, { minWidth: 100 }),
        box(150, 0, 200, 50, { minWidth: 50 }),
      ],
      edges: { x: 'end' },
      delta: { x: -500, y: 0 },
      expected: [
        [0, 0, 100, 50],
        [150, 0, 50, 50],
      ],
    },
    {
      name: 'stops a shared column at the minimum of its tightest box',
      boxes: [
        box(0, 0, 200, 50, { minWidth: 150 }),
        box(0, 80, 200, 50, { minWidth: 50 }),
      ],
      edges: { x: 'end' },
      delta: { x: -500, y: 0 },
      expected: [
        [0, 0, 150, 50],
        [0, 80, 150, 50],
      ],
    },
    {
      name: 'lets a box keep shrinking beside a neighbour that reached its minimum',
      boxes: [
        box(0, 0, 300, 50, { minWidth: 100 }),
        box(290, 100, 200, 50, { minWidth: 200 }),
      ],
      edges: { x: 'end' },
      delta: { x: -100, y: 0 },
      expected: [
        [0, 0, 200, 50],
        [190, 100, 200, 50],
      ],
    },
    {
      name: 'shrinks a spanning box to its own minimum, not to its neighbours',
      boxes: [
        box(0, 0, 1000, 50, { minWidth: 200 }),
        box(0, 100, 100, 50, { minWidth: 100 }),
        box(120, 100, 880, 50, { minWidth: 100 }),
      ],
      edges: { x: 'end' },
      delta: { x: -5000, y: 0 },
      expected: [
        [0, 0, 220, 50],
        [0, 100, 100, 50],
        [120, 100, 100, 50],
      ],
    },
    {
      name: 'stops a box that spans a gap exactly at its minimum',
      boxes: [
        box(0, 0, 100, 50),
        box(150, 0, 100, 50),
        box(0, 80, 250, 50, { minWidth: 150 }),
      ],
      edges: { x: 'end' },
      delta: { x: -500, y: 0 },
      expected: [
        [0, 0, 50, 50],
        [100, 0, 50, 50],
        [0, 80, 150, 50],
      ],
    },
    {
      name: 'leaves a box already below its minimum at its size',
      boxes: [box(0, 0, 100, 50, { minWidth: 150 }), box(150, 0, 200, 50)],
      edges: { x: 'end' },
      delta: { x: -60, y: 0 },
      expected: [
        [0, 0, 100, 50],
        [150, 0, 140, 50],
      ],
    },
    {
      name: 'stops stacked boxes at their minimum heights',
      boxes: [
        box(0, 0, 100, 100, { minWidth: 20, minHeight: 100 }),
        box(0, 150, 100, 200, { minWidth: 20, minHeight: 50 }),
      ],
      edges: { y: 'end' },
      delta: { x: 0, y: -500 },
      expected: [
        [0, 0, 100, 100],
        [0, 150, 100, 50],
      ],
    },
    {
      name: 'stretches a box that sits in the gap between two facing boxes',
      boxes: [
        box(0, 0, 100, 100),
        box(300, 0, 100, 100),
        box(150, 20, 100, 50),
      ],
      edges: { x: 'end' },
      delta: { x: 150, y: 0 },
      expected: [
        [0, 0, 150, 100],
        [400, 0, 150, 100],
        [200, 20, 150, 50],
      ],
    },
    {
      name: 'does not treat boxes whose rows only touch as facing',
      boxes: [box(0, 0, 100, 50), box(150, 50, 100, 50), box(0, 120, 250, 50)],
      edges: { x: 'end' },
      delta: { x: 250, y: 0 },
      expected: [
        [0, 0, 200, 50],
        [300, 50, 200, 50],
        [0, 120, 500, 50],
      ],
    },
    {
      name: 'moves a move-only box without resizing it',
      boxes: [box(0, 0, 100, 50), moveOnlyBox(150, 0, 30, 50)],
      edges: { x: 'end' },
      delta: { x: 50, y: 0 },
      expected: [
        [0, 0, 150, 50],
        [200, 0, 30, 50],
      ],
    },
    {
      name: 'does not push a neighbour into a move-only box when shrinking',
      boxes: [
        box(0, 0, 300, 50),
        moveOnlyBox(0, 80, 100, 30),
        box(120, 80, 180, 50),
      ],
      edges: { x: 'end' },
      delta: { x: -90, y: 0 },
      expected: [
        [0, 0, 210, 50],
        [0, 80, 100, 30],
        [120, 80, 90, 50],
      ],
    },
    {
      name: 'resizes both axes from a corner',
      boxes: [box(0, 0, 100, 50), box(150, 100, 200, 100)],
      edges: { x: 'end', y: 'start' },
      delta: { x: 150, y: -75 },
      expected: [
        [0, -75, 150, 75],
        [200, 50, 300, 150],
      ],
    },
  ])('$name', ({ boxes, edges, delta, expected }) => {
    expect(rects(selectionResizer(boxes, edges)(delta))).toEqual(expected)
  })

  const limits = { minWidth: 100, minHeight: 60 }
  const grid: SelectionBox[] = [
    box(0, 0, 200, 100, limits),
    box(240, 0, 300, 180, limits),
    box(0, 140, 200, 240, limits),
    box(240, 220, 300, 160, limits),
  ]

  it.for<{ edges: SelectionResizeEdges; delta: Point2D }>([
    { edges: { x: 'end', y: 'end' }, delta: { x: -400, y: -400 } },
    { edges: { x: 'start', y: 'start' }, delta: { x: 250, y: 150 } },
  ])(
    'never overlaps separate boxes or shrinks one below its minimum ($edges.x/$edges.y by $delta.x, $delta.y)',
    ({ edges, delta }) => {
      const after = selectionResizer(grid, edges)(delta)

      expect(
        after.flatMap((a, i) => after.slice(i + 1).map((b) => overlaps(a, b))),
      ).not.toContain(true)
      expect(
        after.map(
          ({ width, height }) =>
            width >= limits.minWidth && height >= limits.minHeight,
        ),
      ).not.toContain(false)
    },
  )
})
