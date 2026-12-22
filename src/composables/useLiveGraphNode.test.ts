import { describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { useLiveGraphNode } from './useLiveGraphNode'

function liveNodeInGraph() {
  const graph = new LGraph()
  const node = new LGraphNode('Node')
  graph.add(node)
  const live = useLiveGraphNode(() => graph.getNodeById(node.id))
  return { graph, node, live }
}

describe(useLiveGraphNode, () => {
  it('follows the node under its id when its graph is configured again', () => {
    const { graph, node, live } = liveNodeInGraph()
    expect(live.value).toBe(node)

    graph.configure(graph.serialize())

    expect(live.value).not.toBe(node)
    expect(live.value).toBe(graph.getNodeById(node.id))
  })

  it('drops a node removed from its graph', () => {
    const { graph, node, live } = liveNodeInGraph()
    expect(live.value).toBe(node)

    graph.remove(node)

    expect(live.value).toBeUndefined()
  })
})
