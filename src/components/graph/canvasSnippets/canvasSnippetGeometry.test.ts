import { describe, expect, it } from 'vitest'

import {
  badgePoint,
  besideToolbox,
  cardPlacement,
  clusterBadges
} from './canvasSnippetGeometry'

const VIEW = { scale: 2, offset: [10, 0] as const, origin: { x: 100, y: 50 } }

describe('canvas snippet badges', () => {
  it('sits level with the toolbox: 12px above all the nodes, 8px past their right edge', () => {
    expect(
      badgePoint(
        [
          [0, 0, 100, 50],
          [150, 200, 50, 100]
        ],
        VIEW,
        40
      )
    ).toEqual({ x: 528, y: -2 })
    expect(badgePoint([], VIEW, 40)).toBeUndefined()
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
      name: 'above its nodes, bottom 8px above the badge, when it fits',
      badgeTop: 400,
      at: { x: 250, y: 392, below: false, overflow: 0 }
    },
    {
      name: 'below its nodes when there is no room above',
      badgeTop: 150,
      at: { x: 250, y: 508, below: true, overflow: 0 }
    },
    {
      name: 'above with the overflow the canvas pans when neither side fits',
      badgeTop: 150,
      nodesHeight: 700,
      at: { x: 250, y: 142, below: false, overflow: 66 }
    }
  ])('places the card $name', ({ badgeTop, at, nodesHeight = 200 }) => {
    expect(
      cardPlacement(
        { x: 200, y: 300, width: 400, height: nodesHeight },
        badgeTop,
        { width: 300, height: 200 },
        { x: 0, y: 0, width: 2000, height: 1000 },
        400
      )
    ).toEqual(at)
  })

  it.for([
    {
      name: 'stays at the nodes when the toolbox is narrower',
      toolbox: { x: 100, y: 100, width: 150, height: 40 },
      at: { x: 300, y: 100 }
    },
    {
      name: 'goes 8px past a wider toolbox, level with it',
      toolbox: { x: 100, y: 98, width: 260, height: 40 },
      at: { x: 368, y: 98 }
    }
  ])('a badge $name', ({ toolbox, at }) => {
    expect(
      besideToolbox({ x: 300, y: 100, width: 40, height: 40 }, toolbox)
    ).toEqual(at)
  })
})
