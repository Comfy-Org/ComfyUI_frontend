import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { bulbPositions, LinkLights } from '@/renderer/core/canvas/linkLights'

describe('bulbPositions', () => {
  it.for([
    {
      name: 'spaces bulbs by distance along a bent line, starting half a space in, facing along the wire',
      points: [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 25 }
      ],
      spacing: 20,
      expected: [
        { x: 10, y: 0, dx: 1, dy: 0 },
        { x: 30, y: 0, dx: 0, dy: 1 },
        { x: 30, y: 20, dx: 0, dy: 1 }
      ]
    },
    {
      name: 'skips zero-length segments',
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 50 }
      ],
      spacing: 20,
      expected: [
        { x: 0, y: 10, dx: 0, dy: 1 },
        { x: 0, y: 30, dx: 0, dy: 1 }
      ]
    },
    {
      name: 'places none on a link shorter than half a space',
      points: [
        { x: 0, y: 0 },
        { x: 9, y: 0 }
      ],
      spacing: 20,
      expected: []
    }
  ])('$name', ({ points, spacing, expected }) => {
    expect(bulbPositions(points, spacing)).toEqual(expected)
  })
})

describe('LinkLights', () => {
  function paintedFills(lights: LinkLights): number {
    const fill = vi.fn()
    lights.paint(
      fromPartial<CanvasRenderingContext2D>({
        save: vi.fn(),
        restore: vi.fn(),
        stroke: vi.fn(),
        fill,
        globalAlpha: 1
      }),
      0
    )
    return fill.mock.calls.length
  }

  const wire = [
    { x: 0, y: 0 },
    { x: 100, y: 0 }
  ]

  it('paints the bulbs strung since the strings were last taken down', () => {
    const lights = new LinkLights()
    const emptyRevision = lights.revision
    expect(paintedFills(lights)).toBe(0)

    lights.string(wire, 'link-1')
    expect(paintedFills(lights)).toBeGreaterThan(0)

    lights.clear()
    expect(paintedFills(lights)).toBe(0)
    expect(lights.revision).not.toBe(emptyRevision)
  })

  it.for([
    {
      name: 'hangs the bulbs of a link that crosses the area in view',
      area: { x: 40, y: -10, width: 20, height: 20 },
      painted: true
    },
    {
      name: 'hangs no bulbs for a link outside the area in view',
      area: { x: 0, y: 200, width: 100, height: 100 },
      painted: false
    }
  ])('$name', ({ area, painted }) => {
    const lights = new LinkLights()
    lights.clear(area)
    lights.string(wire, 'link-1')

    expect(paintedFills(lights) > 0).toBe(painted)
  })
})
