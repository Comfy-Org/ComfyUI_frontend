import { describe, expect, it } from 'vitest'

import { CURSOR_MOTIONS } from './agentCursorMotion'

describe('CURSOR_MOTIONS', () => {
  it.for(Object.entries(CURSOR_MOTIONS))(
    '%s starts at 0, ends at 1 and never moves back',
    ([, { ease }]) => {
      const path = Array.from({ length: 101 }, (_, index) => ease(index / 100))

      expect(path[0]).toBe(0)
      expect(path[100]).toBe(1)
      expect(path).toEqual([...path].sort((a, b) => a - b))
    },
  )

  it('natural covers most of the way early, then settles', () => {
    expect(CURSOR_MOTIONS.natural.ease(0.3)).toBeGreaterThan(0.5)
    expect(CURSOR_MOTIONS.natural.ease(0.6)).toBeGreaterThan(0.9)
  })

  it('natural takes longer over longer distances, up to a limit', () => {
    const { glideMs } = CURSOR_MOTIONS.natural

    expect(glideMs(0)).toBe(300)
    expect(glideMs(500)).toBe(475)
    expect(glideMs(5000)).toBe(650)
  })
})
