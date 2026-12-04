import { describe, expect, it } from 'vitest'

import { GLIDE_MS, glide, groupBox, stackPills } from './canvasAgentActors'

const VIEW = { scale: 2, offset: [10, 0] as const, origin: { x: 100, y: 50 } }

describe('canvas agent actors', () => {
  it('rings a group of nodes on screen, padded', () => {
    expect(
      groupBox(
        [
          [0, 0, 100, 50],
          [150, 20, 50, 100]
        ],
        VIEW
      )
    ).toEqual({ left: 114, top: 44, width: 412, height: 252 })
    expect(groupBox([], VIEW)).toBeUndefined()
  })

  it.for([
    { elapsed: -100, at: { x: 0, y: 0 } },
    { elapsed: GLIDE_MS / 2, at: { x: 87.5, y: 175 } },
    { elapsed: GLIDE_MS * 3, at: { x: 100, y: 200 } }
  ])(
    'glides from the launch point to its nodes ($elapsed ms)',
    ({ elapsed, at }) => {
      expect(glide({ x: 0, y: 0 }, { x: 100, y: 200 }, elapsed)).toEqual(at)
    }
  )

  it('stacks result pills that would overlap, leaving clear ones where they are', () => {
    expect(
      Object.fromEntries(
        stackPills([
          { id: 'juno', x: 0, y: 100, width: 300 },
          { id: 'ada', x: 200, y: 120, width: 300 },
          { id: 'milo', x: 600, y: 120, width: 300 }
        ])
      )
    ).toEqual({ juno: 100, ada: 54, milo: 120 })
  })
})
