import { describe, expect, it } from 'vitest'

import type { DropPaletteState } from './dropPaletteState'
import { nextDropPaletteState } from './dropPaletteState'

const node = { x: 100, y: 100, width: 200, height: 150 }
const keep = { x: 70, y: 40, width: 260, height: 290 }
const closed: DropPaletteState = { phase: 'closed' }
const open: DropPaletteState = { phase: 'open' }

describe('nextDropPaletteState', () => {
  it.for([
    { name: 'beside the node', pointer: { x: 90, y: 130 } },
    { name: 'inside the keep margin only', pointer: { x: 80, y: 130 } },
    { name: 'at a non-finite position', pointer: { x: NaN, y: 130 } },
  ])('stays closed with the pointer $name', ({ pointer }) => {
    expect(nextDropPaletteState(closed, { pointer, node, keep })).toBe(closed)
  })

  it('opens when the pointer enters the node', () => {
    expect(
      nextDropPaletteState(closed, { pointer: { x: 290, y: 110 }, node, keep }),
    ).toEqual(open)
  })

  it('stays open while the pointer overshoots inside keep', () => {
    expect(
      nextDropPaletteState(open, { pointer: { x: 320, y: 60 }, node, keep }),
    ).toBe(open)
  })

  it('closes as soon as the pointer leaves keep', () => {
    expect(
      nextDropPaletteState(open, { pointer: { x: 20, y: 140 }, node, keep }),
    ).toEqual(closed)
  })
})
