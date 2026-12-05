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
      name: 'grows into the room above, up to the cap',
      bottom: 900,
      at: { maxHeight: 400, pan: 0 }
    },
    {
      name: 'stops at the room above, then scrolls',
      bottom: 300,
      at: { maxHeight: 292, pan: 0 }
    },
    {
      name: 'pans once, at open, only to fit the minimum',
      bottom: 100,
      at: { maxHeight: 140, pan: 48 }
    }
  ])('a card $name', ({ bottom, at }) => {
    expect(
      cardPlacement(
        { x: 200, y: bottom + 12, width: 400, height: 200 },
        bottom,
        300,
        { x: 0, y: 0, width: 2000, height: 1000 },
        400,
        140
      )
    ).toEqual({ x: 250, y: bottom, ...at })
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
