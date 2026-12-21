import { describe, expect, it } from 'vitest'

import { repeatNumbers } from './repeatNumbers'

describe('repeatNumbers', () => {
  it('numbers only the names that repeat, in order', () => {
    expect(repeatNumbers(['a', 'b', 'a', 'c', 'a'])).toEqual([
      1,
      undefined,
      2,
      undefined,
      3,
    ])
  })
})
