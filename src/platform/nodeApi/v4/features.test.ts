import { describe, expect, it } from 'vitest'

import { FEATURES, VERSION } from './features'

describe('the 4.0 version', () => {
  it('is three whole numbers that cannot be changed', () => {
    expect(VERSION).toEqual([4, 0, 0])
    expect(Object.isFrozen(VERSION)).toBe(true)
  })

  it('ships no additive feature at 4.0.0', () => {
    expect(FEATURES.size).toBe(0)
  })
})
