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
import type {
  NodeDefBuilder,
  NodeHandle,
  NodeMoveEvent
} from '@/platform/nodeApi/v4/types'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useNodeApiCanvasSource } from '@/renderer/core/canvas/nodeApiCanvasSource'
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
  const api = createComfyApi({
    getGraph: () => graph,
    canvas: useNodeApiCanvasSource
  })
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

  describe('a widget given a height', () => {
    const fixedForms: [string, (node: NodeHandle) => void][] = [
      [
        'MountDef.height',
        (node) =>
          node.widgets.mount({ name: 'fixed', render: () => {}, height: 150 })
      ],
      [
        'CanvasDef.height',
        (node) =>
          node.widgets.canvas({ name: 'fixed', draw: () => {}, height: 150 })
      ],
      [
        'setHeight',
        (node) =>
          node.widgets
            .mount({ name: 'fixed', render: () => {} })
            ?.setHeight(150)
      ]
    ]

    it.for(fixedForms)(
      'keeps the height %s gives, while a DOM widget without one shares the free height',
      async ([, addFixed]) => {
        const { root } = await vueNode({
          build: (node) => {
            addFixed(node)
            node.widgets.mount({ name: 'shared', render: () => {} })
          }
        })

        const [fixed, shared] = within(root).getAllByTestId('node-widget')

        expect(fixed.style.height).toBe('150px')
        expect(shared.style.height).toMatch(/^\d+(\.\d+)?px$/)
        expect(shared.style.height).not.toBe('150px')
      }
    )

    it.for(fixedForms)(
      'stretches the control that holds the DOM widget %s sizes to the row, which centring would collapse, and centres the other rows as before',
      async ([, addFixed]) => {
        const { root } = await vueNode({
          build: (node) => {
            addFixed(node)
            node.widgets.mount({ name: 'shared', render: () => {} })
            node.widgets.add({ type: 'number', name: 'count', value: 1 })
          }
        })

        const controls = within(root).getAllByTestId('node-widget-control')

        expect(
          controls.map((control) => control.classList.contains('self-center'))
        ).toEqual([false, false, true])
      }
    )
  })

  it('does not show a widget with an empty name, as the widget JSDoc says', async () => {
    const { root } = await vueNode({
      build: (node) => {
        node.widgets.add({ type: 'number', name: '', value: 1 })
        node.widgets.add({ type: 'number', name: 'shown', value: 2 })
      }
    })

    expect(within(root).getAllByTestId('node-widget')).toHaveLength(1)
  })

  describe('onNodeMoved', () => {
    it('reports a node the user drags, with its handle and new position', async () => {
      const { api, node, root } = await vueNode()
      const [x, y] = node.pos
      const moves: NodeMoveEvent[] = []
      api.comfy.onNodeMoved((event) => moves.push(event))

      await userEvent.setup().pointer([
        {
          keys: '[MouseLeft>]',
          target: root,
          coords: { clientX: 10, clientY: 10 }
        },
        { target: root, coords: { clientX: 60, clientY: 40 } },
        { keys: '[/MouseLeft]', target: root }
      ])

      expect(moves.at(-1)).toEqual({
        node: api.comfy.graph.node(String(node.id)),
        position: { x: x + 50, y: y + 30 }
      })
    })
  })
})
