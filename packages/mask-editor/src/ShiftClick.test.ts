import { describe, it, expect } from 'vitest'
import { resampleSegment } from './splineUtils'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'

describe('Shift+Click Drawing Logic', () => {
  it('should generate equidistant points across connected segments', () => {
    const spacing = 4
    const startPointAlreadyPainted = spacing
    let remainder = startPointAlreadyPainted
    const outputPoints: Point[] = []

    const pA = { x: 0, y: 0 }
    const pB = { x: 10, y: 0 }
    const pC = { x: 20, y: 0 }

    const result1 = resampleSegment([pA, pB], spacing, remainder)
    outputPoints.push(...result1.points)
    remainder = result1.remainder

    expect(result1.points.length).toBe(2)
    expect(result1.points[0].x).toBeCloseTo(4)
    expect(result1.points[1].x).toBeCloseTo(8)
    expect(
      remainder,
      'the next point at x=12 lies 2 past the end of the 10-long segment',
    ).toBeCloseTo(2)

    const result2 = resampleSegment([pB, pC], spacing, remainder)
    outputPoints.push(...result2.points)

    expect(result2.points.length).toBe(3)
    expect(result2.points[0].x).toBeCloseTo(12)
    expect(result2.points[1].x).toBeCloseTo(16)
    expect(result2.points[2].x).toBeCloseTo(20)

    let prevX = 0
    for (const p of outputPoints) {
      const dist = p.x - prevX
      expect(dist).toBeCloseTo(spacing)
      prevX = p.x
    }
  })

  it('should handle segments shorter than spacing', () => {
    const spacing = 10
    const startPointAlreadyPainted = spacing
    let remainder = startPointAlreadyPainted

    const pA = { x: 0, y: 0 }
    const pB = { x: 5, y: 0 }
    const pC = { x: 15, y: 0 }

    const result1 = resampleSegment([pA, pB], spacing, remainder)
    expect(result1.points.length).toBe(0)
    expect(
      result1.remainder,
      'a 5-long segment leaves the next point 5 more units away',
    ).toBeCloseTo(5)
    remainder = result1.remainder

    const result2 = resampleSegment([pB, pC], spacing, remainder)
    expect(result2.points.length).toBe(1)
    expect(result2.points[0].x).toBeCloseTo(10)
    expect(
      result2.remainder,
      'the next point at 15 from B lies 5 past the end of the 10-long segment',
    ).toBeCloseTo(5)
  })
})
