import { render } from '@testing-library/vue'
import { expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvasElement,
  stubCanvasGetContext
} from '@/utils/__tests__/canvasTestUtils'

import NodeLegacyForeground from './NodeLegacyForeground.vue'

function createFixture() {
  const previousMode = LiteGraph.vueNodesMode
  LiteGraph.vueNodesMode = true
  onTestFinished(() => {
    LiteGraph.vueNodesMode = previousMode
  })
  stubCanvasGetContext()
  const graph = new LGraph()
  const element = createTestCanvasElement()
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D({ canvas: element }))
  const canvas = new LGraphCanvas(element, graph, {
    skip_events: true,
    skip_render: true
  })
  useCanvasStore().canvas = canvas
  const ctx = createMockCanvasRenderingContext2D({ canvas: element })
  stubCanvasGetContext(ctx)
  return { graph, canvas, ctx }
}

it('draws visible extension output with the node and canvas until unmounted', async () => {
  const { graph, canvas, ctx } = createFixture()
  const node = new LGraphNode('extension')
  graph.add(node)
  const following = new LGraphNode('following')
  graph.add(following)
  node.pos = [80, 90]
  node.onDrawForeground = function (context, owner, element) {
    context.fillText(
      `${this.title}:${owner === canvas}:${element === canvas.canvas}:${owner.current_node === this}`,
      7,
      11
    )
  }
  const { unmount } = render(NodeLegacyForeground, { props: { node } })
  await nextTick()
  const presentations: number[] = []
  onTestFinished(
    onCanvasFrame(canvas, 'present', () => {
      presentations.push(vi.mocked(ctx.fillText).mock.calls.length)
    })
  )

  canvas.draw(true)
  expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith(
    'extension:true:true:true',
    7,
    11
  )
  expect(canvas.current_node).toBe(following)
  canvas.draw()
  expect(presentations).toEqual([1, 1])

  node.pos = [10000, 10000]
  canvas.draw(true)
  expect(ctx.fillText).toHaveBeenCalledTimes(1)

  node.pos = [80, 90]
  canvas.draw(true)
  expect(ctx.fillText).toHaveBeenCalledTimes(2)

  unmount()
  canvas.draw(true)
  expect(ctx.fillText).toHaveBeenCalledTimes(2)
  expect(reportError).not.toHaveBeenCalled()
})

it('reports a broken extension once while other participants keep drawing', async () => {
  const { graph, canvas, ctx } = createFixture()
  const failure = new Error('extension failed')
  const broken = new LGraphNode('broken')
  graph.add(broken)
  broken.pos = [80, 90]
  broken.onDrawForeground = () => {
    throw failure
  }
  const healthy = new LGraphNode('healthy')
  graph.add(healthy)
  healthy.pos = [300, 90]
  healthy.onDrawForeground = function (context, owner) {
    context.fillText(owner.current_node?.title ?? '', 13, 17)
  }
  const following = new LGraphNode('following')
  graph.add(following)
  render(NodeLegacyForeground, { props: { node: broken } })
  render(NodeLegacyForeground, { props: { node: healthy } })
  await nextTick()

  canvas.draw(true)
  canvas.draw(true)

  expect(ctx.fillText).toHaveBeenNthCalledWith(1, 'healthy', 13, 17)
  expect(ctx.fillText).toHaveBeenNthCalledWith(2, 'healthy', 13, 17)
  expect(ctx.fillText).toHaveBeenCalledTimes(2)
  expect(canvas.current_node).toBe(following)
  expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
    surface: 'graph',
    errorType: 'failure_drawing_node_foreground',
    tags: { node_type: broken.type }
  })
})
