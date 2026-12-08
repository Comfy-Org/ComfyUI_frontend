import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import { describe, expect, it } from 'vitest'

import { DroopyRopes, ropeReach } from '@/renderer/core/canvas/droopyRopes'

const FRAME = 1000 / 60

const SETTLED_AT = 600 * FRAME

function settle(ropes: DroopyRopes, obstacles: Bounds[] = []) {
  const start = { x: 0, y: 0 }
  const end = { x: 200, y: 0 }
  let points = ropes.pointsFor('link', start, end, 0, obstacles)
  for (let frame = 1; frame <= 600; frame++)
    points = ropes.pointsFor('link', start, end, frame * FRAME, obstacles)
  return points
}

describe('DroopyRopes', () => {
  it.for([20, 200, 1500])(
    'hangs within its reach of the line between ends %i apart',
    (span) => {
      const ropes = new DroopyRopes()
      const start = { x: 0, y: 0 }
      const end = { x: span, y: 0 }
      const reach = ropeReach(start, end)
      const deepest: number[] = []

      for (let frame = 0; frame <= 600; frame++) {
        const points = ropes.pointsFor('link', start, end, frame * FRAME)
        deepest.push(Math.max(...points.map(({ y }) => y)))
        for (const { x } of points) {
          expect(x).toBeGreaterThanOrEqual(start.x - reach)
          expect(x).toBeLessThanOrEqual(end.x + reach)
        }
      }

      expect(Math.max(...deepest)).toBeLessThanOrEqual(reach)
      expect(Math.max(...deepest)).toBeGreaterThan(reach / 2)
    }
  )

  it('hangs below its ends and keeps them pinned', () => {
    const points = settle(new DroopyRopes())

    expect(points[0]).toEqual({ x: 0, y: 0 })
    expect(points.at(-1)).toEqual({ x: 200, y: 0 })
    expect(points[Math.floor(points.length / 2)].y).toBeGreaterThan(20)
  })

  it('stops swinging once settled and swings again when an end moves', () => {
    const ropes = new DroopyRopes()
    settle(ropes)

    expect(ropes.isSwinging()).toBe(false)

    ropes.pointsFor(
      'link',
      { x: 0, y: 0 },
      { x: 260, y: 80 },
      SETTLED_AT + FRAME
    )

    expect(ropes.isSwinging()).toBe(true)
  })

  it.for([
    {
      name: 'rests on a node that rises into its sag',
      node: { x: 60, y: 10, width: 80, height: 100 },
      middleAbove: 6.01,
      middleBelow: 5.99
    },
    {
      name: 'hangs behind a node its line already crosses',
      node: { x: 60, y: -40, width: 80, height: 80 },
      middleAbove: Infinity,
      middleBelow: 0
    }
  ] satisfies {
    name: string
    node: Bounds
    middleAbove: number
    middleBelow: number
  }[])('$name and comes to rest', ({ node, middleAbove, middleBelow }) => {
    const ropes = new DroopyRopes()
    const points = settle(ropes, [node])

    const middle = points[Math.floor(points.length / 2)]
    expect(middle.y).toBeGreaterThan(middleBelow)
    expect(middle.y).toBeLessThan(middleAbove)
    expect(ropes.isSwinging()).toBe(false)
  })

  it('lengthens to stay on top of a node lifted above its ends', () => {
    const ropes = new DroopyRopes()
    const start = { x: 0, y: 0 }
    const end = { x: 200, y: 0 }
    const nodeTopAt = (frame: number) => Math.max(30 - frame * 2, -80)
    let points = ropes.pointsFor('link', start, end, 0)
    for (let frame = 1; frame <= 600; frame++)
      points = ropes.pointsFor('link', start, end, frame * FRAME, [
        { x: 80, y: nodeTopAt(frame), width: 40, height: 200 }
      ])

    const middle = points[Math.floor(points.length / 2)]
    expect(middle.y).toBeGreaterThan(-85)
    expect(middle.y).toBeLessThan(-68)
    expect(ropes.isSwinging()).toBe(false)
  })

  it('comes to rest against a node corner at 30 fps', () => {
    const ropes = new DroopyRopes()
    const start = { x: 1066, y: 614 }
    const end = { x: 873, y: 260 }
    const node = { x: 493, y: 403, width: 425, height: 211 }
    const frameMs = 1000 / 30
    for (let frame = 0; frame <= 300; frame++)
      ropes.pointsFor('link', start, end, frame * frameMs, [node])

    expect(ropes.isSwinging()).toBe(false)
  })

  it('counts only ropes drawn since the last check as swinging', () => {
    const ropes = new DroopyRopes()
    ropes.pointsFor('link', { x: 0, y: 0 }, { x: 200, y: 0 }, 0)

    expect(ropes.isSwinging()).toBe(true)
    expect(ropes.isSwinging()).toBe(false)
  })

  it('counts how far a rising node lifts a rope beyond its reach', () => {
    const ropes = new DroopyRopes()
    const start = { x: 0, y: 0 }
    const end = { x: 200, y: 0 }
    const nodeWithTopAt = (y: number) => ({ x: 60, y, width: 80, height: 100 })
    settle(ropes, [nodeWithTopAt(80)])
    ropes.isSwinging()
    const restingOverreach = ropes.overreach

    const risingTops = Array.from({ length: 91 }, (_, step) => 80 - step * 2)
    const highestPoints = risingTops.map((top, step) =>
      Math.min(
        ...ropes
          .pointsFor('link', start, end, SETTLED_AT + (step + 1) * FRAME, [
            nodeWithTopAt(top)
          ])
          .map(({ y }) => y)
      )
    )
    ropes.isSwinging()
    const lifted = highestPoints.at(-1) ?? 0

    expect(restingOverreach).toBe(0)
    expect(lifted).toBeLessThan(-100)
    expect(ropes.overreach).toBeCloseTo(-lifted - ropeReach(start, end), 5)
  })

  it('measures the box around the ropes drawn in the latest pass', () => {
    const ropes = new DroopyRopes()
    ropes.pointsFor('deleted', { x: -900, y: -900 }, { x: -800, y: -900 }, 0)
    ropes.isSwinging()
    const drawn = ropes.pointsFor(
      'link',
      { x: 10, y: 20 },
      { x: 410, y: 60 },
      0
    )
    ropes.isSwinging()

    const extent = ropes.extent()

    expect(extent).toEqual({
      x: 10,
      y: 20,
      width: 400,
      height: Math.max(...drawn.map(({ y }) => y)) - 20
    })
    expect(extent?.height).toBeGreaterThan(40)
  })

  it('measures nothing when no rope was drawn in the latest pass', () => {
    const ropes = new DroopyRopes()
    ropes.pointsFor('link', { x: 0, y: 0 }, { x: 200, y: 0 }, 0)
    ropes.isSwinging()
    ropes.isSwinging()

    expect(ropes.extent()).toBeUndefined()
  })

  it('keeps a resting rope in place while it is scrolled out of view', () => {
    const ropes = new DroopyRopes()
    const node = { x: 60, y: 10, width: 80, height: 100 }
    const resting = settle(ropes, [node])
    for (let pass = 0; pass < 60; pass++) ropes.isSwinging()

    const shown = ropes.pointsFor(
      'link',
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      SETTLED_AT + 60 * FRAME,
      [node]
    )

    expect(shown).toEqual(resting)
    expect(ropes.isSwinging()).toBe(false)
  })
})
