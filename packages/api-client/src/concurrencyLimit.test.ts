import { describe, expect, it } from 'vitest'

import { createConcurrencyLimit } from './concurrencyLimit'

describe('createConcurrencyLimit', () => {
  it('frees the slot when a task throws before returning a promise', async () => {
    const limit = createConcurrencyLimit(1)

    const failed = limit<string>(() => {
      throw new Error('boom')
    })
    const next = limit(async () => 'ran')

    await expect(failed).rejects.toThrow('boom')
    await expect(next).resolves.toBe('ran')
  })

  it('starts queued tasks in the order they were added', async () => {
    const limit = createConcurrencyLimit(1)
    const order: number[] = []

    await Promise.all(
      [1, 2, 3].map((n) =>
        limit(async () => {
          order.push(n)
        }),
      ),
    )

    expect(order).toEqual([1, 2, 3])
  })
})
