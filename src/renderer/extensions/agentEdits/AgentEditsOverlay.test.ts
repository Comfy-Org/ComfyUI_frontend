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

function expectOutlinesOn(canvas: LGraphCanvas, ...nodes: LGraphNode[]) {
  const { offset, scale } = canvas.ds
  const outlines = screen.getAllByTestId('agent-highlight-outline')
  expect(outlines).toHaveLength(nodes.length)
  nodes.forEach((node, index) => {
    const [x, y, width, height] = node.boundingRect
    expect(outlines[index]).toHaveStyle({
      left: `${(x + offset[0]) * scale - 4}px`,
      top: `${(y + offset[1]) * scale - 4}px`,
      width: `${width * scale + 8}px`,
      height: `${height * scale + 8}px`,
    })
  })
}

function expectBadgeOn(canvas: LGraphCanvas, node: LGraphNode) {
  const [x, y] = node.boundingRect
  const { offset, scale } = canvas.ds
  expect(screen.getByTestId('agent-edit-badge')).toHaveStyle({
    left: `${(x + offset[0]) * scale - 4}px`,
    top: `${(y + offset[1]) * scale - 10}px`,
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

  it('outlines and names the edited node of each update in turn, with no banner while it is in view', async () => {
    const { graph, canvas, edit, settleView } = setup()
    const first = addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])

    await edit(at(1))
    expectOutlinesOn(canvas, first)
    expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
      'Comfy Agent',
    )

    await vi.advanceTimersByTimeAsync(60_000)
    expectOutlinesOn(canvas, first)
    await edit(at(2))
    await settleView()
    expectOutlinesOn(canvas, second)
    expect(banner()).toBeNull()
  })

  it('outlines every node of an update together, with one badge on the top-left node', async () => {
    const { graph, canvas, edit, settleView } = setup()
    const nodes = [1, 2, 3].map((id) => addNode(graph, id, [id * 220, 300]))

    await edit(at(1), at(2))
    await settleView()
    expectOutlinesOn(canvas, nodes[0], nodes[1])
    expectBadgeOn(canvas, nodes[0])
    expect(banner()).toBeNull()

    await edit(at(3))
    expectOutlinesOn(canvas, nodes[2])
    expectBadgeOn(canvas, nodes[2])
  })

  describe('badge', () => {
    it.for([
      { name: 'the nearest to the corner', second: [600, 250], order: [1, 2] },
      { name: 'the same one in any order', second: [600, 250], order: [2, 1] },
      { name: 'the lower id on a tie', second: [200, 300], order: [2, 1] },
    ] as const)('picks $name', async ({ second, order }) => {
      const { graph, canvas, edit } = setup()
      const first = addNode(graph, 1, [200, 300])
      addNode(graph, 2, [...second])

      await edit(...order.map((id) => at(id)))

      expectBadgeOn(canvas, first)
    })

    it('stays on its node while the view moves, then picks again once that node has left', async () => {
      const { graph, canvas, edit, frame, settleView } = setup()
      const left = addNode(graph, 1, [100, 500])
      const right = addNode(graph, 2, [500, 200])
      await edit(at(1), at(2))
      expectBadgeOn(canvas, left)

      canvas.ds.offset = [0, 200]
      await settleView()
      expectBadgeOn(canvas, left)
      canvas.ds.offset = [0, -100]
      await settleView()
      expectBadgeOn(canvas, left)

      canvas.ds.offset = [-400, 0]
      await frame()
      expect(screen.queryByTestId('agent-edit-badge')).toBeNull()
      await settleView()
      expectBadgeOn(canvas, right)

      canvas.ds.offset = [0, 0]
      await settleView()
      expectBadgeOn(canvas, right)
    })

    it('moves on when its node is deleted, or when a new update arrives', async () => {
      const { graph, canvas, edit, settleView } = setup()
      const nodes = [1, 2, 3].map((id) => addNode(graph, id, [id * 220, 300]))
      await edit(at(1), at(2), at(3))

      graph.remove(nodes[0])
      await settleView()
      expectBadgeOn(canvas, nodes[1])

      addNode(graph, 4, [100, 300])
      await edit(at(3), at(4))
      expectBadgeOn(canvas, graph.getNodeById(toNodeId(4))!)
    })

    it('waits until every new node is drawn before choosing', async () => {
      const { graph, canvas, edit, frame } = setup()
      addNode(graph, 1, [600, 300])
      const fresh = new LGraphNode('Fresh')
      fresh.id = toNodeId(2)
      graph.add(fresh)
      await edit(at(1), at(2))
      expect(screen.queryByTestId('agent-edit-badge')).toBeNull()

      place(fresh, [200, 300])
      await frame()
      expectBadgeOn(canvas, fresh)
    })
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
    expectOutlinesOn(canvas, node)
    expect(screen.getByTestId('agent-edit-badge')).toBeInTheDocument()

    canvas.ds.scale = 0.49
    await frame()
    expectOutlinesOn(canvas, node)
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
    expectOutlinesOn(canvas, node)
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
    expectOutlinesOn(canvas, node)
  })

  describe('off-screen edits', () => {
    it('puts the badge on a node in view and shows no banner when part of an update is off screen', async () => {
      const { graph, canvas, edit, settleView } = setup()
      const near = addNode(graph, 1, [300, 300])
      const far = addNode(graph, 2, [3000, 300])

      await edit(at(1), at(2))
      await settleView()

      expectOutlinesOn(canvas, near, far)
      expectBadgeOn(canvas, near)
      expect(banner()).toBeNull()

      canvas.ds.offset = [-2700, 0]
      await settleView()
      expectBadgeOn(canvas, far)
      expect(banner()).toBeNull()
    })

    it('views every node of the update being shown', async () => {
      const { graph, canvas, edit, settleView } = setup()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      addNode(graph, 1, [3000, 300])
      addNode(graph, 2, [6000, 300])
      await edit(at(1), at(2))
      await settleView()

      await user.click(screen.getByRole('button', { name: 'View' }))
      await settleView()

      expect(canvas.ds.scale).toBeLessThan(0.3)
      expect(banner()).not.toHaveTextContent('off screen')
    })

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
      expectOutlinesOn(canvas, near)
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

      expectOutlinesOn(canvas, outerHost)
      expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
        'Comfy Agent',
      )
    })

    it('outlines a subgraph node once for several edits inside it', async () => {
      const { root, outer, inner, outerHost } = nestedWorkflow()
      const loose = addNode(root, 1, [600, 600])
      const { canvas, edit } = setup(root)

      await edit(at(21, outer), at(1), at(30, inner))

      expectOutlinesOn(canvas, loose, outerHost)
      expectBadgeOn(canvas, outerHost)
    })

    it('shows no banner while part of the update is inside the open subgraph', async () => {
      const { root, outer, outerNode } = nestedWorkflow()
      addNode(root, 1, [300, 600])
      const { canvas, edit, settleView } = setup(root)
      canvas.setGraph(outer)
      await nextTick()

      await edit(at(21, outer), at(1))
      await settleView()

      expectOutlinesOn(canvas, outerNode)
      expectBadgeOn(canvas, outerNode)
      expect(banner()).toBeNull()
    })

    it('outlines the outermost subgraph node for an edit in a nested subgraph', async () => {
      const { root, inner, outerHost } = nestedWorkflow()
      const { canvas, edit } = setup(root)

      await edit(at(30, inner))

      expectOutlinesOn(canvas, outerHost)
    })

    it('moves to the right node at once while entering and leaving', async () => {
      const { root, outer, inner, outerHost, innerHost, innerNode } =
        nestedWorkflow()
      const { canvas, edit } = setup(root)
      await edit(at(30, inner))

      canvas.setGraph(outer)
      await nextTick()
      expectOutlinesOn(canvas, innerHost)

      canvas.setGraph(inner)
      await nextTick()
      expectOutlinesOn(canvas, innerNode)

      canvas.setGraph(outer)
      await nextTick()
      expectOutlinesOn(canvas, innerHost)

      canvas.setGraph(root)
      await nextTick()
      expectOutlinesOn(canvas, outerHost)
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
