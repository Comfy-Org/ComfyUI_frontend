import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

import {
  drawSubgraphActivityPreview,
  fitCanvasPreviewZone,
} from './subgraphActivityPreview'

vi.mock(import('@/scripts/app'))

describe(drawSubgraphActivityPreview, () => {
  it.for([
    { state: 'expanded', collapsed: false, drawn: 1 },
    { state: 'collapsed', collapsed: true, drawn: 0 },
  ])(
    'draws the reserved preview zone $drawn times on a $state subgraph node',
    ({ collapsed, drawn }) => {
      const rootGraph = createTestRootGraph()
      const definition = createTestSubgraph({ rootGraph })
      const interior = new LGraphNode('Sampler')
      interior.id = toNodeId(10)
      definition.add(interior)
      const host = createTestSubgraphNode(definition, { id: 5 })
      rootGraph.add(host)
      Object.assign(app, { rootGraph })
      setPreviewDisplay(host, 'shown')
      host.flags.collapsed = collapsed
      const ctx = createMockCanvasRenderingContext2D({ setLineDash: vi.fn() })

      drawSubgraphActivityPreview(host, ctx)

      expect(ctx.strokeRect).toHaveBeenCalledTimes(drawn)
    },
  )

  it('keeps the last loaded frame of a source on screen until its next frame loads', () => {
    class FakeImage {
      static created: FakeImage[] = []
      src = ''
      naturalWidth = 0
      naturalHeight = 0
      onload: (() => void) | null = null
      constructor() {
        FakeImage.created.push(this)
      }
      load() {
        this.naturalWidth = 64
        this.naturalHeight = 64
        this.onload?.()
      }
    }
    vi.stubGlobal('Image', FakeImage)
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    const interior = new LGraphNode('Sampler')
    interior.id = toNodeId(10)
    definition.add(interior)
    const host = createTestSubgraphNode(definition, { id: 5 })
    rootGraph.add(host)
    host.setSize([200, 300])
    Object.assign(app, { rootGraph })
    const store = useNodeOutputStore()
    const sampler = createNodeExecutionId([toNodeId(5), toNodeId(10)])
    const ctx = createMockCanvasRenderingContext2D()

    store.setNodePreviewsByExecutionId(sampler, ['blob:first'])
    drawSubgraphActivityPreview(host, ctx)
    const [first] = FakeImage.created
    first.load()
    store.setNodePreviewsByExecutionId(sampler, ['blob:second'])
    drawSubgraphActivityPreview(host, ctx)
    const second = FakeImage.created[1]
    second.load()
    drawSubgraphActivityPreview(host, ctx)

    expect(vi.mocked(ctx.drawImage).mock.calls.map(([frame]) => frame)).toEqual(
      [first, second],
    )
  })
})

describe(fitCanvasPreviewZone, () => {
  it('keeps the height of a node that already shows a video', () => {
    const rootGraph = createTestRootGraph()
    const node = new LGraphNode('LoadVideo')
    rootGraph.add(node)
    Object.assign(app, { rootGraph })
    node.videoContainer = document.createElement('div')
    node.addWidget('text', 'video-preview', '', () => undefined, {})
    node.setSize(node.computeSize())
    const height = node.size[1]
    setPreviewDisplay(node, 'shown')

    fitCanvasPreviewZone(node)

    expect({
      height: node.size[1],
      widgets: node.widgets?.map(({ name }) => name),
    }).toEqual({ height, widgets: ['video-preview'] })
  })
})
