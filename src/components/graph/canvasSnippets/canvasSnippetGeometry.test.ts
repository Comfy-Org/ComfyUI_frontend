import { describe, expect, it } from 'vitest'

import {
  badgePoint,
  cardAbove,
  clearOfBox,
  clusterBadges
} from './canvasSnippetGeometry'

const VIEW = { scale: 2, offset: [10, 0] as const, origin: { x: 100, y: 50 } }

describe('canvas snippet badges', () => {
  it('sits just past the top-right corner of the rightmost node', () => {
    expect(
      badgePoint(
        [
          [0, 0, 100, 50],
          [150, 200, 50, 100]
        ],
        VIEW,
        28
      )
    ).toEqual({ x: 528, y: 414 })
    expect(badgePoint([], VIEW, 28)).toBeUndefined()
  })

  it('groups badges close together when zoomed out', () => {
    expect(
      clusterBadges(
        [
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 20, y: 10 },
          { id: 'c', x: 200, y: 0 }
        ],
        36
      )
    ).toEqual([
      { ids: ['a', 'b'], x: 0, y: 0 },
      { ids: ['c'], x: 200, y: 0 }
    ])
  })

  it.for([
    {
      name: 'centred over its nodes, bottom 8px above the badge',
      badgeTop: 400,
      at: { x: 250, bottom: 392, overflow: 0 }
    },
    {
      name: 'with the overflow the canvas pans to make room',
      badgeTop: 150,
      at: { x: 250, bottom: 142, overflow: 66 }
    }
  ])('places the card $name', ({ badgeTop, at }) => {
    expect(
      cardAbove(
        { x: 200, y: 300, width: 400, height: 200 },
        badgeTop,
        { width: 300, height: 200 },
        { x: 0, y: 0, width: 2000, height: 1000 }
      )
    ).toEqual(at)
  })

  it.for([
    {
      name: 'stays where it is when the toolbox is far',
      toolbox: { x: 0, y: 0, width: 100, height: 40 },
      at: { x: 300, y: 100 }
    },
    {
      name: 'moves right of the toolbox, 12px clear, when they would touch',
      toolbox: { x: 100, y: 90, width: 210, height: 40 },
      at: { x: 322, y: 100 }
    }
  ])('a badge $name', ({ toolbox, at }) => {
    expect(
      clearOfBox({ x: 300, y: 100, width: 32, height: 32 }, toolbox)
    ).toEqual(at)
  })
})
