import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { runNodeFrame } from '@/lib/litegraph/src/canvas/nodeFrame'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { markFrontendDrawHook } from '@/renderer/extensions/vueNodes/utils/nodeDrawHooks'
import {
  createMockCanvasRenderingContext2D,
  stubCanvasGetContext
} from '@/utils/__tests__/canvasTestUtils'

import NodeDrawHookLayer from './NodeDrawHookLayer.vue'

vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const LAYER = 'node-draw-hook-layer'

function createCanvas() {
  const canvasElement = document.createElement('canvas')
  canvasElement.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  const canvas = new LGraphCanvas(canvasElement, new LGraph(), {
    skip_render: true,
    skip_events: true
  })
  useCanvasStore().canvas = canvas
  return canvas
}

async function renderLayer(node: LGraphNode) {
  const canvas = createCanvas()
  const layerContext = createMockCanvasRenderingContext2D()
  stubCanvasGetContext(layerContext)
  const { unmount } = render(NodeDrawHookLayer, { props: { node } })
  await nextTick()
  return { canvas, layerContext, unmount }
}

describe('NodeDrawHookLayer', () => {
  it.for([
    { hooks: 'none', layer: false },
    { hooks: 'frontend', layer: false },
    { hooks: 'extension', layer: true }
  ] as const)(
    'draws a layer over the node only for extension draw hooks ($hooks)',
    async ({ hooks, layer }) => {
      const node = new LGraphNode('test')
      if (hooks === 'frontend')
        node.onDrawBackground = markFrontendDrawHook(vi.fn())
      if (hooks === 'extension') node.onDrawForeground = vi.fn()

      await renderLayer(node)

      expect(screen.queryByTestId(LAYER) !== null).toBe(layer)
    }
  )

  it('shows a layer once an extension adds a draw hook after the node renders', async () => {
    const node = new LGraphNode('test')
    await renderLayer(node)

    node.onDrawForeground = vi.fn()
    runNodeFrame(node)
    await nextTick()

    expect(screen.getByTestId(LAYER)).toBeInTheDocument()
  })

  it('each frame calls the hooks with the context placed at the node position at the canvas zoom', async () => {
    const order: string[] = []
    const node = new LGraphNode('test')
    node.onDrawBackground = vi.fn(() => order.push('background'))
    node.onDrawForeground = vi.fn(() => order.push('foreground'))
    const { canvas, layerContext } = await renderLayer(node)
    canvas.ds.scale = 2

    runNodeFrame(node)

    expect(order).toEqual(['background', 'foreground'])
    expect(node.onDrawBackground).toHaveBeenCalledWith(layerContext)
    expect(node.onDrawForeground).toHaveBeenCalledWith(
      layerContext,
      canvas,
      canvas.canvas
    )
    const ratio = 2 * canvas.dpr
    expect(layerContext.setTransform).toHaveBeenLastCalledWith(
      ratio,
      0,
      0,
      ratio,
      0,
      LiteGraph.NODE_TITLE_HEIGHT * ratio
    )
  })

  it('stops drawing a node once its layer unmounts', async () => {
    const node = new LGraphNode('test')
    node.onDrawForeground = vi.fn()
    const { unmount } = await renderLayer(node)
    unmount()

    runNodeFrame(node)

    expect(node.onDrawForeground).not.toHaveBeenCalled()
  })

  it('reports a failing hook once per node type and keeps drawing later frames', async () => {
    const node = new LGraphNode('test')
    node.type = 'Pack Node'
    node.onDrawForeground = vi.fn(() => {
      throw new Error('imageRects is undefined')
    })
    await renderLayer(node)

    runNodeFrame(node)
    runNodeFrame(node)

    expect(node.onDrawForeground).toHaveBeenCalledTimes(2)
    expect(reportError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'graph',
      errorType: 'failure_invoking_node_draw_hook',
      tags: { node_type: 'Pack Node' }
    })
  })
})
