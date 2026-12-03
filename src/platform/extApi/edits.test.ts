import { assert, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { createEdit } from './edits'
import { getExtensionNodeId } from './nodeIdentity'
import type { NodeDraft } from './types'

function createNodeIds() {
  const graph = new LGraph()
  const first = new LGraphNode('First')
  const second = new LGraphNode('Second')
  graph.add(first)
  graph.add(second)
  return [getExtensionNodeId(graph, first), getExtensionNodeId(graph, second)]
}

describe('write-only edits', () => {
  it('coalesces adjacent fields without moving writes across other operations', () => {
    const [first, second] = createNodeIds()
    const result = createEdit((tx) => {
      tx.node(first).title('Draft').color('#123').title('Final')
      tx.node(second).mode('bypass')
      tx.node(first).collapsed(true)
    }, vi.fn())

    expect(JSON.parse(JSON.stringify(result))).toEqual({
      ok: true,
      ops: [
        { op: 'setNodeFields', nodeId: first, title: 'Final', color: '#123' },
        { op: 'setNodeFields', nodeId: second, mode: 'bypass' },
        { op: 'setNodeFields', nodeId: first, collapsed: true }
      ]
    })
  })

  it('captures input values before callers mutate them', () => {
    const [nodeId] = createNodeIds()
    const position = { x: 17, y: 93 }
    const values = { steps: 23, preset: { name: 'draft' } }
    const result = createEdit((tx) => {
      tx.node(nodeId).move(position).widgets(values)
      position.x = 999
      values.preset.name = 'changed'
    }, vi.fn())

    expect(result).toEqual({
      ok: true,
      ops: [
        { op: 'moveNodes', moves: [{ nodeId, position: { x: 17, y: 93 } }] },
        {
          op: 'setWidgetValues',
          nodeId,
          values: { steps: 23, preset: { name: 'draft' } }
        }
      ]
    })
  })

  it('refuses late writes without changing the finished edit', () => {
    const [nodeId] = createNodeIds()
    const report = vi.fn()
    let escaped: NodeDraft | undefined
    const result = createEdit((tx) => {
      escaped = tx.node(nodeId)
      escaped.title('First')
    }, report)
    assert.exists(escaped)
    escaped.title('Late').title('Later')
    expect(report).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'The edit callback has finished' })
    )
    expect(result).toEqual({
      ok: true,
      ops: [{ op: 'setNodeFields', nodeId, title: 'First' }]
    })
  })

  it('discards the edit and reports once when the callback throws', () => {
    const [nodeId] = createNodeIds()
    const report = vi.fn()
    const cause = new Error('Cancelled')
    let escaped: NodeDraft | undefined
    const result = createEdit((tx) => {
      escaped = tx.node(nodeId).title('Discarded')
      throw cause
    }, report)
    assert.exists(escaped)
    escaped.title('Late')
    expect(result).toMatchObject({ ok: false, reason: 'invalid_edit' })
    expect(report).toHaveBeenCalledExactlyOnceWith(cause)
  })

  it('rejects async builders before their continuation can append', async () => {
    const [nodeId] = createNodeIds()
    const report = vi.fn()
    const result = createEdit(async (tx) => {
      await Promise.resolve()
      tx.node(nodeId).title('Late')
    }, report)
    await Promise.resolve()
    expect(result).toMatchObject({
      ok: false,
      reason: 'invalid_edit',
      message: 'Edit callbacks must be synchronous'
    })
    expect(report).toHaveBeenCalledTimes(1)
  })
})
