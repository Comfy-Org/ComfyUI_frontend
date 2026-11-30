import { fireEvent, render, screen, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { getActivePinia } from 'pinia'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { LGraph, LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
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

    it('asks onDragOver while a drag is over the node', async () => {
      const asked = vi.fn(() => true)
      const { root } = await vueNode({
        hooks: (builder) => builder.onDragOver(asked)
      })

      await fireEvent.dragOver(root)

      expect(asked).toHaveBeenCalledOnce()
    })

    it('makes the node dropped on the drop target even when no hook accepted the drag', async () => {
      const { node, root } = await vueNode({
        hooks: (builder) => {
          builder.onDragOver(() => false)
          builder.onDrop(() => true)
        }
      })

      await fireEvent.dragOver(root)
      await fireEvent.drop(root)

      expect(app.dragOverNode).toBe(node)
    })
  })

  describe('addBadge', () => {
    function recomputeBadges(graph: LGraph) {
      const canvasStore = useCanvasStore()
      canvasStore.currentGraph = new LGraph()
      canvasStore.currentGraph = graph
      return nextTick()
    }

    it('shows a badge added before the node is first drawn', async () => {
      const { root } = await vueNode({
        build: (node) => node.addBadge({ text: 'Early' })
      })

      expect(within(root).getByText('Early')).toBeInTheDocument()
    })

    it('shows a badge added after the node is first drawn once its badges are recomputed (#24163)', async () => {
      const { graph, handle, root } = await vueNode()

      handle.addBadge({ text: 'Late' })
      await recomputeBadges(graph)

      expect(within(root).getByText('Late')).toBeInTheDocument()
    })

    it('drops a badge removed after the node is first drawn once its badges are recomputed (#24163)', async () => {
      let remove = () => {}
      const { graph, root } = await vueNode({
        build: (node) => {
          remove = node.addBadge({ text: 'Gone' })
        }
      })

      expect(within(root).getByText('Gone')).toBeInTheDocument()

      remove()
      await recomputeBadges(graph)

      expect(within(root).queryByText('Gone')).toBeNull()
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
