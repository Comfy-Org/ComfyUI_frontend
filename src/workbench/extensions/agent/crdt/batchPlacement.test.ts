import { describe, expect, it } from 'vitest'

import type { Bounds as PlacementRect } from '@comfyorg/shared-frontend-utils/geometry'
import {
  DISCONNECTED_GAP_PX,
  MAX_SEPARATED_BATCH,
  PLACEMENT_GUTTER_PX,
  placementOffset,
  separateBatch,
} from './batchPlacement'

const rect = (
  x: number,
  y: number,
  width = 200,
  height = 100,
): PlacementRect => ({ x, y, width, height })

function collidingRect(): PlacementRect {
  return rect(0, 0)
}

function spacedRect(_: unknown, index: number): PlacementRect {
  return rect(index * 1000, 0)
}

describe('placementOffset', () => {
  it.for([
    {
      name: 'empty canvas keeps the batch layout',
      existing: [],
      viewport: null,
      incoming: [rect(9000, 9000)],
    },
    {
      name: 'a batch with no new nodes has nothing to move',
      existing: [rect(0, 0)],
      viewport: null,
      incoming: [],
    },
    {
      name: 'a batch overlapping existing content stays put',
      existing: [rect(0, 0)],
      viewport: null,
      incoming: [rect(100, 50)],
    },
    {
      name: 'a batch within the gap of existing content stays put',
      existing: [rect(0, 0)],
      viewport: null,
      incoming: [rect(200 + DISCONNECTED_GAP_PX - 1, 0)],
    },
    {
      name: 'a far batch visible in the viewport stays put',
      existing: [rect(0, 0)],
      viewport: rect(8500, 8500, 2000, 1500),
      incoming: [rect(9000, 9000)],
    },
  ])('$name', ({ existing, viewport, incoming }) => {
    expect(placementOffset({ existing, viewport, incoming })).toBeNull()
  })

  it.for([
    {
      name: 'a far offscreen batch, no viewport known',
      viewport: null,
    },
    {
      name: 'a far offscreen batch, viewport elsewhere',
      viewport: rect(-500, -500, 1200, 900),
    },
  ])('moves $name beside existing content', ({ viewport }) => {
    expect(
      placementOffset({
        existing: [rect(0, 0)],
        viewport,
        incoming: [rect(9000, 9000)],
      }),
    ).toEqual({ dx: 200 + PLACEMENT_GUTTER_PX - 9000, dy: -9000 })
  })

  it.for([
    { name: 'no viewport known', viewport: null },
    {
      name: 'the collision visible on screen',
      viewport: rect(0, 0, 2000, 1500),
    },
  ])(
    'moves a batch that lands on an existing node, as one block, to the nearest clear area, $name',
    ({ viewport }) => {
      expect(
        placementOffset({
          existing: [rect(0, 0), rect(300, 0)],
          viewport,
          incoming: [rect(-400, 50), rect(350, 60), rect(1000, 400)],
          moveCollisions: true,
        }),
      ).toEqual({ dx: 0, dy: 130 })
    },
  )

  it('moves a connected batch only as far as its own nodes need, not its bounding box', () => {
    expect(
      placementOffset({
        existing: [rect(0, 0), rect(300, 0)],
        viewport: null,
        incoming: [rect(-400, 50), rect(350, 60), rect(1000, 400)],
        moveCollisions: true,
        connectedBatch: true,
      }),
    ).toEqual({ dx: 0, dy: 120 })
  })

  it.for([
    {
      name: 'up when the shorter vertical path is clear',
      obstacles: [rect(300, 150)],
      expected: { dx: 0, dy: -180 },
    },
    {
      name: 'right when the second incoming node blocks the upward path',
      obstacles: [rect(300, 150), rect(600, -200)],
      expected: { dx: 280, dy: 0 },
    },
    {
      name: 'down when the second incoming node blocks the upward path',
      obstacles: [rect(600, -200)],
      expected: { dx: 0, dy: 180 },
    },
  ])('moves a connected batch $name', ({ obstacles, expected }) => {
    expect(
      placementOffset({
        existing: [rect(0, 0), rect(300, 0), rect(8000, 0), ...obstacles],
        viewport: null,
        incoming: [rect(300, 0), rect(600, 0)],
        moveCollisions: true,
        connectedBatch: true,
      }),
    ).toEqual(expected)
  })

  it('moves left when that is the shortest clear translation', () => {
    expect(
      placementOffset({
        existing: [rect(490, 0, 200, 500)],
        viewport: null,
        incoming: [rect(300, 0, 200, 500)],
        moveCollisions: true,
        connectedBatch: true,
      }),
    ).toEqual({ dx: -90, dy: 0 })
  })

  it.for([
    {
      name: 'inside the existing hull without touching a node',
      existing: [rect(0, 0), rect(600, 400)],
      incoming: [rect(300, 150)],
    },
    {
      name: 'touching an existing node at its edge',
      existing: [rect(0, 0)],
      incoming: [rect(200, 0)],
    },
  ])('leaves a batch $name', ({ existing, incoming }) => {
    expect(
      placementOffset({
        existing,
        viewport: null,
        incoming,
        moveCollisions: true,
      }),
    ).toBeNull()
  })

  it('fires at exactly the gap threshold', () => {
    expect(
      placementOffset({
        existing: [rect(0, 0)],
        viewport: null,
        incoming: [rect(200 + DISCONNECTED_GAP_PX, 0)],
      }),
    ).toEqual({ dx: -DISCONNECTED_GAP_PX + PLACEMENT_GUTTER_PX, dy: 0 })
  })

  it('fires on vertical-only separation', () => {
    expect(
      placementOffset({
        existing: [rect(0, 0)],
        viewport: null,
        incoming: [rect(0, 5000)],
      }),
    ).toEqual({ dx: 200 + PLACEMENT_GUTTER_PX, dy: -5000 })
  })

  it('translates the whole batch hull, preserving relative layout', () => {
    const offset = placementOffset({
      existing: [rect(0, 0, 100, 100), rect(300, 200, 100, 100)],
      viewport: null,
      incoming: [rect(5000, 5000, 100, 100), rect(5200, 5100, 100, 100)],
    })
    expect(offset).toEqual({
      dx: 400 + PLACEMENT_GUTTER_PX - 5000,
      dy: -5000,
    })
  })
})

