import { LinkDirection } from '@comfyorg/graph-model/globalEnums'
import type {
  PointTuple as Point,
  Rect,
} from '@comfyorg/shared-frontend-utils/geometry'
import { test as baseTest } from 'vitest'

import {
  addDirectionalOffset,
  containsCenter,
  containsRect,
  createBounds,
  dist2,
  distance,
  expandRectToGrid,
  findPointOnCurve,
  getOrientation,
  isInRect,
  isInRectangle,
  isInsideRectangle,
  isPointInRect,
  overlapBounding,
  rotateLink,
  snapPoint,
} from '@/lib/litegraph/src/measure'

const test = baseTest.extend({})

test('distance calculates correct distance between two points', ({
  expect,
}) => {
  expect(distance([0, 0], [3, 4])).toBe(5)
  expect(distance([1, 1], [4, 5])).toBe(5)
  expect(distance([0, 0], [0, 0])).toBe(0)
})

test('dist2 calculates squared distance between points', ({ expect }) => {
  expect(dist2(0, 0, 3, 4)).toBe(25)
  expect(dist2(1, 1, 4, 5)).toBe(25)
  expect(dist2(0, 0, 0, 0)).toBe(0)
})

test('isInRectangle correctly identifies points inside rectangle', ({
  expect,
}) => {
  expect(isInRectangle(5, 5, 0, 0, 10, 10)).toBe(true)
  expect(isInRectangle(0, 5, 0, 0, 10, 10)).toBe(true)
  expect(isInRectangle(5, 0, 0, 0, 10, 10)).toBe(true)
  expect(isInRectangle(-1, 5, 0, 0, 10, 10)).toBe(false)
  expect(isInRectangle(11, 5, 0, 0, 10, 10)).toBe(false)
})

test('isPointInRect correctly identifies points inside rectangle', ({
  expect,
}) => {
  const rect: Rect = [0, 0, 10, 10]
  expect(isPointInRect([5, 5], rect)).toBe(true)
  expect(isPointInRect([-1, 5], rect)).toBe(false)
})

test('overlapBounding correctly identifies overlapping rectangles', ({
  expect,
}) => {
  const rect1: Rect = [0, 0, 10, 10]
  const rect2: Rect = [5, 5, 10, 10]
  const rect3: Rect = [20, 20, 10, 10]

  expect(overlapBounding(rect1, rect2)).toBe(true)
  expect(overlapBounding(rect1, rect3)).toBe(false)
})

test('containsCenter correctly identifies if rectangle contains center of another', ({
  expect,
}) => {
  const container: Rect = [0, 0, 20, 20]
  const inside: Rect = [5, 5, 10, 10]
  const outside: Rect = [15, 15, 10, 10]

  expect(containsCenter(container, inside)).toBe(true)
  expect(containsCenter(container, outside)).toBe(false)
})

test('addDirectionalOffset correctly adds offsets', ({ expect }) => {
  const point: Point = [10, 10]

  addDirectionalOffset(5, LinkDirection.RIGHT, point)
  expect(point).toEqual([15, 10])

  point[0] = 10
  addDirectionalOffset(5, LinkDirection.LEFT, point)
  expect(point).toEqual([5, 10])

  point[0] = 10
  addDirectionalOffset(5, LinkDirection.DOWN, point)
  expect(point).toEqual([10, 15])

  point[1] = 10
  addDirectionalOffset(5, LinkDirection.UP, point)
  expect(point).toEqual([10, 5])
})

test('findPointOnCurve correctly interpolates curve points', ({ expect }) => {
  const out: Point = [0, 0]
  const start: Point = [0, 0]
  const end: Point = [10, 10]
  const controlA: Point = [0, 10]
  const controlB: Point = [10, 0]

  findPointOnCurve(out, start, end, controlA, controlB, 0.5)
  expect(out[0]).toBeCloseTo(5)
  expect(out[1]).toBeCloseTo(5)
})

test('snapPoint correctly snaps points to grid', ({ expect }) => {
  const point: Point = [12.3, 18.7]

  snapPoint(point, 5)
  expect(point).toEqual([10, 20])

  const point2: Point = [12.3, 18.7]
  expect(snapPoint(point2, 0)).toBe(false)
  expect(point2).toEqual([12.3, 18.7])

  const point3: Point = [15, 24.499]
  expect(snapPoint(point3, 10)).toBe(true)
  expect(point3).toEqual([20, 20])
})

