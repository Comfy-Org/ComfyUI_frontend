import { describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  clearRefusedWrites,
  holdsRefusedWrite,
  replaceRefusedWrite,
} from './refusedPromotedWrites'

function hostIn(graph = new LGraph()): LGraphNode {
  const node = new LGraphNode('host')
  graph.add(node)
  return node
}

describe('refused promoted writes', () => {
  it.for([{ choice: 'old' }, ['old', { index: 1 }]])(
    'retries a copied baseline %j',
    async (previous) => {
      const node = hostIn()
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
    const node = hostIn()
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

  it('releases the hold when a proxy-paired frame carries a different value', () => {
    const node = hostIn()
    replaceRefusedWrite(node, 'text', {
      previous: 'old',
      active: () => true,
      replay: vi.fn(),
    })
    expect(holdsRefusedWrite(node, 'text', 'old', { normalized: false })).toBe(
      true,
    )
    expect(
      holdsRefusedWrite(node, 'text', 'agent', { normalized: false }),
    ).toBe(false)
    expect(holdsRefusedWrite(node, 'text', 'old', { normalized: false })).toBe(
      false,
    )
  })

  it('keeps the hold on a node rebuilt with the same graph and id', () => {
    const graph = new LGraph()
    const before = hostIn(graph)
    replaceRefusedWrite(before, 'text', {
      previous: 'old',
      active: () => true,
      replay: vi.fn(),
    })
    graph.remove(before)
    const after = new LGraphNode('host')
    after.id = before.id
    graph.add(after)
    expect(holdsRefusedWrite(after, 'text', 'old', { normalized: false })).toBe(
      true,
    )
  })

  it('carries the original baseline when the canvas already shows the next edit', () => {
    const node = hostIn()
    replaceRefusedWrite(node, 'text', {
      previous: 'orig',
      active: () => false,
      scoped: () => true,
      replay: vi.fn(),
    })
    replaceRefusedWrite(node, 'text', {
      previous: 'first',
      active: () => true,
      replay: vi.fn(),
    })
    expect(holdsRefusedWrite(node, 'text', 'orig', { normalized: false })).toBe(
      true,
    )
  })

  it('keeps the baseline when a replay is refused again', async () => {
    const node = hostIn()
    const write = {
      previous: 'orig',
      active: () => true,
      replay: vi.fn(() =>
        replaceRefusedWrite(node, 'text', {
          previous: 'intermediate',
          active: () => true,
          replay: vi.fn(),
        }),
      ),
    }
    replaceRefusedWrite(node, 'text', write)
    expect(holdsRefusedWrite(node, 'text', 'orig', { normalized: true })).toBe(
      true,
    )
    await Promise.resolve()
    expect(write.replay).toHaveBeenCalledOnce()
    expect(holdsRefusedWrite(node, 'text', 'orig', { normalized: false })).toBe(
      true,
    )
  })

  it('drops only the holds a torn-down owner registered', () => {
    const node = hostIn()
    const owner = {}
    replaceRefusedWrite(node, 'text', {
      previous: 'old',
      owner,
      active: () => true,
      replay: vi.fn(),
    })
    const other = {}
    replaceRefusedWrite(node, 'other', {
      previous: 'old',
      owner: other,
      active: () => true,
      replay: vi.fn(),
    })
    clearRefusedWrites(owner)
    expect(holdsRefusedWrite(node, 'text', 'old', { normalized: false })).toBe(
      false,
    )
    expect(holdsRefusedWrite(node, 'other', 'old', { normalized: false })).toBe(
      true,
    )
    clearRefusedWrites(other)
  })
})
