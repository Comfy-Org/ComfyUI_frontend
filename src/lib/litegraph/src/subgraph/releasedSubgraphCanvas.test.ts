import { reportError } from '@comfyorg/telemetry/reportError'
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

  it('keeps the instance and definition when navigation repeatedly fails', () => {
    const { rootGraph, subgraph, instance, canvas } = createOpenSubgraph()
    const inner = subgraph.nodes[0]
    const onRemoved = vi.fn()
    inner.onRemoved = onRemoved
    vi.spyOn(canvas, 'setGraph').mockImplementation(() => {
      throw new Error('navigation failed')
    })

    rootGraph.remove(instance)

    expect(rootGraph.nodes).toContain(instance)
    expect(rootGraph.subgraphs.get(subgraph.id)).toBe(subgraph)
    expect(onRemoved).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'graph',
      errorType: 'error_moving_canvas_off_released_subgraph',
      context: { subgraphId: subgraph.id },
    })
  })

  it('tears a nested definition down once when navigation already released it', () => {
    const rootGraph = new LGraph()
    const inner = rootGraph.createSubgraph(createTestSubgraphData())
    const innerNode = new LGraphNode('Inner')
    const onRemoved = vi.fn()
    innerNode.onRemoved = onRemoved
    inner.add(innerNode)
    const outer = rootGraph.createSubgraph(createTestSubgraphData())
    const nested = createTestSubgraphNode(inner, { parentGraph: outer, id: 30 })
    outer.add(nested)
    const instance = createTestSubgraphNode(outer, { id: 10 })
    rootGraph.add(instance)
    const canvas = createCanvas(rootGraph)
    canvas.setGraph(outer)
    const setGraph = canvas.setGraph.bind(canvas)
    vi.spyOn(canvas, 'setGraph').mockImplementation((graph) => {
      outer.remove(nested)
      setGraph(graph)
    })

    rootGraph.remove(instance)

    expect(onRemoved).toHaveBeenCalledOnce()
    expect(rootGraph.subgraphs.has(inner.id)).toBe(false)
    expect(rootGraph.subgraphs.has(outer.id)).toBe(false)
    expect(canvas.graph).toBe(rootGraph)
  })

  it('retries after ghost cancellation interrupts navigation', () => {
    const { rootGraph, subgraph, instance, canvas } = createOpenSubgraph()
    const ghost = new LGraphNode('Ghost')
    subgraph.add(ghost, { ghost: true, dragEvent: new MouseEvent('click') })
    expect(canvas.state.ghostNodeId).toBe(ghost.id)
    canvas.onSelectionChange = () => {
      if (canvas.graph === subgraph) throw new Error('selection failed')
    }

    rootGraph.remove(instance)

    expect(canvas.state.ghostNodeId).toBeNull()
    expect(canvas.graph).toBe(rootGraph)
    expect(rootGraph.subgraphs.has(subgraph.id)).toBe(false)
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('does not reattach a view if navigation throws after attachment', () => {
    const { rootGraph, instance, canvas } = createOpenSubgraph()
    const attach = rootGraph.attachCanvas.bind(rootGraph)
    const attachment = vi
      .spyOn(rootGraph, 'attachCanvas')
      .mockImplementation((view) => {
        attach(view)
        throw new Error('interrupted after attachment')
      })

    rootGraph.remove(instance)

    expect(canvas.graph).toBe(rootGraph)
    expect(attachment).toHaveBeenCalledOnce()
    expect(rootGraph.list_of_graphcanvas).toEqual([canvas])
    expect(reportError).toHaveBeenCalledOnce()
  })
})

describe('detaching a view', () => {
  it('tells the root graph which graph the view left', () => {
    const { rootGraph, subgraph, canvas } = createOpenSubgraph()
    const left: unknown[] = []
    rootGraph.events.addEventListener('canvas:detached', (event) =>
      left.push(event.detail.graph),
    )

    subgraph.detachCanvas(canvas)
    subgraph.detachCanvas(canvas)

    expect(left).toEqual([subgraph])
  })
})