test('snapPoint correctly snaps points to grid using ceil', ({ expect }) => {
  const point: Point = [12.3, 18.7]
  expect(snapPoint(point, 5, 'ceil')).toBe(true)
  expect(point).toEqual([15, 20])

  const point2: Point = [15, 20]
  expect(snapPoint(point2, 5, 'ceil')).toBe(true)
  expect(point2).toEqual([15, 20])

  const point3: Point = [15.1, -18.7]
  expect(snapPoint(point3, 10, 'ceil')).toBe(true)
  expect(point3).toEqual([20, -10])
})

test('expandRectToGrid grows every edge out to the grid', ({ expect }) => {
  const rect: Rect = [12.3, 18.7, 20, 20]
  expect(expandRectToGrid(rect, 10)).toBe(true)
  expect(rect).toEqual([10, 10, 30, 30])

  const alreadyAligned: Rect = [10, 20, 30, 40]
  expect(expandRectToGrid(alreadyAligned, 10)).toBe(true)
  expect(alreadyAligned).toEqual([10, 20, 30, 40])

  const negative: Rect = [-12.3, -18.7, 5, 5]
  expect(expandRectToGrid(negative, 10)).toBe(true)
  expect(negative).toEqual([-20, -20, 20, 10])

  const unsnapped: Rect = [12.3, 18.7, 20, 20]
  expect(expandRectToGrid(unsnapped, 0)).toBe(false)
  expect(unsnapped).toEqual([12.3, 18.7, 20, 20])
})

test('snapPoint correctly snaps points to grid using floor', ({ expect }) => {
  const point: Point = [12.3, 18.7]
  expect(snapPoint(point, 5, 'floor')).toBe(true)
  expect(point).toEqual([10, 15])

  const point2: Point = [15, 20]
  expect(snapPoint(point2, 5, 'floor')).toBe(true)
  expect(point2).toEqual([15, 20])

  const point3: Point = [15.1, -18.7]
  expect(snapPoint(point3, 10, 'floor')).toBe(true)
  expect(point3).toEqual([10, -20])
})

test('createBounds correctly creates bounding box', ({ expect }) => {
  const objects = [
    { boundingRect: [0, 0, 10, 10] as Rect },
    { boundingRect: [5, 5, 10, 10] as Rect },
  ]

  const defaultBounds = createBounds(objects)
  expect(defaultBounds).toEqual([-10, -10, 35, 35])

  const bounds = createBounds(objects, 5)
  expect(bounds).toEqual([-5, -5, 25, 25])

  expect(createBounds([])).toBe(null)
})

test('isInsideRectangle handles edge cases differently from isInRectangle', ({
  expect,
}) => {
  expect(
    isInsideRectangle(0, 5, 0, 0, 10, 10),
    'a point on the left edge is not inside',
  ).toBe(false)
  expect(
    isInsideRectangle(5, 0, 0, 0, 10, 10),
    'a point on the top edge is not inside',
  ).toBe(false)

  expect(isInsideRectangle(0.1, 5, 0, 0, 10, 10)).toBe(true)
  expect(isInsideRectangle(5, 0.1, 0, 0, 10, 10)).toBe(true)

  expect(isInsideRectangle(5, 5, 0, 0, 10, 10)).toBe(true)

  expect(isInsideRectangle(-1, 5, 0, 0, 10, 10)).toBe(false)
  expect(isInsideRectangle(11, 5, 0, 0, 10, 10)).toBe(false)
})

test('containsRect correctly identifies nested rectangles', ({ expect }) => {
  const container: Rect = [0, 0, 20, 20]

  const inside: Rect = [5, 5, 10, 10]
  expect(containsRect(container, inside)).toBe(true)

  const partial: Rect = [15, 15, 10, 10]
  expect(containsRect(container, partial)).toBe(false)

  const outside: Rect = [30, 30, 10, 10]
  expect(containsRect(container, outside)).toBe(false)

  const identical: Rect = [0, 0, 20, 20]
  expect(containsRect(container, identical)).toBe(false)

  const larger: Rect = [-5, -5, 30, 30]
  expect(containsRect(container, larger)).toBe(false)
})

