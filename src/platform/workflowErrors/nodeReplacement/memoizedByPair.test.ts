import { describe, expect, it, vi } from 'vitest'

import { memoizedByPair } from './memoizedByPair'

describe('memoizedByPair', () => {
  const first = { name: 'first' }
  const second = { name: 'second' }

  it('compares a pair once, whatever the answer', () => {
    const compare = vi.fn((a: object, b: object) => a === b)
    const same = memoizedByPair(compare)

    expect([same(first, first), same(first, first)]).toEqual([true, true])
    expect([same(first, second), same(first, second)]).toEqual([false, false])
    expect(compare).toHaveBeenCalledTimes(2)
  })

  it.for([
    { changed: 'first', pair: [second, first] },
    { changed: 'second', pair: [first, second] }
  ])('compares again when the $changed object is another one', ({ pair }) => {
    const compare = vi.fn((a: object, b: object) => a === b)
    const same = memoizedByPair(compare)
    same(first, first)

    expect(same(pair[0], pair[1])).toBe(false)
    expect(compare).toHaveBeenCalledTimes(2)
  })
})
