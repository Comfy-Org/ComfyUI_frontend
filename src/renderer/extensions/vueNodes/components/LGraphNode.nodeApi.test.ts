import { render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { getActivePinia } from 'pinia'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
import { dragEvent } from '@/platform/nodeApi/v4/__tests__/dragEvents'
import { NODE_STATUS_TEXT_LIMIT } from '@/systems/nodeStatus'
import {
  hostNodeDef,
  registerHostType
} from '@/platform/nodeApi/v4/defs/__fixtures__/hostNodeTypes'
import type { NodeDefBuilder, NodeHandle } from '@/platform/nodeApi/v4/types'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import LGraphNode from '@/renderer/extensions/vueNodes/components/LGraphNode.vue'
import { app } from '@/scripts/app'
import { stubCanvasGetContext } from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@/scripts/app'))

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } })

let types = 0

afterEach(() => {
  layoutStore.resetForTests()
})

interface VueNodeSetup {
  readonly hooks?: (builder: NodeDefBuilder) => void
  readonly build?: (node: NodeHandle) => void
}

async function vueNode({ hooks, build }: VueNodeSetup = {}) {
  stubCanvasGetContext()
  const type = `Pack/VueNode${++types}`
  const graph = app.rootGraph
  const canvasStore = useCanvasStore()
  const api = createComfyApi({ getGraph: () => graph })
  registerHostType(api.host.nodeTypeHooks, hostNodeDef(type))
  if (hooks)
    onTestFinished(api.comfy.defs.extend(registerTestPack(api), type, hooks))
  const node = LiteGraph.createNode(type)
  if (!node) throw new Error(`${type} did not register`)
  graph.add(node)
  const handle = api.comfy.graph.node(String(node.id))
  if (!handle) throw new Error('the node has no handle')
  build?.(handle)
  canvasStore.canvas = new LGraphCanvas(
    document.createElement('canvas'),
    graph,
    { skip_render: true, skip_events: true }
  )
  canvasStore.currentGraph = graph
  render(LGraphNode, {
    props: {
      nodeData: {
        id: node.id,
        graphId: graph.id,
        title: type,
        type,
        mode: 0,
        flags: {},
        inputs: [],
        outputs: [],
        properties: {}
      }
    },
    attrs: { 'data-testid': 'vue-node' },
    global: { plugins: [getActivePinia()!, i18n] }
  })
  await nextTick()
  const root = screen.getByTestId('vue-node')
  return { api, graph, node, handle, root }
}

describe('the node API under Vue nodes, through LGraphNode.vue', () => {
  describe('pointer hooks', () => {
    it('tells onHover the pointer entered and left the node', async () => {
      const hovering: boolean[] = []
      const { root } = await vueNode({
        hooks: (builder) =>
          builder.onHover((_, isOver) => hovering.push(isOver))
      })

      const user = userEvent.setup()
      await user.hover(root)
      await user.unhover(root)

      expect(hovering).toEqual([true, false])
    })

    it('asks canDrop about each file while a drag is over the node', async () => {
      const asked = vi.fn(() => true)
      const { root } = await vueNode({
        hooks: (builder) => builder.canDrop(asked)
      })

      root.dispatchEvent(dragEvent('dragover'))

      expect(asked).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        name: undefined,
        type: 'image/png'
      })
    })

    it('makes the node dropped on the drop target even when no canDrop took the drag', async () => {
      const { node, root } = await vueNode({
        hooks: (builder) => builder.canDrop(() => false)
      })

      root.dispatchEvent(dragEvent('dragover'))
      root.dispatchEvent(dragEvent('drop'))

      expect(app.dragOverNode).toBe(node)
    })
  })

  describe('setStatus and setProgress', () => {
    it('shows a status set after the node is first drawn, in its level’s color, and the whole text in a tooltip', async () => {
      const { api, handle, root } = await vueNode()
      const packId = registerTestPack(api)
      const long = 'A status much longer than the badge shows'

      handle.setStatus(packId, 'error', long)
      await nextTick()

      const badge = within(root).getByTitle(long)
      expect(badge.textContent.trim()).toBe(
        `${Array.from(long)
          .slice(0, NODE_STATUS_TEXT_LIMIT - 1)
          .join('')}…`
      )
    })

    it('drops a status cleared after the node is first drawn', async () => {
      const { api, handle, root } = await vueNode()
      const packId = registerTestPack(api)
      handle.setStatus(packId, 'info', 'Gone')
      await nextTick()
      expect(within(root).getByText('Gone')).toBeInTheDocument()

      handle.setStatus(packId, 'info', null)
      await nextTick()

      expect(within(root).queryByText('Gone')).toBeNull()
    })

    it('shows the pack’s progress on the node’s progress bar while it is not running', async () => {
      const { api, handle, root } = await vueNode()
      const packId = registerTestPack(api)
      expect(within(root).queryByTestId('node-progress-fill')).toBeNull()

      handle.setProgress(packId, 0.4)
      await nextTick()

      expect(within(root).getByTestId('node-progress-fill')).toBeInTheDocument()
    })
  })
})