test('rotateLink correctly rotates offsets between directions', ({
  expect,
}) => {
  const testCases = [
    {
      offset: [10, 5] as Point,
      from: LinkDirection.LEFT,
      to: LinkDirection.RIGHT,
      expected: [-10, -5],
    },
    {
      offset: [10, 5] as Point,
      from: LinkDirection.LEFT,
      to: LinkDirection.UP,
      expected: [5, -10],
    },
    {
      offset: [10, 5] as Point,
      from: LinkDirection.LEFT,
      to: LinkDirection.DOWN,
      expected: [-5, 10],
    },
    {
      offset: [10, 5] as Point,
      from: LinkDirection.RIGHT,
      to: LinkDirection.LEFT,
      expected: [-10, -5],
    },
    {
      offset: [10, 5] as Point,
      from: LinkDirection.UP,
      to: LinkDirection.DOWN,
      expected: [-10, -5],
    },
  ]

  for (const { offset, from, to, expected } of testCases) {
    const testOffset = [...offset] as Point
    rotateLink(testOffset, from, to)
    expect(testOffset).toEqual(expected)
  }

  const sameDir = [10, 5] as Point
  rotateLink(sameDir, LinkDirection.LEFT, LinkDirection.LEFT)
  expect(sameDir).toEqual([10, 5])

  const centerCase = [10, 5] as Point
  rotateLink(centerCase, LinkDirection.LEFT, LinkDirection.CENTER)
  expect(centerCase).toEqual([10, 5])

  const noneCase = [10, 5] as Point
  rotateLink(noneCase, LinkDirection.LEFT, LinkDirection.NONE)
  expect(noneCase).toEqual([10, 5])
})

test('getOrientation correctly determines point position relative to line', ({
  expect,
}) => {
  const lineStart: Point = [0, 0]
  const lineEnd: Point = [10, 10]

  expect(
    getOrientation(lineStart, lineEnd, 0, 10),
    'point left of the line',
  ).toBeLessThan(0)

  expect(
    getOrientation(lineStart, lineEnd, 10, 0),
    'point right of the line',
  ).toBeGreaterThan(0)

  expect(getOrientation(lineStart, lineEnd, 5, 5), 'point on the line').toBe(0)

  const hLineEnd: Point = [10, 0]
  expect(
    getOrientation(lineStart, hLineEnd, 5, 5),
    'point above a rightward horizontal line (y-up)',
  ).toBeLessThan(0)
  expect(
    getOrientation(lineStart, hLineEnd, 5, -5),
    'point below a rightward horizontal line (y-up)',
  ).toBeGreaterThan(0)

  const vLineEnd: Point = [0, 10]
  expect(
    getOrientation(lineStart, vLineEnd, 5, 5),
    'point right of an upward vertical line',
  ).toBeGreaterThan(0)
  expect(
    getOrientation(lineStart, vLineEnd, -5, 5),
    'point left of an upward vertical line',
  ).toBeLessThan(0)
})

test('isInRect correctly identifies if point coordinates are inside rectangle', ({
  expect,
}) => {
  const rect: Rect = [0, 0, 10, 10]

  expect(isInRect(5, 5, rect)).toBe(true)

  expect(isInRect(0, 5, rect), 'left edge is inclusive').toBe(true)
  expect(isInRect(5, 0, rect), 'top edge is inclusive').toBe(true)
  expect(isInRect(10, 5, rect), 'right edge is exclusive').toBe(false)
  expect(isInRect(5, 10, rect), 'bottom edge is exclusive').toBe(false)

  expect(isInRect(0, 0, rect), 'top-left corner').toBe(true)
  expect(isInRect(10, 0, rect), 'top-right corner').toBe(false)
  expect(isInRect(0, 10, rect), 'bottom-left corner').toBe(false)
  expect(isInRect(10, 10, rect), 'bottom-right corner').toBe(false)

  expect(isInRect(-1, 5, rect)).toBe(false)
  expect(isInRect(11, 5, rect)).toBe(false)
  expect(isInRect(5, -1, rect)).toBe(false)
  expect(isInRect(5, 11, rect)).toBe(false)
})
