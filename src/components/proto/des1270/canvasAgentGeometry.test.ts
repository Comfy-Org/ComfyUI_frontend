import { describe, expect, it } from 'vitest'

import {
  clearOf,
  clearOfSockets,
  cornerBox,
  groupPins,
  mostUrgent,
  nearestSocketDistance
} from './canvasAgentGeometry'

const selection = { left: 100, top: 200, width: 300, height: 150 }

describe('canvas agent placement', () => {
  it('puts the ✦ outside the top-right corner with a 4 px gap', () => {
    expect(cornerBox(selection, 28)).toEqual({
      left: 404,
      top: 168,
      width: 28,
      height: 28
    })
  })

  it('measures the distance from the ✦ to the nearest socket', () => {
    const box = cornerBox(selection, 28)
    expect(nearestSocketDistance(box, [{ x: 390, y: 240 }])).toBeCloseTo(
      Math.hypot(14, 44)
    )
    expect(nearestSocketDistance(box, [])).toBe(Infinity)
  })

  it('moves the ✦ up until it is at least 24 px from every socket', () => {
    const box = cornerBox(selection, 28)
    const socket = { x: 418, y: 210 }
    const placed = clearOfSockets(box, [socket])

    expect(placed.distance).toBeGreaterThanOrEqual(24)
    expect(placed.box.left).toBe(box.left)
    expect(placed.box.top).toBeLessThan(box.top)
  })

  it('leaves the ✦ in place when no socket is near', () => {
    const box = cornerBox(selection, 28)
    expect(clearOfSockets(box, [{ x: 0, y: 0 }]).box).toEqual(box)
  })

  it('moves the ✦ right of the selection toolbox when they overlap', () => {
    const box = cornerBox(selection, 28)
    const toolbox = { left: 300, top: 160, width: 120, height: 32 }
    expect(clearOf(box, toolbox).left).toBe(424)
    expect(clearOf(box, { ...toolbox, top: 0 })).toEqual(box)
  })
})

describe('pin groups when zoomed out', () => {
  it('merges nearby pins and shows the most urgent status', () => {
    const groups = groupPins(
      [
        { id: 'a', x: 0, y: 0, status: 'done' },
        { id: 'b', x: 20, y: 10, status: 'waiting' },
        { id: 'c', x: 200, y: 0, status: 'failed' }
      ],
      36
    )

    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ ids: ['a', 'b'], status: 'waiting' })
    expect(groups[1]).toMatchObject({ ids: ['c'], status: 'failed' })
  })

  it('ranks waiting over failed over working over finished', () => {
    expect(mostUrgent(['seen', 'working', 'failed'])).toBe('failed')
    expect(mostUrgent(['done', 'working'])).toBe('working')
    expect(mostUrgent(['seen', 'done'])).toBe('done')
  })
})
