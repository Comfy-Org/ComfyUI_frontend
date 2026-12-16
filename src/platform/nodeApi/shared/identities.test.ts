import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { assert, describe, expect, it, onTestFinished } from 'vitest'

import { beginGraphLoad, endGraphLoad } from '@/core/graph/graphLoadState'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import {
  beginRestore,
  closeDocument,
  documentOfGraphId,
  documentOfRoot,
  documentUid,
  endRestore,
  holdDocument,
  idOf,
  isKnownId,
  onRetire,
  openDocument,
  peekId,
  provideDocuments,
  releaseRoot,
  resolveGroup,
  resolveMember,
  resolveNode,
  retireDocument,
  widgetIdOf
} from './identities'

function added(graph: LGraph, title = 'Node', id?: number) {
  const node = new LGraphNode(title)
  if (id !== undefined) node.id = toNodeId(id)
  graph.add(node)
  const nodeId = idOf(node)
  assert(nodeId)
  return { node, nodeId }
}

function openWorkflows(...workflows: { graph: LGraph | null }[]) {
  provideDocuments(() => workflows)
  onTestFinished(() => provideDocuments(() => []))
}

function restore(root: LGraph, state = root.serialize()) {
  holdDocument(root)
  beginRestore(root, state)
  try {
    root.configure(state)
  } finally {
    endRestore(root)
  }
}

describe('the identity table', () => {
  it('gives equal LiteGraph ids in the root and a subgraph two ids, each naming its own node', () => {
    const root = new LGraph()
    const inner = root.createSubgraph(createTestSubgraphData())
    const outer = added(root, 'Outer')
    const nested = added(inner, 'Inner', Number(outer.node.id))

    expect(nested.nodeId).not.toBe(outer.nodeId)
    expect(resolveNode(outer.nodeId)?.node).toBe(outer.node)
    expect(resolveNode(nested.nodeId)?.node).toBe(nested.node)
    expect(idOf(outer.node)).toBe(outer.nodeId)
  })

  it('mints ids in the documented form, unique across 1,000 nodes', () => {
    const root = new LGraph()
    const ids = new Set(Array.from({ length: 1000 }, () => added(root).nodeId))

    expect(ids.size).toBe(1000)
    for (const id of ids) expect(id).toMatch(/^n[0-9a-z]{8}-[0-9a-z]+$/)
  })

  it.for([undefined, 'text', 1, {}, 'n00000000-0', 'nzzzzzzzz-1'])(
    'resolves %j to nothing',
    (id) => {
      added(new LGraph())

      expect(resolveNode(id)).toBeUndefined()
    }
  )

  it('gives a node removed and added again outside a restore a new id, and the old one names nothing', () => {
    const root = new LGraph()
    const { node, nodeId } = added(root)

    root.remove(node)
    expect(resolveNode(nodeId)).toBeUndefined()
    expect(peekId(node)).toBeUndefined()
    root.add(node)

    expect(idOf(node)).not.toBe(nodeId)
    expect(resolveNode(nodeId)).toBeUndefined()
  })

  it('gives a node an undo or redo rebuilds the id it had, in the root and in a subgraph', () => {
    const root = new LGraph()
    const inner = root.createSubgraph(createTestSubgraphData())
    const outer = added(root)
    const nested = added(inner)

    restore(root)

    expect(resolveNode(outer.nodeId)?.node).toBe(
      root.getNodeById(outer.node.id)
    )
    expect(resolveNode(outer.nodeId)?.node).not.toBe(outer.node)
    expect(resolveNode(nested.nodeId)?.node).toBe(
      root.subgraphs.get(inner.id)?.getNodeById(nested.node.id)
    )
  })

  it('names nothing while an undo or redo loads into the document, and again once its configure ends', () => {
    const root = new LGraph()
    const { nodeId } = added(root)
    const state = root.serialize()

    beginGraphLoad(root)
    onTestFinished(() => endGraphLoad(root))
    holdDocument(root)
    expect(resolveNode(nodeId)).toBeUndefined()
    beginRestore(root, state)
    root.configure(state)
    endRestore(root)

    expect(resolveNode(nodeId)?.node).toBe(root.getNodeById(toNodeId(1)))
  })

  it('hands a rebuilt id to the node a hook asks about during the configure, and a new id to a node the restored state does not hold', () => {
    const root = new LGraph()
    const kept = added(root)
    const state = root.serialize()
    const gone = added(root)
    const askedDuringConfigure: (string | undefined)[] = []
    root.events.addEventListener('node:added', ({ detail }) =>
      askedDuringConfigure.push(idOf(detail.node))
    )

    restore(root, state)
    const newcomer = new LGraphNode('Newcomer')
    newcomer.id = gone.node.id
    root.add(newcomer)

    expect(askedDuringConfigure).toContain(kept.nodeId)
    expect(idOf(newcomer)).not.toBe(gone.nodeId)
    expect(resolveNode(gone.nodeId)).toBeUndefined()
  })

  it('keeps a node removed by an edit absent, and gives its id back when an undo rebuilds it', () => {
    const root = new LGraph()
    const { node, nodeId } = added(root)
    const before = root.serialize()

    root.remove(node)
    expect(resolveNode(nodeId)).toBeUndefined()
    restore(root, before)

    expect(resolveNode(nodeId)?.node.id).toBe(node.id)
  })

  it('retires every id of a document a load replaces, and leaves another document alone', () => {
    const shown = new LGraph()
    const other = new LGraph()
    const replaced = added(shown)
    const kept = added(other)

    retireDocument(shown)
    restore(shown)

    expect(resolveNode(replaced.nodeId)).toBeUndefined()
    expect(idOf(replaced.node)).not.toBe(replaced.nodeId)
    expect(resolveNode(kept.nodeId)?.node).toBe(kept.node)
  })

  it('knows a live or deleted id until it retires, and nothing else', () => {
    const root = new LGraph()
    const { node, nodeId } = added(root)
    root.remove(node)

    expect(isKnownId(nodeId)).toBe(true)
    retireDocument(root)
    expect(isKnownId(nodeId)).toBe(false)
  })

  it.for([undefined, 'text', 1, {}, 'n00000000-0'])(
    'knows no id in %j',
    (id) => {
      added(new LGraph())

      expect(isKnownId(id)).toBe(false)
    }
  )

  it.for([undefined, 'text', 1, {}, 'w00000000-0'])(
    'resolves no widget, slot, group or document from %j',
    (id) => {
      const { nodeId } = added(new LGraph())
      widgetIdOf(nodeId, 'steps')

      expect(resolveMember(id)).toBeUndefined()
      expect(resolveGroup(id)).toBeUndefined()
      expect(openDocument(id)).toBeUndefined()
    }
  )

  it('gives a widget one id by node and name, and none for a retired node', () => {
    const root = new LGraph()
    const { nodeId } = added(root)
    const widgetId = widgetIdOf(nodeId, 'steps')

    expect(widgetIdOf(nodeId, 'steps')).toBe(widgetId)
    expect(widgetIdOf(nodeId, 'cfg')).not.toBe(widgetId)
    expect(resolveMember(widgetId)).toEqual({
      nodeId,
      member: { kind: 'widget', name: 'steps' }
    })
    retireDocument(root)
    expect(resolveMember(widgetId)).toBeUndefined()
    expect(widgetIdOf(nodeId, 'steps')).toBeUndefined()
  })

  it('tells retire listeners the ids each retire ends, until they are removed', () => {
    const root = new LGraph()
    const first = added(root)
    const deleted = added(root)
    root.remove(deleted.node)
    const told: (readonly string[])[] = []
    const stop = onRetire((nodes) => told.push([...nodes.keys()]))

    retireDocument(root)
    const second = added(root)
    stop()
    retireDocument(root)

    expect(told).toEqual([[first.nodeId, deleted.nodeId]])
    expect(isKnownId(second.nodeId)).toBe(false)
  })

  it('retires every id of a released graph, and the graph then names no workflow', () => {
    const root = new LGraph()
    const workflow: { graph: LGraph | null } = { graph: root }
    openWorkflows(workflow)
    const uid = documentUid(workflow)
    const { node, nodeId } = added(root)

    releaseRoot(root)
    workflow.graph = null

    expect(resolveNode(nodeId)).toBeUndefined()
    expect(peekId(node)).toBeUndefined()
    expect(documentOfRoot(root)).not.toBe(uid)
    expect(documentUid(workflow)).toBe(uid)
  })
})

