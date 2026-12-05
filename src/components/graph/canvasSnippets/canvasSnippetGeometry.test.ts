import { describe, expect, it } from 'vitest'

import { badgePoint, clusterBadges, placeCard } from './canvasSnippetGeometry'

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
    ).toEqual({ x: 524, y: 418 })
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
      name: 'right of its badge when there is room',
      others: [],
      at: { x: 440, y: 100 }
    },
    {
      name: 'below its badge when the right would cover another badge',
      others: [{ x: 600, y: 110, width: 32, height: 32 }],
      at: { x: 132, y: 140 }
    }
  ])('opens the card $name', ({ others, at }) => {
    expect(
      placeCard(
        { x: 400, y: 100, width: 32, height: 32 },
        { width: 300, height: 200 },
        { x: 0, y: 0, width: 2000, height: 1000 },
        others
      )
    ).toEqual(at)
  })
})
