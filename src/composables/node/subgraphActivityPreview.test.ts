import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { drawSubgraphActivityPreview } from './subgraphActivityPreview'

vi.mock(import('@/scripts/app'))

describe(drawSubgraphActivityPreview, () => {
  it.for([
    { state: 'expanded', collapsed: false, drawn: 1 },
    { state: 'collapsed', collapsed: true, drawn: 0 }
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
    }
  )
})