describe('document uids', () => {
  it('gives an open workflow one uid from its first sight, before and after it adopts a graph', () => {
    const workflow: { graph: LGraph | null } = { graph: null }
    openWorkflows(workflow)
    const first = documentUid(workflow)
    const root = new LGraph()
    workflow.graph = root

    expect(documentUid(workflow)).toBe(first)
    expect(documentOfRoot(root)).toBe(first)
    expect(first).toMatch(/^d[0-9a-z]{8}-[0-9a-z]+$/)
  })

  it('gives two workflows that share a graph id two uids, and finds the graph id in the first listed', () => {
    const shown = { graph: new LGraph() }
    const copy = { graph: new LGraph() }
    copy.graph.id = shown.graph.id
    openWorkflows(shown, copy)

    expect(documentUid(shown)).not.toBe(documentUid(copy))
    expect(documentOfGraphId(shown.graph.id)).toBe(documentUid(shown))
    expect(documentOfGraphId('no such graph')).toBeUndefined()
  })

  it('ends the uid and every id when the workflow closes, and leaves another workflow alone', () => {
    const closing = { graph: new LGraph() }
    const staying = { graph: new LGraph() }
    openWorkflows(closing, staying)
    const closingUid = documentUid(closing)
    const stayingUid = documentUid(staying)
    const gone = added(closing.graph)
    const kept = added(staying.graph)

    closeDocument(closing)

    expect(resolveNode(gone.nodeId)).toBeUndefined()
    expect(documentUid(closing)).not.toBe(closingUid)
    expect(resolveNode(kept.nodeId)?.node).toBe(kept.node)
    expect(documentUid(staying)).toBe(stayingUid)
  })

  it('gives a root graph no workflow holds a uid of its own', () => {
    const root = new LGraph()

    expect(documentOfRoot(root)).toBe(documentOfRoot(root))
    expect(documentOfRoot(root)).not.toBe(documentOfRoot(new LGraph()))
  })
})
