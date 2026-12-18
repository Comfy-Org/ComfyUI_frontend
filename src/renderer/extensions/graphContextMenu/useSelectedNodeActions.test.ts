import { describe, expect, it, vi } from 'vitest'

import { useSelectedNodeActions } from '@/renderer/extensions/graphContextMenu/useSelectedNodeActions'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { registerNodeHeightFit } from '@/renderer/extensions/vueNodes/layout/nodeHeightFit'
import { createTestCanvasElement } from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@/scripts/app'))

function select(graph: LGraph, node: LGraphNode) {
  const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
    skip_events: true,
    skip_render: true
  })
  const canvasStore = useCanvasStore()
  canvasStore.canvas = canvas
  canvasStore.currentGraph = graph
  canvas.selectNode(node)
}

describe('useSelectedNodeActions.fitSelectedNodeHeights', () => {
  it('fits an unmounted subgraph node to its computed height at its width, leaving the nodes inside it unchanged', () => {
    const subgraph = createTestSubgraph()
    const interior = new LGraphNode('Interior')
    interior.size = [210, 900]
    subgraph.add(interior)
    const subgraphNode = createTestSubgraphNode(subgraph, { size: [333, 777] })
    subgraph.rootGraph.add(subgraphNode)
    select(subgraph.rootGraph, subgraphNode)

    useSelectedNodeActions().fitSelectedNodeHeights()

    expect([...subgraphNode.size]).toEqual([333, subgraphNode.computeSize()[1]])
    expect([...interior.size]).toEqual([210, 900])
  })

  it.for([
    { name: 'pinned', lock: (node: LGraphNode) => node.pin(true) },
    { name: 'collapsed', lock: (node: LGraphNode) => node.collapse() },
    {
      name: 'fixed-size',
      lock: (node: LGraphNode) => {
        node.resizable = false
      }
    }
  ])('leaves a $name node at its size', ({ lock }) => {
    const graph = createTestSubgraph().rootGraph
    const node = new LGraphNode('Locked')
    graph.add(node)
    node.size = [250, 640]
    lock(node)
    select(graph, node)

    useSelectedNodeActions().fitSelectedNodeHeights()

    expect([...node.size]).toEqual([250, 640])
  })

  it('fits a mounted Vue node with its registered fit instead of litegraph sizing', () => {
    const graph = createTestSubgraph().rootGraph
    const node = new LGraphNode('Mounted')
    graph.add(node)
    node.size = [250, 640]
    const fit = vi.fn()
    const unregister = registerNodeHeightFit(node.id, fit)
    select(graph, node)

    useSelectedNodeActions().fitSelectedNodeHeights()
    unregister()

    expect(fit).toHaveBeenCalledOnce()
    expect([...node.size]).toEqual([250, 640])
  })
})
