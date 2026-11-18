import type { CanvasView } from './canvasAgentGeometry'
import {
  clearOf,
  clearOfSockets,
  groupPins,
  mostUrgent,
  nearestSocketDistance,
  nodeAnchor,
  pinBox,
  shiftIntoView,
  toScreenPoint
} from './canvasAgentGeometry'

const NODE_BOUNDS = [300, 120, 240, 180]
const origin = { x: 56, y: 38 }

function viewAt(scale: number, offset: [number, number] = [-100, 40]) {
  return { scale, offset, origin } satisfies CanvasView
}

describe('pin anchor', () => {
  it('anchors to the node top-right corner, title included', () => {
    expect(nodeAnchor(NODE_BOUNDS)).toEqual([540, 120])
  })

  it.for([0.1, 0.25, 0.54, 1, 2])(
    'at %s zoom the anchor lands at (corner + offset) × zoom + canvas origin',
    (scale) => {
      const view = viewAt(scale)
      const anchor = toScreenPoint(nodeAnchor(NODE_BOUNDS), view)

      expect(anchor.x).toBeCloseTo((540 - 100) * scale + 56)
      expect(anchor.y).toBeCloseTo((120 + 40) * scale + 38)
    }
  )

  it.for([0.1, 0.25, 0.54, 1, 2])(
    'at %s zoom the pin stays 28 px and its tail stays 4 px above the anchor',
    (scale) => {
      const anchor = toScreenPoint(nodeAnchor(NODE_BOUNDS), viewAt(scale))
      const inside = pinBox(anchor, 28, 'inside')
      const outside = pinBox(anchor, 28, 'outside')

      expect(inside).toMatchObject({ width: 28, height: 28 })
      expect(inside.left + inside.width).toBeCloseTo(anchor.x)
      expect(inside.top + inside.height).toBeCloseTo(anchor.y - 4)
      expect(outside.left).toBeCloseTo(anchor.x + 4)
      expect(outside.top).toBe(inside.top)
    }
  )

  it('follows the node when it moves or the canvas pans', () => {
    const view = viewAt(0.5)
    const before = toScreenPoint(nodeAnchor(NODE_BOUNDS), view)
    const moved = toScreenPoint(
      nodeAnchor([NODE_BOUNDS[0] + 100, NODE_BOUNDS[1] + 60, 240, 180]),
      view
    )
    const panned = toScreenPoint(
      nodeAnchor(NODE_BOUNDS),
      viewAt(0.5, [-80, 40])
    )

    expect(moved).toEqual({ x: before.x + 50, y: before.y + 30 })
    expect(panned).toEqual({ x: before.x + 10, y: before.y })
  })

  it('anchors a collapsed node to its shorter, narrower bounds', () => {
    expect(nodeAnchor([300, 120, 120, 30])).toEqual([420, 120])
  })
})

describe('pin keep-out', () => {
  const box = pinBox({ x: 540, y: 120 }, 28, 'inside')

  it('measures the distance from the pin to the nearest socket', () => {
    expect(nearestSocketDistance(box, [{ x: 540, y: 160 }])).toBeCloseTo(44)
    expect(nearestSocketDistance(box, [])).toBe(Infinity)
  })

  it('only nudges the pin up, and by 24 px at most', () => {
    const placed = clearOfSockets(box, [{ x: 540, y: 120 }], { maxSteps: 3 })

    expect(placed.box.left).toBe(box.left)
    expect(box.top - placed.box.top).toBe(24)
  })

  it('stops nudging once it is 24 px from every socket', () => {
    const placed = clearOfSockets(box, [{ x: 540, y: 130 }], { maxSteps: 3 })

    expect(placed.distance).toBeGreaterThanOrEqual(24)
    expect(box.top - placed.box.top).toBe(16)
  })

  it('leaves the pin in place when no socket is near', () => {
    expect(clearOfSockets(box, [{ x: 0, y: 0 }]).box).toEqual(box)
  })

  it('moves the ✦ right of the selection toolbox when they overlap', () => {
    const toolbox = { left: 480, top: 80, width: 80, height: 32 }
    expect(clearOf(box, toolbox).left).toBe(564)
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

describe('composer stays on screen', () => {
  const canvas = { left: 0, right: 1000 }

  it('leaves a composer that fits alone', () => {
    expect(shiftIntoView({ left: 300, right: 672 }, canvas)).toBe(0)
  })

  it('moves it in from either edge, 8 px clear', () => {
    expect(shiftIntoView({ left: -60, right: 312 }, canvas)).toBe(68)
    expect(shiftIntoView({ left: 800, right: 1172 }, canvas)).toBe(-180)
  })

  it('keeps the left edge in view when the canvas is too narrow', () => {
    expect(
      shiftIntoView({ left: -20, right: 380 }, { left: 0, right: 300 })
    ).toBe(28)
  })
})