describe('separateBatch', () => {
  it('keeps a batch whose nodes are already clear exactly as planned', () => {
    expect(separateBatch([rect(0, 0)], [rect(400, 0), rect(400, 300)])).toEqual(
      [
        { dx: 0, dy: 0 },
        { dx: 0, dy: 0 },
      ],
    )
  })

  it('moves only the later of two batch nodes that land on each other', () => {
    const [first, second] = separateBatch(
      [],
      [rect(0, 0, 400, 262), rect(0, 240, 400, 262)],
    )
    expect(first).toEqual({ dx: 0, dy: 0 })
    const moved = rect(second.dx, 240 + second.dy, 400, 262)
    expect(
      moved.y >= 262 + PLACEMENT_GUTTER_PX ||
        moved.x >= 400 + PLACEMENT_GUTTER_PX ||
        moved.x + moved.width <= -PLACEMENT_GUTTER_PX ||
        moved.y + moved.height <= -PLACEMENT_GUTTER_PX,
    ).toBe(true)
  })

  it('never moves existing content and clears it as well as earlier nodes', () => {
    const existing = [rect(0, 0, 400, 262)]
    const incoming = [rect(0, 200, 400, 262), rect(0, 200, 400, 262)]
    const offsets = separateBatch(existing, incoming)
    const placed = incoming.map((r, i) => ({
      ...r,
      x: r.x + offsets[i].dx,
      y: r.y + offsets[i].dy,
    }))
    const all = [...existing, ...placed]
    expect(
      all.flatMap((a, index) =>
        all
          .slice(index + 1)
          .map(
            (b) =>
              a.x < b.x + b.width &&
              b.x < a.x + a.width &&
              a.y < b.y + b.height &&
              b.y < a.y + a.height,
          ),
      ),
    ).toEqual([false, false, false])
  })

  it('moves a displaced node clear of the planned slots of later nodes', () => {
    const offsets = separateBatch([], [rect(0, 0), rect(0, 50), rect(0, 200)])
    expect(offsets[0]).toEqual({ dx: 0, dy: 0 })
    expect(offsets[2]).toEqual({ dx: 0, dy: 0 })
  })

  it('separates overlapping nodes at the size cap', () => {
    const incoming = [
      rect(0, 0),
      ...Array.from({ length: MAX_SEPARATED_BATCH - 1 }, spacedRect),
    ]

    expect(separateBatch([], incoming)[1]).not.toEqual({ dx: 0, dy: 0 })
  })

  it('leaves a batch above the size cap as planned', () => {
    const incoming = Array.from(
      { length: MAX_SEPARATED_BATCH + 1 },
      collidingRect,
    )
    expect(separateBatch([], incoming)).toEqual(
      Array(MAX_SEPARATED_BATCH + 1).fill({ dx: 0, dy: 0 }),
    )
  })
})
