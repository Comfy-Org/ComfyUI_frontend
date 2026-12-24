import { describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import {
  createTestSubgraphData,
  createTestSubgraphNode,
} from './__fixtures__/subgraphHelpers'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))

function createCanvas(graph: LGraph): LGraphCanvas {
  const element = document.createElement('canvas')
  document.createElement('div').append(element)
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  return new LGraphCanvas(element, graph, {
    skip_render: true,
    skip_events: true,
  })
}

function createOpenSubgraph() {
  const rootGraph = new LGraph()
  const subgraph = rootGraph.createSubgraph(createTestSubgraphData())
  subgraph.add(new LGraphNode('Inner'))
  const instance = createTestSubgraphNode(subgraph, { pos: [100, 100] })
  rootGraph.add(instance)
  const canvas = createCanvas(rootGraph)
  canvas.setGraph(subgraph)
  return { rootGraph, subgraph, instance, canvas }
}

describe('releasing a subgraph the canvas is viewing', () => {
  it('moves the canvas back to the root graph', () => {
    const { rootGraph, subgraph, instance, canvas } = createOpenSubgraph()
    expect(canvas.graph).toBe(subgraph)

    rootGraph.remove(instance)

    expect(rootGraph.subgraphs.has(subgraph.id)).toBe(false)
    expect(canvas.graph).toBe(rootGraph)
  })

  it('leaves a canvas on the root graph untouched', () => {
    const { rootGraph, subgraph, instance, canvas } = createOpenSubgraph()
    canvas.setGraph(rootGraph)

    rootGraph.releaseSubgraphs([subgraph])

    expect(canvas.graph).toBe(rootGraph)
    expect(rootGraph.nodes).toContain(instance)
  })

  it('moves the canvas out of a nested subgraph whose parent is released', () => {
    const rootGraph = new LGraph()
    const inner = rootGraph.createSubgraph(createTestSubgraphData())
    inner.add(new LGraphNode('Inner'))
    const outer = rootGraph.createSubgraph(createTestSubgraphData())
    outer.add(createTestSubgraphNode(inner, { parentGraph: outer, id: 30 }))
    const instance = createTestSubgraphNode(outer, { id: 10 })
    rootGraph.add(instance)
    const canvas = createCanvas(rootGraph)
    canvas.setGraph(inner)

    rootGraph.remove(instance)

    expect(rootGraph.subgraphs.has(inner.id)).toBe(false)
    expect(canvas.graph).toBe(rootGraph)
  })
})
