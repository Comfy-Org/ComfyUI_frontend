import { describe, expect, it } from 'vitest'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'

import { getExtensionNodeId, resolveExtensionNode } from './nodeIdentity'

describe('extension node identity', () => {
  it('resolves equal local IDs to their own graph and rejects them in another document', () => {
    const root = new LGraph()
    const inner = root.createSubgraph(createTestSubgraphData())
    const outerNode = new LGraphNode('Outer')
    const innerNode = new LGraphNode('Inner')
    root.add(outerNode)
    inner.add(innerNode)
    innerNode.id = outerNode.id

    const outerId = getExtensionNodeId(root, outerNode)
    const innerId = getExtensionNodeId(inner, innerNode)

    expect(outerId).not.toBe(innerId)
    expect(resolveExtensionNode(root, outerId)?.node).toBe(outerNode)
    expect(resolveExtensionNode(root, innerId)?.node).toBe(innerNode)
    expect(resolveExtensionNode(new LGraph(), innerId)).toBeUndefined()
  })

  it('retires a node ID when undo-like recreation reuses the local ID', () => {
    const graph = new LGraph()
    const original = new LGraphNode('Original')
    original.id = toNodeId('41')
    graph.add(original)
    const stale = getExtensionNodeId(graph, original)
    expect(getExtensionNodeId(graph, original)).toBe(stale)
    graph.remove(original)

    const restored = new LGraphNode('Restored')
    restored.id = toNodeId('41')
    graph.add(restored)
    const current = getExtensionNodeId(graph, restored)

    expect(restored.id).toBe(original.id)
    expect(current).not.toBe(stale)
    expect(resolveExtensionNode(graph, stale)).toBeUndefined()
    expect(resolveExtensionNode(graph, current)?.node).toBe(restored)

    graph.remove(restored)
    graph.add(original)
    expect(getExtensionNodeId(graph, original)).not.toBe(stale)
    expect(resolveExtensionNode(graph, stale)).toBeUndefined()
  })
})
