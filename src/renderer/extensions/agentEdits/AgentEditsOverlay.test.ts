import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { runCanvasFramePhase } from '@/lib/litegraph/src/canvas/canvasFrame'
import type {
  LGraph,
  LGraphCanvas,
  Subgraph,
} from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentHighlightStore } from '@/stores/agentHighlightStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'
import { testI18n } from '@/utils/__tests__/testI18n'

import AgentEditsOverlay from './AgentEditsOverlay.vue'

const VIEW = [0, 0, 1000, 800] as const
const agent = { name: 'Comfy Agent', icon: 'icon-[lucide--astroid]' }

vi.mock(import('@/composables/canvas/useFocusNode'), () => ({
  useFocusNode: () => ({
    focusNode: vi.fn(),
    focusNodeInstance: vi.fn(),
    openGraphOf: async () => useCanvasStore().canvas,
  }),
}))
vi.mock(import('@/composables/canvas/visibleCanvasViewport'), () => ({
  visibleCanvasViewport: () => VIEW,
}))

function addNode(
  graph: LGraph,
  id: number,
  pos: [number, number],
  title = `Node ${id}`,
) {
  const node = new LGraphNode(title)
  node.id = toNodeId(id)
  graph.add(node)
  place(node, pos)
  return node
}

function place(node: LGraphNode, [x, y]: [number, number]) {
  node.setPos(x, y)
  node.setSize([200, 100])
  node.updateArea()
}

function addSubgraphHost(
  parent: LGraph,
  subgraph: Subgraph,
  id: number,
  pos: [number, number],
) {
  const host = createTestSubgraphNode(subgraph, { parentGraph: parent, id })
  parent.add(host)
  place(host, pos)
  return host
}

function setup(graph: LGraph = createTestRootGraph()) {
  const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
  const panel = document.createElement('div')
  panel.className = 'graph-canvas-panel'
  document.body.append(canvas.canvas, panel)
  useCanvasStore().canvas = canvas
  render(AgentEditsOverlay, {
    global: { plugins: [testI18n] },
  })
  const store = useAgentHighlightStore()
  store.isFollowing = true

  async function frame() {
    runCanvasFramePhase(canvas, 'present')
    await nextTick()
  }
  async function settleView() {
    await frame()
    await vi.advanceTimersByTimeAsync(200)
  }
  async function edit(...nodes: NodeLocatorId[]) {
    store.recordEdits({ agent, rootGraphId: toRootGraphId(graph.id), nodes })
    await nextTick()
  }
  async function finishTurn() {
    store.finishTurn()
    await vi.advanceTimersByTimeAsync(1000)
  }
  return { graph, canvas, store, frame, settleView, edit, finishTurn }
}

function at(id: number, subgraph: Subgraph | null = null): NodeLocatorId {
  return createNodeLocatorId(subgraph?.id ?? null, toNodeId(id))
}

function expectOutlineOn(canvas: LGraphCanvas, node: LGraphNode) {
  const [x, y, width, height] = node.boundingRect
  const { offset, scale } = canvas.ds
  expect(screen.getByTestId('agent-highlight-outline')).toHaveStyle({
    left: `${(x + offset[0]) * scale - 4}px`,
    top: `${(y + offset[1]) * scale - 4}px`,
    width: `${width * scale + 8}px`,
    height: `${height * scale + 8}px`,
  })
}

const banner = () => screen.queryByTestId('agent-edits-banner')
const outline = () => screen.queryByTestId('agent-highlight-outline')

