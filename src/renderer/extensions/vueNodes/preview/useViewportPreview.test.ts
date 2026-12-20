import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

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
  visibleCanvasViewport: () => [0, 0, 1200, 800],
}))

const layouts = new Map<NodeId, NodeLayout>([
  [
    toNodeId(1),
    fromPartial<NodeLayout>({
      position: { x: 0, y: 100 },
      size: { width: 900, height: 600 },
      zIndex: 0,
    }),
  ],
  [
    toNodeId(2),
    fromPartial<NodeLayout>({
      position: { x: 950, y: 100 },
      size: { width: 200, height: 200 },
      zIndex: 0,
    }),
  ],
])

function panBy(x: number) {
  useTransformState().syncWithCanvas(
    fromPartial<LGraphCanvas>({ ds: { offset: [x, 0], scale: 1 } }),
  )
}

it('decides the dominant node and a budgeted node in the store, keeps them while panning, and clears them on a graph switch', async () => {
  vi.mocked(layoutStore.getNodeLayout).mockImplementation(
    (_graphId, id) => layouts.get(id) ?? null,
  )
  const graph = fromPartial<LGraph>({
    id: 'graph',
    rootGraph: { id: 'root' },
    events: new EventTarget(),
  })
  useCanvasStore().canvas = fromPartial<LGraphCanvas>({
    graph,
    canvas: document.createElement('canvas'),
    read_only: false,
  })
  panBy(0)
  const store = useImagePreviewStore()
  store.rememberImageSize('/view?b', { width: 2048, height: 1024 })
  store.reportNodeImage(toNodeId(2), '/view?b')
  const nodes = [...layouts.keys()].map((id) =>
    fromPartial<NodeState>({ id, flags: {} }),
  )

  const scope = effectScope()
  scope.run(() =>
    useViewportPreview({
      canvasElement: () => null,
      enabled: () => true,
      nodes: () => nodes,
    }),
  )
  expect(store.previewFor(toNodeId(2), '/view?b')).toBe('pending')

  await vi.advanceTimersByTimeAsync(300)
  expect(store.previewFor(toNodeId(1), '/view?a')).toBe('full')
  expect(store.previewFor(toNodeId(2), '/view?b')).toBe('full')

  panBy(1)
  await vi.advanceTimersByTimeAsync(300)
  expect(store.previewFor(toNodeId(2), '/view?b')).toBe('full')

  useCanvasStore().canvas = fromPartial<LGraphCanvas>({
    graph: fromPartial<LGraph>({
      id: 'other',
      rootGraph: { id: 'root' },
      events: new EventTarget(),
    }),
    canvas: document.createElement('canvas'),
    read_only: false,
  })
  await nextTick()
  expect(store.previewFor(toNodeId(2), '/view?b')).toBe('pending')
  scope.stop()
})
