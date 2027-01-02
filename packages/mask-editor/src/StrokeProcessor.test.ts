import { describe, it, expect } from 'vitest'
import { StrokeProcessor } from './StrokeProcessor'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'

describe('StrokeProcessor', () => {
  it('should generate equidistant points from irregular input', () => {
    const spacing = 10
    const processor = new StrokeProcessor(spacing)
    const outputPoints: Point[] = []

    const inputPoints: Point[] = [
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 25, y: 0 },
      { x: 30, y: 0 },
      { x: 100, y: 0 },
    ]

    for (const p of inputPoints) {
      outputPoints.push(...processor.addPoint(p))
    }
    outputPoints.push(...processor.endStroke())

    expect(outputPoints.length).toBeGreaterThan(0)

    const distances: number[] = []
    for (let i = 1; i < outputPoints.length; i++) {
      const dx = outputPoints[i].x - outputPoints[i - 1].x
      const dy = outputPoints[i].y - outputPoints[i - 1].y
      distances.push(Math.hypot(dx, dy))
    }

    for (let i = 0; i < distances.length; i++) {
      const d = distances[i]
      if (Math.abs(d - spacing) > 0.5) {
        console.log(
          `Distance mismatch at index ${i}: ${d} (expected ${spacing})`,
        )
        console.log(`Point ${i}:`, outputPoints[i])
        console.log(`Point ${i + 1}:`, outputPoints[i + 1])
      }
      expect(
        d,
        'collinear control points make a straight Catmull-Rom curve and resampleSegment never emits a segment end point, so every gap, including across segment joins, is one spacing',
      ).toBeCloseTo(spacing, 1)
    }
  })

  it('should handle a simple 3-point stroke', () => {
    const spacing = 5
    const processor = new StrokeProcessor(spacing)
    const points: Point[] = []

    points.push(...processor.addPoint({ x: 0, y: 0 }))
    points.push(...processor.addPoint({ x: 10, y: 0 }))
    points.push(...processor.addPoint({ x: 20, y: 0 }))
    points.push(...processor.endStroke())

    expect(points.length).toBeGreaterThan(0)

    for (let i = 1; i < points.length; i++) {
      const dx = points[i].x - points[i - 1].x
      const dy = points[i].y - points[i - 1].y
      const d = Math.hypot(dx, dy)
      expect(d).toBeCloseTo(spacing, 1)
    }
  })

  it('should handle a single point click', () => {
    const spacing = 5
    const processor = new StrokeProcessor(spacing)
    const points: Point[] = []

    points.push(...processor.addPoint({ x: 100, y: 100 }))
    points.push(...processor.endStroke())

    expect(points.length).toBe(1)
    expect(points[0]).toEqual({ x: 100, y: 100 })
  })
})
