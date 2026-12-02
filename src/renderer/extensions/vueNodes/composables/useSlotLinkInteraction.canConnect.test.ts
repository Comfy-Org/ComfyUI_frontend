import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope } from 'vue'

import {
  useCanvasPositionConversion,
  useSharedCanvasPositionConversion
} from '@/composables/element/useCanvasPositionConversion'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
import {
  hostNodeDef,
  registerHostType
} from '@/platform/nodeApi/v4/defs/__fixtures__/hostNodeTypes'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import { app } from '@/scripts/app'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

import { useSlotLinkInteraction } from './useSlotLinkInteraction'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/element/useCanvasPositionConversion'), {
  spy: true
})

const TYPE = 'Pack/VueSource'

function createFixture() {
  const graph = new LGraph()
  const ctx = createMockCanvasRenderingContext2D()
  const canvas = createTestCanvas(graph, ctx)
  const canvasStore = useCanvasStore()
  canvasStore.canvas = canvas
  vi.spyOn(app, 'canvas', 'get').mockReturnValue(canvas)
  const scope = effectScope()
  const converter = scope.run(() =>
    useCanvasPositionConversion(canvas.canvas, canvas)
  )
  assert.exists(converter)
  vi.mocked(useSharedCanvasPositionConversion).mockReturnValue(converter)
  onTestFinished(() => {
    scope.stop()
    canvas.linkConnector.reset()
    useSlotLinkDragUIState().endDrag()
    canvas.unbindEvents()
    canvasStore.canvas = null
  })

  const api = createComfyApi({ getGraph: () => graph })
  const packId = registerTestPack(api)
  registerHostType(api.host.nodeTypeHooks, hostNodeDef(TYPE))

  const asked: string[] = []
  let refusedId = ''
  onTestFinished(
    api.comfy.defs.extend(packId, TYPE, (builder) =>
      builder.canConnect((_, candidate) => {
        asked.push(`${candidate.peerNodeId}:${candidate.peerIndex}`)
        return candidate.peerNodeId !== refusedId
      })
    )
  )

  function placed(node: LGraphNode, x: number) {
    graph.add(node)
    node.pos = [x, 200]
    node.updateArea(ctx)
    return node
  }

  const made = LiteGraph.createNode(TYPE)
  assert(made)
  const source: LGraphNode = made
  source.addOutput('model', 'MODEL')
  placed(source, 100)
  const [refused, allowed] = [350, 600].map((x) => {
    const node = new LGraphNode('Target')
    node.addInput('model', 'MODEL')
    return placed(node, x)
  })
  refusedId = String(refused.id)

  function dragFromSource() {
    const slotScope = effectScope()
    onTestFinished(() => slotScope.stop())
    const handlers = slotScope.run(() =>
      useSlotLinkInteraction({ nodeId: source.id, index: 0, type: 'output' })
    )
    assert.exists(handlers)
    handlers.onPointerDown(
      new PointerEvent('pointerdown', {
        pointerId: 1,
        button: 0,
        clientX: 400,
        clientY: 300
      })
    )
  }

  function releaseOver(node: LGraphNode) {
    const nodeElement = document.createElement('div')
    nodeElement.dataset['nodeId'] = String(node.id)
    const slotElement = document.createElement('div')
    slotElement.className = 'lg-slot'
    const dot = document.createElement('span')
    dot.dataset['slotKey'] = getSlotKey(node.id, 0, true)
    slotElement.append(dot)
    nodeElement.append(slotElement)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(dot)
    for (const type of ['pointermove', 'pointermove', 'pointerup']) {
      window.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: 600,
          clientY: 300
        })
      )
    }
  }

  const compatible = (node: LGraphNode) =>
    useSlotLinkDragUIState().state.compatible.get(getSlotKey(node.id, 0, true))

  return {
    graph,
    refused,
    allowed,
    asked,
    dragFromSource,
    releaseOver,
    compatible
  }
}

describe('canConnect while a link is dragged on Vue nodes', () => {
  it('marks a refused input as no target, asks each input once, and does not link it on the drop', () => {
    const f = createFixture()

    f.dragFromSource()
    const marks = [f.compatible(f.refused), f.compatible(f.allowed)]
    f.releaseOver(f.refused)

    expect(marks).toEqual([false, true])
    expect(f.refused.isInputConnected(0)).toBe(false)
    expect(f.graph.links.size).toBe(0)
    expect(f.asked).toEqual(
      expect.arrayContaining([`${f.refused.id}:0`, `${f.allowed.id}:0`])
    )
    expect(f.asked).toHaveLength(2)
  })

  it('links an input the hooks allow, and asks again in the next drag', () => {
    const f = createFixture()
    f.dragFromSource()
    f.releaseOver(f.refused)

    f.dragFromSource()
    f.releaseOver(f.allowed)

    expect(f.allowed.isInputConnected(0)).toBe(true)
    expect(f.asked.filter((ask) => ask === `${f.allowed.id}:0`)).toHaveLength(2)
  })
})
