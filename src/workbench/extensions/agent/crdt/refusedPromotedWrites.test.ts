import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { holdsRefusedWrite, replaceRefusedWrite } from './refusedPromotedWrites'

describe('refused promoted writes', () => {
  it.for([{ choice: 'old' }, ['old', { index: 1 }]])(
    'retries a copied baseline %j',
    async (previous) => {
      const node = new LGraphNode('host')
      const replay = vi.fn()
      replaceRefusedWrite(node, 'choice', {
        previous,
        active: () => true,
        replay,
      })
      expect(
        holdsRefusedWrite(node, 'choice', structuredClone(previous), {
          normalized: true,
        }),
      ).toBe(true)
      await Promise.resolve()
      expect(replay).toHaveBeenCalledOnce()
    },
  )

  it('cancels a queued retry when a second frame changes the value', async () => {
    const node = new LGraphNode('host')
    const replay = vi.fn()
    const previous = { choice: 'old' }
    replaceRefusedWrite(node, 'choice', {
      previous,
      active: () => true,
      replay,
    })
    expect(
      holdsRefusedWrite(node, 'choice', previous, { normalized: true }),
    ).toBe(true)
    expect(
      holdsRefusedWrite(
        node,
        'choice',
        { choice: 'peer' },
        { normalized: true },
      ),
    ).toBe(false)
    await Promise.resolve()
    expect(replay).not.toHaveBeenCalled()
  })
})
