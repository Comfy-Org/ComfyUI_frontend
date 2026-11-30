import { describe, expect, it } from 'vitest'

import { API_VERSION } from './apiVersion'

describe('API version', () => {
  it('is three whole numbers that cannot be changed', () => {
    expect(API_VERSION).toHaveLength(3)
    expect(API_VERSION.every(Number.isInteger)).toBe(true)
    expect(Object.isFrozen(API_VERSION)).toBe(true)
  })
})