describe('AgentEditsOverlay', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('shows nothing until an agent edits', async () => {
    const { graph, frame } = setup()
    addNode(graph, 1, [300, 300])
    await frame()

    expect(screen.queryByTestId('agent-edits-overlay')).toBeNull()
  })

  it('outlines and names each edited node in turn, with no banner while it is in view', async () => {
    const { graph, canvas, edit, settleView } = setup()
    const first = addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])

    await edit(at(1))
    expectOutlineOn(canvas, first)
    expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
      'Comfy Agent',
    )

    await vi.advanceTimersByTimeAsync(60_000)
    expectOutlineOn(canvas, first)
    await edit(at(2))
    await settleView()
    expectOutlineOn(canvas, second)
    expect(banner()).toBeNull()
  })

  it('swaps the outline for a summary of every edited node when the turn ends', async () => {
    const { graph, edit, finishTurn, frame } = setup()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])
    await edit(at(1))
    await edit(at(2))
    await edit(at(1))

    await finishTurn()
    expect(outline()).toBeNull()
    expect(banner()).toHaveTextContent('Comfy Agent edited 2 nodes')

    graph.remove(second)
    await frame()
    expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(banner()).toBeNull()
  })

  it('hides everything while no one follows the agent', async () => {
    const { graph, store, edit } = setup()
    addNode(graph, 1, [200, 300])
    await edit(at(1))

    store.isFollowing = false
    await nextTick()

    expect(outline()).toBeNull()
  })

  it('follows the canvas and drops the badge below half zoom', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))

    canvas.ds.scale = 0.5
    canvas.ds.offset = [40, 60]
    await frame()
    expectOutlineOn(canvas, node)
    expect(screen.getByTestId('agent-edit-badge')).toBeInTheDocument()

    canvas.ds.scale = 0.49
    await frame()
    expectOutlineOn(canvas, node)
    expect(screen.queryByTestId('agent-edit-badge')).toBeNull()
  })

  it('removes the outline when the highlighted node is deleted', async () => {
    const { graph, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))

    graph.remove(node)
    await frame()

    expect(outline()).toBeNull()
    expect(banner()).toBeNull()
  })

  it('waits for a new node to be drawn before marking it', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = new LGraphNode('Fresh')
    node.id = toNodeId(1)
    graph.add(node)
    await edit(at(1))
    expect(outline()).toBeNull()
    expect(banner()).toBeNull()

    place(node, [300, 300])
    await frame()
    expectOutlineOn(canvas, node)
  })

  it('shows nothing on another workflow whose nodes share the same ids', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    const other = createTestRootGraph()
    addNode(other, 1, [300, 300])
    await edit(at(1))

    canvas.setGraph(other)
    await frame()
    expect(outline()).toBeNull()

    canvas.setGraph(graph)
    await frame()
    expectOutlineOn(canvas, node)
  })

  describe('off-screen edits', () => {
    it('says so without moving the view, and stays until the turn ends', async () => {
      const { graph, canvas, edit, settleView, finishTurn } = setup()
      addNode(graph, 1, [3000, 300])
      const near = addNode(graph, 2, [300, 300])

      await edit(at(1))
      await settleView()
      expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')
      expect([...canvas.ds.offset]).toEqual([0, 0])

      await edit(at(2))
      await settleView()
      expectOutlineOn(canvas, near)
      expect(banner()).toBeInTheDocument()
      expect(banner()).not.toHaveTextContent('off screen')

      await finishTurn()
      expect(banner()).toHaveTextContent('Comfy Agent edited 2 nodes')
    })

    it('ignores a node the view only passes over', async () => {
      const { graph, canvas, edit, frame, settleView } = setup()
      addNode(graph, 1, [300, 300])
      await edit(at(1))
      await settleView()

      canvas.ds.offset = [-3000, 0]
      await frame()
      canvas.ds.offset = [0, 0]
      await settleView()

      expect(banner()).toBeNull()
    })

    it('views the latest node while working, then all of them, at 100% at most', async () => {
      const { graph, canvas, edit, settleView, finishTurn } = setup()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const animate = vi.spyOn(canvas, 'animateToBounds')
      addNode(graph, 1, [3000, 300])
      addNode(graph, 2, [6000, 300])
      await edit(at(1))
      await edit(at(2))
      await settleView()

      await user.click(screen.getByRole('button', { name: 'View' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(canvas.ds.scale).toBe(1)
      expect(canvas.ds.offset[0]).toBeCloseTo(-5600)

      await finishTurn()
      await user.click(screen.getByRole('button', { name: 'View' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(canvas.ds.scale).toBeLessThan(0.3)
      expect(animate).not.toHaveBeenCalled()
    })
  })

  describe('subgraphs', () => {
    function nestedWorkflow() {
      const root = createTestRootGraph()
      const outer = createTestSubgraph({ rootGraph: root })
      const inner = createTestSubgraph({ rootGraph: root })
      root.subgraphs.set(outer.id, outer)
      root.subgraphs.set(inner.id, inner)
      const outerHost = addSubgraphHost(root, outer, 10, [300, 300])
      const innerHost = addSubgraphHost(outer, inner, 20, [500, 200])
      const outerNode = addNode(outer, 21, [200, 500])
      const innerNode = addNode(inner, 30, [400, 400])
      return {
        root,
        outer,
        inner,
        outerHost,
        innerHost,
        outerNode,
        innerNode,
      }
    }

    it('outlines the subgraph node for an edit one level down', async () => {
      const { root, outer, outerHost } = nestedWorkflow()
      const { canvas, edit } = setup(root)

      await edit(at(21, outer))

      expectOutlineOn(canvas, outerHost)
      expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
        'Comfy Agent',
      )
    })

    it('outlines the outermost subgraph node for an edit in a nested subgraph', async () => {
      const { root, inner, outerHost } = nestedWorkflow()
      const { canvas, edit } = setup(root)

      await edit(at(30, inner))

      expectOutlineOn(canvas, outerHost)
    })

    it('moves to the right node at once while entering and leaving', async () => {
      const { root, outer, inner, outerHost, innerHost, innerNode } =
        nestedWorkflow()
      const { canvas, edit } = setup(root)
      await edit(at(30, inner))

      canvas.setGraph(outer)
      await nextTick()
      expectOutlineOn(canvas, innerHost)

      canvas.setGraph(inner)
      await nextTick()
      expectOutlineOn(canvas, innerNode)

      canvas.setGraph(outer)
      await nextTick()
      expectOutlineOn(canvas, innerHost)

      canvas.setGraph(root)
      await nextTick()
      expectOutlineOn(canvas, outerHost)
    })

    it('says the edit is outside the subgraph being viewed, and sums up there too', async () => {
      const { root, outer } = nestedWorkflow()
      addNode(root, 1, [300, 600])
      const { canvas, edit, settleView, finishTurn } = setup(root)
      canvas.setGraph(outer)
      await nextTick()

      await edit(at(1))
      await settleView()
      expect(outline()).toBeNull()
      expect(banner()).toHaveTextContent(
        'Comfy Agent is editing outside this subgraph',
      )

      await finishTurn()
      expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')
    })
  })
})
