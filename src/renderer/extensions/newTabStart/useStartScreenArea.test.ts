import { describe, expect, it } from 'vitest'

import { startScreenBox } from './useStartScreenArea'

const canvas = { left: 300, top: 40, right: 1000, bottom: 800 }

describe('startScreenBox', () => {
  it('covers only the canvas when no side panel is showing, leaving the sidebar beside it uncovered', () => {
    expect(startScreenBox(canvas, null)).toEqual(canvas)
  })

  it('reaches over the side panel it hides, so the screen does not shift when the panel slides away', () => {
    expect(
      startScreenBox(canvas, { left: 1000, top: 40, right: 1300, bottom: 800 })
    ).toEqual({ left: 300, top: 40, right: 1300, bottom: 800 })
  })
})
