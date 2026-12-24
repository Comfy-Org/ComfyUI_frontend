import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { stubCanvasGetContext } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import type { Subgraph } from '@comfyorg/litegraph/litegraph'
import { LGraphCanvas, LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

import {
  isWidgetInputConnected,
  resolveWidgetInputSource,
} from './widgetInputSource'

vi.mock(import('@/scripts/app'))
vi.mock<unknown>(import('vue-router'), () => ({
  NavigationFailureType: { cancelled: 8, duplicated: 16 },
  isNavigationFailure: vi.fn(() => false),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    options: { history: { state: {} } },
  }),
}))
vi.mock(import('@vueuse/router'), async () => {
  const { ref } = await import('vue')
  return { useRouteHash: () => ref('') }
})

function addConnectedHost(subgraph: Subgraph) {
  const host = createTestSubgraphNode(subgraph)
  app.rootGraph.add(host)
  const source = new LGraphNode('LoadImage')
  source.addOutput('IMAGE', 'IMAGE')
  app.rootGraph.add(source)
  source.connect(0, host, 0)
  return { host, source }
}

function hostedConsumer() {
  const subgraph = createTestSubgraph({
    rootGraph: app.rootGraph,
    inputs: [{ name: 'image', type: 'IMAGE' }],
  })
  app.rootGraph.subgraphs.set(subgraph.id, subgraph)
  const { host, source } = addConnectedHost(subgraph)

  const consumer = new LGraphNode('Consumer')
  consumer.id = toNodeId(99)
  const input = consumer.addInput('image', 'IMAGE')
  subgraph.add(consumer)
  subgraph.inputNode.slots[0].connect(input, consumer)

  return { subgraph, host, source, consumer }
}

describe('resolveWidgetInputSource', () => {
  it('follows the input out through the subgraph node the widget is promoted to', () => {
    const { host, source, consumer } = hostedConsumer()

    expect(resolveWidgetInputSource(consumer, 'image', host.id)).toBe(source)
  })

  it('follows the input out through the only instance of the opened subgraph', () => {
    const { subgraph, source, consumer } = hostedConsumer()
    useCanvasStore().currentGraph = subgraph

    expect(resolveWidgetInputSource(consumer, 'image', consumer.id)).toBe(
      source,
    )
  })

  it('stops at the subgraph boundary when the opened subgraph has several instances', () => {
    const { subgraph, consumer } = hostedConsumer()
    app.rootGraph.add(createTestSubgraphNode(subgraph))
    useCanvasStore().currentGraph = subgraph

    expect(
      resolveWidgetInputSource(consumer, 'image', consumer.id),
    ).toBeUndefined()
  })

  it('follows the input out through the instance the subgraph was opened from', async () => {
    const { subgraph, consumer } = hostedConsumer()
    const opened = addConnectedHost(subgraph)
    stubCanvasGetContext()
    const canvas = new LGraphCanvas(
      document.createElement('canvas'),
      app.rootGraph,
      { skip_render: true, skip_events: true },
    )
    useCanvasStore().canvas = canvas
    vi.spyOn(app, 'canvasOrUndefined', 'get').mockReturnValue(canvas)
    canvas.canvas.addEventListener('litegraph:set-graph', () =>
      useWorkflowStore().updateActiveGraph(),
    )
    await nextTick()
    useSubgraphNavigationStore()

    canvas.openSubgraph(subgraph, opened.host)

    expect(resolveWidgetInputSource(consumer, 'image', consumer.id)).toBe(
      opened.source,
    )
  })

  it('resolves a root graph input directly', () => {
    const source = new LGraphNode('LoadImage')
    source.addOutput('IMAGE', 'IMAGE')
    app.rootGraph.add(source)
    const consumer = new LGraphNode('Consumer')
    consumer.addInput('image', 'IMAGE')
    app.rootGraph.add(consumer)
    source.connect(0, consumer, 0)

    expect(resolveWidgetInputSource(consumer, 'image', consumer.id)).toBe(
      source,
    )
  })
})

describe('isWidgetInputConnected', () => {
  it('follows the subgraph node input the widget is promoted to', () => {
    const { host, consumer } = hostedConsumer()
    expect(isWidgetInputConnected(consumer, 0, host.id)).toBe(true)

    host.disconnectInput(0)

    expect(isWidgetInputConnected(consumer, 0, host.id)).toBe(false)
  })

  it('treats a subgraph input as connected when the instance cannot be identified', () => {
    const { subgraph, host, consumer } = hostedConsumer()
    app.rootGraph.add(createTestSubgraphNode(subgraph))
    useCanvasStore().currentGraph = subgraph
    host.disconnectInput(0)

    expect(isWidgetInputConnected(consumer, 0, consumer.id)).toBe(true)
  })

  it('reports an unlinked input as disconnected', () => {
    const consumer = new LGraphNode('Consumer')
    consumer.addInput('image', 'IMAGE')
    app.rootGraph.add(consumer)

    expect(isWidgetInputConnected(consumer, 0, consumer.id)).toBe(false)
  })
})
