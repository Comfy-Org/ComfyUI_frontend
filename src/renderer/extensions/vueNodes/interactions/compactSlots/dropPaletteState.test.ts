import { describe, expect, it } from 'vitest'

import type { DropPaletteSample, DropPaletteState } from './dropPaletteState'
import {
  DROP_PALETTE_TIMING,
  dropPaletteTop,
  nextDropPaletteState
} from './dropPaletteState'

const node = { x: 100, y: 100, width: 200, height: 150 }
const keep = { x: 70, y: 70, width: 260, height: 260 }
const closed: DropPaletteState = { phase: 'closed' }
const open: DropPaletteState = { phase: 'open', entrySide: 'left', entryY: 140 }

function sample(overrides: Partial<DropPaletteSample>): DropPaletteSample {
  return {
    pointer: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    now: 1000,
    node,
    keep,
    ...overrides
  }
}

describe('nextDropPaletteState', () => {
  it.for([
    {
      name: 'passes beside the node',
      pointer: { x: 90, y: 130 },
      velocity: { x: 0, y: 1 }
    },
    {
      name: 'aims diagonally past the node corner',
      pointer: { x: 0, y: 240 },
      velocity: { x: 1, y: 1 }
    },
    {
      name: 'heads toward the node too slowly to arrive soon',
      pointer: { x: 40, y: 130 },
      velocity: { x: 0.2, y: 0 }
    }
  ])('stays closed when a drag $name', ({ pointer, velocity }) => {
    expect(nextDropPaletteState(closed, sample({ pointer, velocity }))).toBe(
      closed
    )
  })

  it.for([
    {
      name: 'from the left, already inside',
      pointer: { x: 105, y: 160 },
      velocity: { x: 1, y: 0 },
      expected: { phase: 'open', entrySide: 'left', entryY: 160 }
    },
    {
      name: 'from the right, predicted ahead of the pointer',
      pointer: { x: 360, y: 120 },
      velocity: { x: -0.8, y: 0.1 },
      expected: { phase: 'open', entrySide: 'right', entryY: 127.5 }
    },
    {
      name: 'from above, at the top edge it will cross',
      pointer: { x: 150, y: 80 },
      velocity: { x: 0, y: 0.5 },
      expected: { phase: 'open', entrySide: 'left', entryY: 100 }
    }
  ])('opens on entry $name', ({ pointer, velocity, expected }) => {
    expect(nextDropPaletteState(closed, sample({ pointer, velocity }))).toEqual(
      expected
    )
  })

  it('stays open while the pointer overshoots inside the keep zone', () => {
    const state = nextDropPaletteState(
      open,
      sample({ pointer: { x: 320, y: 140 }, velocity: { x: 1, y: 0 } })
    )
    expect(state).toBe(open)
  })

  it('stays open while the pointer is outside but heading back in', () => {
    const state = nextDropPaletteState(
      open,
      sample({ pointer: { x: 20, y: 140 }, velocity: { x: 0.5, y: 0 } })
    )
    expect(state).toBe(open)
  })

  it('starts the grace period when the pointer moves alongside the keep zone without entering it', () => {
    const state = nextDropPaletteState(
      open,
      sample({ pointer: { x: 20, y: 400 }, velocity: { x: 0.5, y: 0 } })
    )
    expect(state).toEqual({ ...open, leftAt: 1000 })
  })

  it('closes only after the grace period outside the keep zone', () => {
    const away = { pointer: { x: 20, y: 140 }, velocity: { x: -0.5, y: 0 } }
    const leaving = nextDropPaletteState(open, sample({ ...away, now: 1000 }))
    expect(leaving).toEqual({ ...open, leftAt: 1000 })

    const justBefore = 1000 + DROP_PALETTE_TIMING.graceMs - 1
    expect(
      nextDropPaletteState(leaving, sample({ ...away, now: justBefore }))
    ).toBe(leaving)

    const after = 1000 + DROP_PALETTE_TIMING.graceMs
    expect(
      nextDropPaletteState(leaving, sample({ ...away, now: after }))
    ).toEqual(closed)
  })

  it('keeps its entry when the pointer returns during the grace period', () => {
    const leaving: DropPaletteState = { ...open, leftAt: 1000 }
    const back = nextDropPaletteState(
      leaving,
      sample({ pointer: { x: 150, y: 220 }, now: 1100 })
    )
    expect(back).toEqual(open)
  })
})

describe('dropPaletteTop', () => {
  const metrics = { nodeTop: 100, defaultRow: 2, rowHeight: 24, padding: 4 }

  it.for([
    {
      name: 'centres the default row on a mouse entry',
      entryY: 200,
      lift: 0,
      expected: 36
    },
    {
      name: 'lifts the default row above a finger',
      entryY: 200,
      lift: 30,
      expected: 6
    },
    {
      name: 'rises above the node top to keep the default row over a finger',
      entryY: 120,
      lift: 30,
      expected: -74
    }
  ])('$name', ({ entryY, lift, expected }) => {
    expect(dropPaletteTop({ ...metrics, entryY, lift })).toBe(expected)
  })
})
