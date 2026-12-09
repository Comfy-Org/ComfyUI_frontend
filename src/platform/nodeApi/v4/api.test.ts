import { describe, expect, it } from 'vitest'

import { createApi } from './api'

describe('comfy of /comfy/api/v4.js', () => {
  it('is frozen', () => {
    expect(Object.isFrozen(createApi())).toBe(true)
  })

  it('is not stable yet', () => {
    expect(createApi().STABLE).toBe(false)
  })

  it('gives 4.0.0 as a frozen version', () => {
    const version = createApi().getApiVersion()

    expect(version).toEqual([4, 0, 0])
    expect(Object.isFrozen(version)).toBe(true)
  })

  it.for([
    { text: 'v4.0.0', atLeast: true },
    { text: '3.9.9', atLeast: true },
    { text: 'v4.0.1', atLeast: false },
    { text: 'v5.0.0', atLeast: false }
  ])('compares $text with 4.0.0 as $atLeast', ({ text, atLeast }) => {
    expect(createApi().isApiVersionAtLeast(text)).toBe(atLeast)
  })

  it('ships no additive feature at 4.0.0', () => {
    expect(createApi().hasFeature('batch_edits')).toBe(false)
  })
})
