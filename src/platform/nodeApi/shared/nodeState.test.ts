import { assert, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  beginRestore,
  endRestore,
  holdDocument,
  idOf,
  retireDocument
} from './identities'
import { createNodeState } from './nodeState'

function added(graph: LGraph) {
  const node = new LGraphNode('Node')
  graph.add(node)
  const nodeId = idOf(node)
  assert(nodeId)
  return { node, nodeId }
}

function undoTo(root: LGraph, state: ReturnType<LGraph['serialize']>) {
  holdDocument(root)
  beginRestore(root, state)
  try {
    root.configure(state)
  } finally {
    endRestore(root)
  }
}

describe('createNodeState', () => {
  it('keeps a value per node, and has and delete act on that node alone', () => {
    const root = new LGraph()
    const one = added(root).nodeId
    const two = added(root).nodeId
    const state = createNodeState<{ count: number }>(
      new AbortController().signal
    )
    const value = { count: 1 }

    expect(state.set(one, value)).toBe(true)
    expect(state.get(one)).toBe(value)
    expect(state.has(two)).toBe(false)
    expect(state.delete(one)).toBe(true)
    expect(state.has(one)).toBe(false)
    expect(state.delete(one)).toBe(false)
  })

  it('keeps an entry while its node is deleted, and it is there when undo brings the node back', () => {
    const root = new LGraph()
    const { node, nodeId } = added(root)
    const before = root.serialize()
    const state = createNodeState<string>(new AbortController().signal)
    state.set(nodeId, 'kept')

    root.remove(node)
    expect(state.set(nodeId, 'while deleted')).toBe(true)
    undoTo(root, before)

    expect(idOf(root.nodes[0])).toBe(nodeId)
    expect(state.get(nodeId)).toBe('while deleted')
  })

  it('drops the entries of a document a load retires, refuses its old ids, and leaves another document alone', () => {
    const loaded = new LGraph()
    const other = new LGraph()
    const gone = added(loaded).nodeId
    const kept = added(other).nodeId
    const state = createNodeState<string>(new AbortController().signal)
    state.set(gone, 'gone')
    state.set(kept, 'kept')

    retireDocument(loaded)

    expect(state.has(gone)).toBe(false)
    expect(state.set(gone, 'again')).toBe(false)
    expect(state.get(gone)).toBeUndefined()
    expect(state.get(kept)).toBe('kept')
  })

  it('drops every entry when the signal aborts, and keeps nothing after', () => {
    const { nodeId } = added(new LGraph())
    const controller = new AbortController()
    const state = createNodeState<string>(controller.signal)
    state.set(nodeId, 'value')

    controller.abort()

    expect(state.has(nodeId)).toBe(false)
    expect(state.set(nodeId, 'late')).toBe(false)
    expect(state.get(nodeId)).toBeUndefined()
  })

  it('keeps nothing for a signal that already aborted', () => {
    const { nodeId } = added(new LGraph())
    const state = createNodeState<string>(AbortSignal.abort())

    expect(state.set(nodeId, 'value')).toBe(false)
    expect(state.has(nodeId)).toBe(false)
  })

  it.for([undefined, 'text', 1, {}, 'n00000000-0'])(
    'keeps nothing for %j and answers it as absent',
    (id) => {
      const state = createNodeState<string>(new AbortController().signal)

      expect(Reflect.apply(state.set, state, [id, 'value'])).toBe(false)
      expect(Reflect.apply(state.get, state, [id])).toBeUndefined()
      expect(Reflect.apply(state.has, state, [id])).toBe(false)
      expect(Reflect.apply(state.delete, state, [id])).toBe(false)
    }
  )
})
