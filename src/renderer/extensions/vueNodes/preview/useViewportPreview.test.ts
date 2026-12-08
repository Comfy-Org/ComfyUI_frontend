import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeLayout } from '@comfyorg/graph-model/layout'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import { useImagePreviewStore } from '@/renderer/extensions/vueNodes/stores/imagePreviewStore'

import { useViewportPreview } from './useViewportPreview'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))
vi.mock(import('@/composables/canvas/visibleCanvasViewport'), () => ({
  useCanvasViewportObserver: vi.fn(),
  visibleCanvasViewport: () => [0, 0, 1200, 800]
}))

const layouts = new Map<NodeId, NodeLayout>([
  [
    toNodeId(1),
    fromPartial<NodeLayout>({
      position: { x: 0, y: 100 },
      size: { width: 900, height: 600 },
      zIndex: 0
    })
  ],
  [
    toNodeId(2),
    fromPartial<NodeLayout>({
      position: { x: 950, y: 100 },
      size: { width: 200, height: 200 },
      zIndex: 0
    })
  ]
])

function panBy(x: number) {
  useTransformState().syncWithCanvas(
    fromPartial<LGraphCanvas>({ ds: { offset: [x, 0], scale: 1 } })
  )
}

it('grants the dominant node any image and a budgeted node its reported image, keeping the same grants while they hold', async () => {
  vi.mocked(layoutStore.getNodeLayout).mockImplementation(
    (_graphId, id) => layouts.get(id) ?? null
  )
  const graph = fromPartial<LGraph>({
    id: 'graph',
    rootGraph: { id: 'root' },
    events: new EventTarget()
  })
  useCanvasStore().canvas = fromPartial<LGraphCanvas>({
    graph,
    canvas: document.createElement('canvas'),
    read_only: false
  })
  panBy(0)
  const store = useImagePreviewStore()
  store.reportNodeImage(toNodeId(2), { source: '/view?b', pixels: 2_097_152 })
  const nodes = [...layouts.keys()].map((id) =>
    fromPartial<NodeState>({ id, flags: {} })
  )

  const scope = effectScope()
  const grants = scope.run(() =>
    useViewportPreview({
      canvasElement: () => null,
      enabled: () => true,
      nodes: () => nodes
    })
  )!
  await vi.advanceTimersByTimeAsync(300)
  const first = grants.value
  expect(first).toEqual(
    new Map<NodeId, true | string>([
      [toNodeId(1), true],
      [toNodeId(2), '/view?b']
    ])
  )
  expect(store.budgetEvaluated.get(toNodeId(2))).toBe('/view?b')

  panBy(1)
  await vi.advanceTimersByTimeAsync(300)

  expect(grants.value).toBe(first)
  scope.stop()
})
