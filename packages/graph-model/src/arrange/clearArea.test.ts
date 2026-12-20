import { describe, expect, it } from 'vitest'

import type { Bounds, Point2D } from '@comfyorg/shared-frontend-utils/geometry'

import { nearestClearOffset } from './clearArea'

const area: Bounds = { x: 0, y: 0, width: 100, height: 100 }

function column(left: number, right: number): Bounds {
  return { x: left, y: -1000, width: right - left, height: 2000 }
}

describe('nearestClearOffset', () => {
  it.for<{
    name: string
    areas: Bounds[]
    obstacles: Bounds[]
    expected: Point2D
  }>([
    {
      name: 'stays where nothing overlaps it, even inside the gutter',
      areas: [area],
      obstacles: [{ x: 105, y: 0, width: 200, height: 100 }],
      expected: { x: 0, y: 0 },
    },
    {
      name: 'slides left off an obstacle covering its right side',
      areas: [area],
      obstacles: [column(60, 260)],
      expected: { x: -50, y: 0 },
    },
    {
      name: 'slides up off an obstacle covering its bottom edge',
      areas: [area],
      obstacles: [{ x: -1000, y: 70, width: 2000, height: 200 }],
      expected: { x: 0, y: -40 },
    },
    {
      name: 'passes a gap too narrow to hold it',
      areas: [area],
      obstacles: [column(-130, -40), column(50, 150), column(200, 300)],
      expected: { x: -240, y: 0 },
    },
    {
      name: 'moves diagonally into a pocket nearer than any straight slide',
      areas: [area],
      obstacles: [
        { x: 50, y: -1000, width: 100, height: 1020 },
        { x: -1000, y: 50, width: 1020, height: 100 },
      ],
      expected: { x: 30, y: 30 },
    },
    {
      name: 'moves right when both sides are equally near',
      areas: [area],
      obstacles: [column(-50, 150)],
      expected: { x: 160, y: 0 },
    },
    {
      name: 'moves straight down rather than equally far diagonally',
      areas: [area],
      obstacles: [
        { x: -1000, y: -1000, width: 3000, height: 1089 },
        { x: -1000, y: -1000, width: 1010, height: 1091 },
      ],
      expected: { x: 0, y: 101 },
    },
    {
      name: 'takes the smaller sideways step of two equally long moves',
      areas: [area],
      obstacles: [
        { x: -1000, y: -1000, width: 1011, height: 3000 },
        { x: -1000, y: -1000, width: 1211, height: 1210 },
      ],
      expected: { x: 21, y: 220 },
    },
    {
      name: 'keeps several areas astride an obstacle that none of them overlaps',
      areas: [area, { ...area, x: 300 }],
      obstacles: [column(-200, 20), column(150, 250)],
      expected: { x: 30, y: 0 },
    },
    {
      name: 'moves several areas past a spot that only clears the overlapped one',
      areas: [area, { ...area, x: 300 }],
      obstacles: [column(60, 260)],
      expected: { x: 270, y: 0 },
    },
    {
      name: 'moves a large batch out of a large scattered graph',
      areas: Array.from({ length: 40 }, (_, index) => ({
        x: 2000 + ((index * 331) % 1501),
        y: 1500 + ((index * 197) % 1103),
        width: 240,
        height: 130,
      })),
      obstacles: Array.from({ length: 1000 }, (_, index) => ({
        x: (index * 137) % 6007,
        y: (index * 251) % 4513,
        width: 210 + (index % 7) * 15,
        height: 110 + (index % 5) * 20,
      })),
      expected: { x: 107, y: -2675 },
    },
  ])('$name', ({ areas, obstacles, expected }) => {
    expect(nearestClearOffset(areas, obstacles, 10)).toEqual(expected)
  })
})
