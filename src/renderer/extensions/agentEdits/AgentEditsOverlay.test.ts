import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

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
const agent = {
  name: 'Comfy Agent',
  icon: 'icon-[lucide--astroid]',
  color: { cursor: 'white', label: 'black' },
}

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

function setup(
  graph: LGraph = createTestRootGraph(),
  { stubs }: { stubs?: Record<string, boolean> } = {},
) {
  const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
  const panel = document.createElement('div')
  panel.className = 'graph-canvas-panel'
  document.body.append(canvas.canvas, panel)
  useCanvasStore().canvas = canvas
  const updated = vi.fn()
  const { unmount } = render(AgentEditsOverlay, {
    global: {
      plugins: [testI18n],
      stubs,
      mixins: [
        defineComponent({
          updated() {
            updated(this.$options.__name)
          },
        }),
      ],
    },
  })
  const store = useAgentHighlightStore()
  store.openChat('chat-1')

  async function frame() {
    runCanvasFramePhase(canvas, 'present')
    await nextTick()
  }
  async function settleView() {
    await frame()
    await vi.advanceTimersByTimeAsync(200)
  }
  async function record(
    edits: { nodes: NodeLocatorId[]; removedNodes: NodeLocatorId[] },
    chatId = 'chat-1',
  ) {
    store.recordEdits({
      agent,
      chatId,
      rootGraphId: toRootGraphId(graph.id),
      ...edits,
    })
    await nextTick()
  }
  const edit = (...nodes: NodeLocatorId[]) =>
    record({ nodes, removedNodes: [] })
  const editInChat = (chatId: string, ...nodes: NodeLocatorId[]) =>
    record({ nodes, removedNodes: [] }, chatId)
  function startTurn() {
    const nodes = new Set(graph.nodes.map(({ id }) => at(Number(id))))
    const rootGraphId = toRootGraphId(graph.id)
    store.startTurn('chat-1', 'turn-1', {
      rootGraphId,
      readNodes: () => nodes,
    })
  }
  async function deleteNodes(...nodes: LGraphNode[]) {
    nodes.forEach((node) => graph.remove(node))
    const removedNodes = nodes.map(({ id }) => at(Number(id)))
    await record({ nodes: [], removedNodes })
  }
  async function arrive() {
    await vi.advanceTimersByTimeAsync(1500)
    await frame()
  }
  async function finishTurn() {
    store.finishTurn('chat-1')
    await vi.advanceTimersByTimeAsync(1000)
  }
  return {
    graph,
    canvas,
    panel,
    store,
    frame,
    settleView,
    edit,
    editInChat,
    startTurn,
    deleteNodes,
    arrive,
    finishTurn,
    updated,
    unmount,
  }
}

function at(id: number, subgraph: Subgraph | null = null): NodeLocatorId {
  return createNodeLocatorId(subgraph?.id ?? null, toNodeId(id))
}

function expectOutlinesOn(canvas: LGraphCanvas, ...nodes: LGraphNode[]) {
  const { offset } = canvas.ds
  const scale = canvas.ds.scale / outlineStretch()
  const outlines = screen.getAllByTestId('agent-highlight-outline')
  expect(outlines).toHaveLength(nodes.length)
  const layer = translationOf(screen.getByTestId('agent-highlight-outlines'))
  expect(layer.x).toBeCloseTo(offset[0] * canvas.ds.scale)
  expect(layer.y).toBeCloseTo(offset[1] * canvas.ds.scale)
  nodes.forEach((node, index) => {
    const [x, y, width, height] = node.boundingRect
    expect(outlines[index]).toHaveStyle({
      left: `${x * scale - 4}px`,
      top: `${y * scale - 4}px`,
      width: `${width * scale + 8}px`,
      height: `${height * scale + 8}px`,
    })
  })
}

function outlineStretch() {
  const { transform } = screen.getByTestId('agent-highlight-outlines').style
  return Number(transform.match(/scale\(([\d.]+)\)/)![1])
}

function translationOf(element: HTMLElement) {
  const [x, y] = element.style.transform.match(/-?[\d.]+/g)!.map(Number)
  return { x, y }
}

const banner = () => screen.queryByTestId('agent-edits-banner')
const announcement = () => screen.getByTestId('agent-edits-announcement')
const outline = () => screen.queryByTestId('agent-highlight-outline')
const outlineCount = () =>
  screen.queryAllByTestId('agent-highlight-outline').length

describe('AgentEditsOverlay', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
  })

  it('shows nothing until an agent edits', async () => {
    const { graph, frame } = setup()
    addNode(graph, 1, [300, 300])
    await frame()

    expect(screen.queryByTestId('agent-edits-overlay')).toBeNull()
  })

  it('outlines the edited node of each update in turn, with no banner while it is in view', async () => {
    const { graph, canvas, edit, settleView } = setup()
    const first = addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])

    await edit(at(1))
    expectOutlinesOn(canvas, first)

    await vi.advanceTimersByTimeAsync(60_000)
    expectOutlinesOn(canvas, first)
    await edit(at(2))
    await settleView()
    expectOutlinesOn(canvas, second)
    expect(banner()).toBeNull()
  })

  it('tells screen readers once that it is editing, then the summary', async () => {
    const { graph, edit, finishTurn } = setup()
    const status = screen.getByRole('status')
    addNode(graph, 1, [200, 300])
    addNode(graph, 2, [600, 300])
    expect(status).toBeEmptyDOMElement()
    const changes = vi.fn()
    new MutationObserver(changes).observe(status, {
      childList: true,
      characterData: true,
      subtree: true,
    })

    await edit(at(1))
    await edit(at(2))
    expect(banner()).toBeNull()
    expect(status).toHaveTextContent('Comfy Agent is editing the workflow')
    expect(changes).toHaveBeenCalledOnce()

    await finishTurn()
    expect(status).toHaveTextContent('Comfy Agent edited 2 nodes')
  })

  it('outlines every node of an update at once', async () => {
    const { graph, canvas, edit } = setup()
    const first = addNode(graph, 1, [220, 500])
    const second = addNode(graph, 2, [500, 220])

    await edit(at(1), at(2))

    expectOutlinesOn(canvas, first, second)
    expect(banner()).toBeNull()
  })

  it('shows nothing after an update that only deleted, then sums up the earlier edits', async () => {
    const { graph, canvas, edit, arrive, finishTurn } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))
    await arrive()
    expectOutlinesOn(canvas, node)

    await edit()
    await arrive()
    expect(outline()).toBeNull()
    expect(banner()).toBeNull()

    await finishTurn()
    expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')
  })

  it('shows only while the chat that made the edits is open', async () => {
    const { graph, canvas, store, edit, arrive, frame, finishTurn } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))
    await arrive()

    store.openChat('chat-2')
    await frame()
    expect(outline()).toBeNull()

    store.openChat('chat-1')
    await frame()
    expectOutlinesOn(canvas, node)

    store.openChat('chat-2')
    await finishTurn()
    expect(banner()).toBeNull()

    store.openChat('chat-1')
    await frame()
    expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')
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

  describe('after a turn that only deleted nodes', () => {
    it('sums up the deleted nodes, with Close but no View', async () => {
      const { graph, startTurn, deleteNodes, finishTurn } = setup()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const first = addNode(graph, 1, [200, 300])
      const second = addNode(graph, 2, [600, 300])
      startTurn()
      await deleteNodes(first)
      await deleteNodes(second)
      expect(banner()).toBeNull()

      await finishTurn()
      expect(banner()).toHaveTextContent('Comfy Agent removed 2 nodes')
      expect(announcement()).toHaveTextContent('Comfy Agent removed 2 nodes')
      expect(screen.queryByRole('button', { name: 'View' })).toBeNull()

      await user.click(screen.getByRole('button', { name: 'Close' }))
      expect(banner()).toBeNull()
    })

    it('does not count nodes that are back, until none are gone', async () => {
      const { graph, startTurn, deleteNodes, finishTurn, frame } = setup()
      const first = addNode(graph, 1, [200, 300])
      const second = addNode(graph, 2, [600, 300])
      startTurn()
      await deleteNodes(first, second)
      addNode(graph, 1, [200, 300])
      await finishTurn()
      expect(banner()).toHaveTextContent('Comfy Agent removed 1 node')

      addNode(graph, 2, [600, 300])
      await frame()
      expect(banner()).toBeNull()
    })

    it('shows only in the chat that deleted them', async () => {
      const { graph, store, startTurn, deleteNodes, finishTurn, frame } =
        setup()
      const node = addNode(graph, 1, [200, 300])
      startTurn()
      await deleteNodes(node)
      await finishTurn()

      store.openChat('chat-2')
      await frame()
      expect(banner()).toBeNull()

      store.openChat('chat-1')
      await frame()
      expect(banner()).toHaveTextContent('Comfy Agent removed 1 node')
    })
  })

  it('sums up only the edited nodes after a turn that also deleted some', async () => {
    const { graph, startTurn, edit, deleteNodes, finishTurn } = setup()
    addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])
    startTurn()
    await edit(at(1))
    await deleteNodes(second)

    await finishTurn()
    expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')
  })

  it('says a node was removed when the agent edited it first', async () => {
    const { graph, startTurn, edit, deleteNodes, finishTurn } = setup()
    const node = addNode(graph, 1, [200, 300])
    startTurn()
    await edit(at(1))
    await deleteNodes(node)

    await finishTurn()
    expect(banner()).toHaveTextContent('Comfy Agent removed 1 node')
  })

  it('leaves out a delete the user undid, until they redo it', async () => {
    const { graph, startTurn, edit, deleteNodes, frame, finishTurn } = setup()
    const node = addNode(graph, 1, [200, 300])
    startTurn()
    await edit(at(1))
    await deleteNodes(node)
    await finishTurn()

    const restored = addNode(graph, 1, [200, 300])
    await frame()
    expect(banner()).not.toBeInTheDocument()

    graph.remove(restored)
    await frame()
    expect(banner()).toHaveTextContent('Comfy Agent removed 1 node')
  })

  describe('announcing the summary', () => {
    async function setupSummary() {
      const context = setup()
      const nodes = [
        addNode(context.graph, 1, [200, 300]),
        addNode(context.graph, 2, [600, 300]),
      ]
      context.startTurn()
      await context.edit(at(1), at(2))
      await context.finishTurn()
      expect(announcement()).toHaveTextContent('Comfy Agent edited 2 nodes')
      const said = vi.fn()
      new MutationObserver(() => {
        const text = announcement().textContent.trim()
        if (text) said(text)
      }).observe(announcement(), {
        childList: true,
        characterData: true,
        subtree: true,
      })
      return { ...context, nodes, said }
    }

    it('stays quiet when the user returns to the workflow or the chat', async () => {
      const { graph, canvas, store, frame, said } = await setupSummary()

      canvas.setGraph(createTestRootGraph())
      await frame()
      expect(banner()).toBeNull()
      canvas.setGraph(graph)
      await frame()
      expect(banner()).toHaveTextContent('Comfy Agent edited 2 nodes')

      store.openChat('chat-2')
      await frame()
      store.openChat('chat-1')
      await frame()
      expect(banner()).toHaveTextContent('Comfy Agent edited 2 nodes')
      expect(said).not.toHaveBeenCalled()
    })

    it('stays quiet when the user deletes a counted node, while the banner counts on', async () => {
      const { graph, frame, nodes, said } = await setupSummary()

      graph.remove(nodes[0])
      await frame()

      expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')
      expect(said).not.toHaveBeenCalled()
    })

    it('says the new count when the agent edits more after it', async () => {
      const { graph, edit, finishTurn, said } = await setupSummary()
      addNode(graph, 3, [600, 500])

      await edit(at(3))
      await finishTurn()

      expect(said).toHaveBeenCalledExactlyOnceWith('Comfy Agent edited 3 nodes')
    })
  })

  it('stops following the canvas once it is gone', async () => {
    const { graph, canvas, edit, frame, unmount } = setup()
    addNode(graph, 1, [200, 300])
    await edit(at(1))
    const measured = vi.spyOn(canvas.ds, 'getViewportSize')
    await frame()
    expect(measured).toHaveBeenCalled()
    measured.mockClear()

    unmount()
    await frame()

    expect(measured).not.toHaveBeenCalled()
  })

  it('hides everything while no chat is open', async () => {
    const { graph, store, edit } = setup()
    addNode(graph, 1, [200, 300])
    await edit(at(1))

    store.openChat(null)
    await nextTick()

    expect(outline()).toBeNull()
  })

  it('follows the canvas at any zoom', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))

    canvas.ds.scale = 0.5
    canvas.ds.offset = [40, 60]
    await frame()
    expectOutlinesOn(canvas, node)

    canvas.ds.scale = 0.2
    canvas.ds.offset = [400, 600]
    await frame()
    expectOutlinesOn(canvas, node)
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

  describe('work per frame', () => {
    it('renders nothing while nothing moves', async () => {
      const { graph, canvas, edit, settleView, arrive, frame, updated } =
        setup()
      const node = addNode(graph, 1, [100, 100])
      await edit(at(1))
      await settleView()
      await arrive()
      updated.mockClear()

      await frame()
      await frame()
      expect(updated).not.toHaveBeenCalled()

      place(node, [150, 120])
      await frame()
      expect(updated).toHaveBeenCalled()
      expectOutlinesOn(canvas, node)
    })

    it('renders nothing while the summary is up', async () => {
      const { graph, edit, finishTurn, frame, updated } = setup()
      addNode(graph, 1, [100, 100])
      await edit(at(1))
      await finishTurn()
      await frame()
      updated.mockClear()

      await frame()
      await frame()

      expect(banner()).not.toBeNull()
      expect(updated).not.toHaveBeenCalled()
    })

    it('moves all outlines at once when the view moves, rendering none again', async () => {
      const { graph, canvas, edit, settleView, arrive, frame, updated } =
        setup()
      const nodes = [
        addNode(graph, 1, [100, 100]),
        addNode(graph, 2, [400, 100]),
      ]
      await edit(at(1), at(2))
      await settleView()
      await arrive()
      const before = screen
        .getAllByTestId('agent-highlight-outline')
        .map((element) => element.style.cssText)

      updated.mockClear()

      canvas.ds.offset = [-20, 35]
      await frame()

      expect(updated).toHaveBeenCalledWith('AgentNodeOutlines')
      expect(updated).not.toHaveBeenCalledWith('AgentNodeOutline')
      expectOutlinesOn(canvas, ...nodes)
      const after = screen
        .getAllByTestId('agent-highlight-outline')
        .map((element) => element.style.cssText)
      expect(after).toEqual(before)
    })

    it('stretches the outlines while zooming, then lays them out again', async () => {
      const { graph, canvas, edit, settleView, frame } = setup()
      const node = addNode(graph, 1, [100, 100])
      await edit(at(1))
      await settleView()
      const laidOut = outline()!.style.cssText

      canvas.ds.scale = 0.9
      await frame()
      expect(outline()!.style.cssText).toBe(laidOut)
      expect(outlineStretch()).toBeCloseTo(0.9)

      canvas.ds.scale = 0.7
      await frame()
      expect(outlineStretch()).toBe(1)
      expectOutlinesOn(canvas, node)

      canvas.ds.scale = 0.75
      await frame()
      expect(outlineStretch()).toBeCloseTo(0.75 / 0.7)
      await settleView()
      expect(outlineStretch()).toBe(1)
      expectOutlinesOn(canvas, node)
    })

    it('outlines only nodes on the canvas, even barely, and others once the view reaches them', async () => {
      const { graph, canvas, edit, settleView, frame } = setup()
      const near = addNode(graph, 1, [100, 100])
      const barely = addNode(graph, 2, [790, 100])
      const far = addNode(graph, 3, [3000, 100])

      await edit(at(1), at(2), at(3))
      await settleView()
      expectOutlinesOn(canvas, near, barely)

      canvas.ds.offset = [-2300, 0]
      await frame()
      expectOutlinesOn(canvas, near, barely, far)

      await settleView()
      expectOutlinesOn(canvas, far)
    })
  })

  describe('off-screen edits', () => {
    it('outlines nodes in view and shows no banner when part of an update is off screen', async () => {
      const { graph, canvas, edit, settleView, arrive } = setup()
      const near = addNode(graph, 1, [300, 300])
      const far = addNode(graph, 2, [3000, 300])

      await edit(at(1), at(2))
      await settleView()

      expectOutlinesOn(canvas, near)
      expect(banner()).toBeNull()

      canvas.ds.offset = [-2700, 0]
      await settleView()
      await arrive()
      expectOutlinesOn(canvas, far)
      expect(banner()).toBeNull()
    })

    it('views every node of the update being shown', async () => {
      const { graph, canvas, edit, settleView } = setup()
      vi.spyOn(canvas.ds, 'getViewportSize').mockReturnValue([1000, 800])
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      addNode(graph, 1, [3000, 300])
      addNode(graph, 2, [6000, 300])
      await edit(at(1), at(2))
      await settleView()

      await user.click(screen.getByRole('button', { name: 'View' }))
      await settleView()

      expect(canvas.ds.scale).toBeLessThan(0.3)
      expect(outlineCount()).toBe(2)
      await settleView()
      await vi.advanceTimersByTimeAsync(1000)
      expect(banner()).toBeNull()
    })

    it('says so without moving the view, until the edits are back in view', async () => {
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
      expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')
      await vi.advanceTimersByTimeAsync(1000)
      expect(banner()).toBeNull()

      await finishTurn()
      expect(banner()).toHaveTextContent('Comfy Agent edited 2 nodes')
    })

    async function setupOffScreen() {
      const context = setup()
      addNode(context.graph, 1, [3000, 300])
      addNode(context.graph, 2, [300, 300])
      await context.edit(at(1))
      await context.settleView()
      expect(banner()).toHaveTextContent('off screen')
      return context
    }

    it('keeps the banner for a second after the edits are back in view', async () => {
      const { canvas, frame } = await setupOffScreen()

      canvas.ds.offset = [-2700, 0]
      await frame()
      await vi.advanceTimersByTimeAsync(950)
      expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')

      await vi.advanceTimersByTimeAsync(100)
      expect(banner()).toBeNull()
      expect(outline()).toBeInTheDocument()
    })

    it('keeps the same banner up when the edits leave again within that second', async () => {
      const { edit, frame, settleView } = await setupOffScreen()
      const shown = banner()

      await edit(at(2))
      await vi.advanceTimersByTimeAsync(700)
      await edit(at(1))
      await settleView()
      await vi.advanceTimersByTimeAsync(5000)
      await frame()
      expect(banner()).toBe(shown)

      await edit(at(2))
      await vi.advanceTimersByTimeAsync(900)
      expect(banner()).toBe(shown)
      await vi.advanceTimersByTimeAsync(200)
      expect(banner()).toBeNull()
    })

    it('shows the banner again for a later edit off screen in the same turn', async () => {
      const { edit, settleView } = await setupOffScreen()
      await edit(at(2))
      await vi.advanceTimersByTimeAsync(1100)
      expect(banner()).toBeNull()

      await edit(at(1))
      await settleView()
      expect(banner()).toHaveTextContent('off screen')
    })

    it.for([
      { name: 'while the edits are off screen', offsetX: 0 },
      { name: 'just after they are back in view', offsetX: -2700 },
    ])('turns the banner into the summary $name', async ({ offsetX }) => {
      const { canvas, store, frame } = await setupOffScreen()
      const shown = banner()
      store.finishTurn('chat-1')
      await vi.advanceTimersByTimeAsync(500)
      canvas.ds.offset = [offsetX, 0]
      await frame()

      await vi.advanceTimersByTimeAsync(499)
      expect(banner()).toHaveTextContent('off screen')
      await vi.advanceTimersByTimeAsync(1)
      expect(banner()).toBe(shown)
      expect(banner()).toHaveTextContent('Comfy Agent edited 1 node')

      await vi.advanceTimersByTimeAsync(5000)
      expect(banner()).toBeInTheDocument()
    })

    it('goes away at once when the only edited node is deleted', async () => {
      const { graph, frame } = await setupOffScreen()

      graph.remove(graph.getNodeById(toNodeId(1))!)
      await frame()

      expect(banner()).toBeNull()
    })

    it('views the edits that are left after an update that only deleted', async () => {
      const { graph, canvas, edit, deleteNodes, settleView } =
        await setupOffScreen()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const left = graph.getNodeById(toNodeId(1))!
      const deleted = addNode(graph, 3, [6000, 300])
      await edit(at(3))
      await deleteNodes(deleted)

      await user.click(screen.getByRole('button', { name: 'View' }))
      await settleView()

      const [x, , width] = left.boundingRect
      const center = (x + width / 2 + canvas.ds.offset[0]) * canvas.ds.scale
      expect(center).toBeCloseTo(VIEW[2] / 2)
    })

    it('does not bring back a dismissed summary', async () => {
      const { finishTurn, settleView } = await setupOffScreen()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await finishTurn()
      await user.click(screen.getByRole('button', { name: 'Close' }))

      await settleView()
      await vi.advanceTimersByTimeAsync(5000)
      expect(banner()).toBeNull()
    })

    it('shows the banner while updates keep arriving off screen', async () => {
      const { graph, edit, settleView } = setup()
      addNode(graph, 1, [300, 300])
      addNode(graph, 2, [3000, 300])
      await edit(at(1))
      await settleView()

      await edit(at(2))
      await vi.advanceTimersByTimeAsync(100)
      await edit(at(2))
      await vi.advanceTimersByTimeAsync(100)
      await edit(at(2))
      expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')
    })

    it('announces a repeated message once, then the summary', async () => {
      const { edit, settleView, finishTurn } = await setupOffScreen()
      const changes = vi.fn()
      new MutationObserver(changes).observe(announcement(), {
        childList: true,
        characterData: true,
        subtree: true,
      })
      expect(announcement()).toHaveTextContent('off screen')

      await edit(at(2))
      await vi.advanceTimersByTimeAsync(1100)
      await edit(at(1))
      await settleView()
      expect(banner()).toBeInTheDocument()
      expect(changes).not.toHaveBeenCalled()

      await finishTurn()
      expect(changes).toHaveBeenCalledOnce()
      expect(announcement()).toHaveTextContent('Comfy Agent edited 2 nodes')
    })

    it('drops the banner at once in a chat whose own edit is in view', async () => {
      const { canvas, graph, store, editInChat, frame } = await setupOffScreen()
      await editInChat('chat-2', at(2))

      store.openChat('chat-2')
      await frame()

      expectOutlinesOn(canvas, graph.getNodeById(toNodeId(2))!)
      expect(banner()).toBeNull()
      expect(announcement()).toHaveTextContent(
        'Comfy Agent is editing the workflow',
      )
    })

    it('views the edits above an open bottom panel, which ends the banner', async () => {
      const { graph, canvas, panel, settleView } = await setupOffScreen()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 1000, 400),
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const [, y, , height] = graph.getNodeById(toNodeId(1))!.boundingRect

      await user.click(screen.getByRole('button', { name: 'View' }))
      await settleView()

      const center = (y + height / 2 + canvas.ds.offset[1]) * canvas.ds.scale
      expect(center).toBeCloseTo(88 + (400 - 88 - 72) / 2)
      expect(canvas.ds.scale).toBeCloseTo(1)
      await vi.advanceTimersByTimeAsync(1100)
      expect(banner()).toBeNull()
    })

    it('views edits far apart above an open bottom panel inside the banner insets', async () => {
      const { graph, canvas, panel, edit, settleView } = setup()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const top = addNode(graph, 1, [3000, 0])
      const bottom = addNode(graph, 2, [3000, 1500])
      await edit(at(1), at(2))
      await settleView()
      expect(banner()).toHaveTextContent('off screen')
      vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 1000, 400),
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      await user.click(screen.getByRole('button', { name: 'View' }))
      await settleView()

      const centers = [top, bottom].map(({ boundingRect: [, y, , height] }) => {
        return (y + height / 2 + canvas.ds.offset[1]) * canvas.ds.scale
      })
      expect(Math.min(...centers)).toBeGreaterThanOrEqual(88)
      expect(Math.max(...centers)).toBeLessThanOrEqual(400 - 72)
      await vi.advanceTimersByTimeAsync(1100)
      expect(banner()).toBeNull()
    })

    it('views a node that has not been drawn yet where it is', async () => {
      const { graph, canvas, edit, finishTurn } = setup()
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      addNode(graph, 1, [3000, 300])
      const undrawn = new LGraphNode('Fresh')
      undrawn.id = toNodeId(2)
      graph.add(undrawn)
      undrawn.setPos(3300, 300)
      await edit(at(1), at(2))
      await finishTurn()

      await user.click(screen.getByRole('button', { name: 'View' }))
      await vi.advanceTimersByTimeAsync(0)

      expect(canvas.ds.scale).toBe(1)
      expect(canvas.ds.offset[0]).toBeLessThan(-2000)
    })

    it('hands keyboard focus to the canvas when only View goes away', async () => {
      const { graph, canvas, startTurn, edit, deleteNodes, frame, finishTurn } =
        setup()
      const edited = addNode(graph, 1, [300, 300])
      const deleted = addNode(graph, 2, [600, 300])
      canvas.canvas.tabIndex = 0
      startTurn()
      await edit(at(1))
      await deleteNodes(deleted)
      await finishTurn()
      screen.getByRole('button', { name: 'View' }).focus()

      graph.remove(edited)
      await frame()

      expect(banner()).toHaveTextContent('Comfy Agent removed 1 node')
      expect(canvas.canvas).toHaveFocus()
    })

    it('fades a dismissed summary out', async () => {
      const { graph, edit, finishTurn } = setup(undefined, {
        stubs: { transition: false },
      })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      addNode(graph, 1, [300, 300])
      await edit(at(1))
      await finishTurn()

      await user.click(screen.getByRole('button', { name: 'Close' }))

      expect(screen.getByTestId('agent-edits-banner-row')).toHaveClass(
        'transition-opacity',
      )
    })

    it('lets clicks beside the banner through to the canvas', async () => {
      await setupOffScreen()

      expect(screen.getByTestId('agent-edits-banner-row')).toHaveClass(
        'pointer-events-none',
      )
      expect(banner()).toHaveClass('pointer-events-auto')
    })

    it('hands keyboard focus to the canvas when its banner closes', async () => {
      const { canvas, finishTurn } = await setupOffScreen()
      canvas.canvas.tabIndex = 0
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await finishTurn()
      screen.getByRole('button', { name: 'Close' }).focus()

      await user.keyboard('{Enter}')

      expect(banner()).toBeNull()
      expect(canvas.canvas).toHaveFocus()
    })

    it('leaves keyboard focus elsewhere alone when its banner closes', async () => {
      const { edit } = await setupOffScreen()
      const field = document.createElement('input')
      document.body.append(field)
      field.focus()

      await edit(at(2))
      await vi.advanceTimersByTimeAsync(1100)

      expect(banner()).toBeNull()
      expect(field).toHaveFocus()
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

    describe('when the user moves the edits out of view', () => {
      async function setupPannedAway() {
        const context = setup()
        addNode(context.graph, 1, [300, 300])
        addNode(context.graph, 2, [-3000, 300])
        await context.edit(at(1))
        await context.settleView()
        context.canvas.ds.offset = [-3000, 0]
        await context.frame()
        return context
      }

      it('waits half a second before saying so', async () => {
        const { frame } = await setupPannedAway()

        await vi.advanceTimersByTimeAsync(450)
        await frame()
        expect(banner()).toBeNull()

        await vi.advanceTimersByTimeAsync(100)
        expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')
      })

      it('says nothing when they are back by then', async () => {
        const { canvas, frame } = await setupPannedAway()
        await vi.advanceTimersByTimeAsync(400)
        canvas.ds.offset = [0, 0]
        await frame()

        await vi.advanceTimersByTimeAsync(2000)
        await frame()
        expect(banner()).toBeNull()
      })

      it('says nothing when they are back just as the wait ends', async () => {
        const { canvas } = await setupPannedAway()
        await vi.advanceTimersByTimeAsync(499)
        canvas.ds.offset = [0, 0]

        await vi.advanceTimersByTimeAsync(1)

        expect(banner()).toBeNull()
      })

      it('says so at once when a new edit lands out of view meanwhile', async () => {
        const { edit, settleView } = await setupPannedAway()

        await edit(at(2))
        await settleView()
        expect(banner()).toHaveTextContent('Comfy Agent is editing off screen')
      })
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
    })

    it('outlines a subgraph node once for several edits inside it', async () => {
      const { root, outer, inner, outerHost } = nestedWorkflow()
      const loose = addNode(root, 1, [600, 600])
      const { canvas, edit } = setup(root)

      await edit(at(21, outer), at(1), at(30, inner))

      expectOutlinesOn(canvas, loose, outerHost)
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

    describe('when the user switches graphs while the agent works', () => {
      async function setupViewing(
        pickGraph: (workflow: ReturnType<typeof nestedWorkflow>) => LGraph,
        editPos: [number, number] = [300, 600],
      ) {
        const workflow = nestedWorkflow()
        addNode(workflow.root, 1, editPos)
        const context = setup(workflow.root)
        async function open(graph: LGraph) {
          context.canvas.setGraph(graph)
          await nextTick()
        }
        await open(pickGraph(workflow))
        await context.settleView()
        return { ...workflow, ...context, open }
      }

      it('drops the banner at once on leaving the subgraph for the edit', async () => {
        const { root, edit, settleView, open } = await setupViewing(
          ({ outer }) => outer,
        )
        await edit(at(1))
        await settleView()
        expect(banner()).toHaveTextContent('outside this subgraph')

        await open(root)
        expect(banner()).toBeNull()
        expect(outline()).toBeInTheDocument()
      })

      it('drops the banner at once on entering the subgraph with the edit', async () => {
        const { outer, outerHost, edit, settleView, open } = await setupViewing(
          ({ root }) => root,
        )
        place(outerHost, [3000, 300])
        await edit(at(21, outer))
        await settleView()
        expect(banner()).toHaveTextContent('off screen')

        await open(outer)
        expect(banner()).toBeNull()
        expect(outline()).toBeInTheDocument()
      })

      it('changes the wording of the same banner while the edit stays out of view', async () => {
        const { root, outer, edit, settleView, open } = await setupViewing(
          ({ root }) => root,
          [3000, 300],
        )
        await edit(at(1))
        await settleView()
        const shown = banner()
        expect(shown).toHaveTextContent('off screen')

        await open(outer)
        expect(banner()).toBe(shown)
        expect(shown).toHaveTextContent('outside this subgraph')

        await open(root)
        expect(banner()).toBe(shown)
        await settleView()
        expect(banner()).toBe(shown)
        expect(shown).toHaveTextContent('off screen')
      })

      it('drops the banner as soon as the restored view shows the edit', async () => {
        const { root, canvas, edit, settleView, open } = await setupViewing(
          ({ outer }) => outer,
          [3000, 300],
        )
        await edit(at(1))
        await settleView()

        await open(root)
        await vi.advanceTimersByTimeAsync(50)
        canvas.ds.offset = [-2700, 0]
        await settleView()
        expect(banner()).toBeNull()
        expect(outline()).toBeInTheDocument()
      })

      it('says so without the scrolling delay when the edit is off screen in the graph opened', async () => {
        const { outer, outerNode, edit, settleView, open } = await setupViewing(
          ({ root }) => root,
        )
        place(outerNode, [3000, 300])
        await edit(at(21, outer))
        await settleView()
        expect(banner()).toBeNull()

        await open(outer)
        await settleView()
        expect(banner()).toHaveTextContent('off screen')
      })
    })

    it('announces each message once per turn while the user moves between graphs', async () => {
      const { root, outer } = nestedWorkflow()
      addNode(root, 1, [3000, 300])
      const { canvas, store, edit, settleView, finishTurn } = setup(root)
      async function open(graph: LGraph) {
        canvas.setGraph(graph)
        await nextTick()
        await settleView()
      }
      store.startTurn('chat-1', 'turn-1', null)
      await edit(at(1))
      await settleView()
      expect(announcement()).toHaveTextContent('off screen')
      await open(outer)
      expect(announcement()).toHaveTextContent('outside this subgraph')

      const changes = vi.fn()
      new MutationObserver(changes).observe(announcement(), {
        childList: true,
        characterData: true,
        subtree: true,
      })
      await open(root)
      expect(banner()).toHaveTextContent('off screen')
      await open(outer)
      expect(banner()).toHaveTextContent('outside this subgraph')
      expect(changes).not.toHaveBeenCalled()

      await finishTurn()
      expect(announcement()).toHaveTextContent('Comfy Agent edited 1 node')

      store.startTurn('chat-1', 'turn-2', null)
      await edit(at(1))
      await settleView()
      expect(announcement()).toHaveTextContent('outside this subgraph')
    })

    it('shows no banner on the main canvas for a subgraph with no node there', async () => {
      const { root, outer } = nestedWorkflow()
      const unplaced = createTestSubgraph({ rootGraph: root })
      root.subgraphs.set(unplaced.id, unplaced)
      addNode(unplaced, 40, [300, 300])
      const { canvas, edit, settleView } = setup(root)

      await edit(at(40, unplaced))
      await settleView()
      expect(banner()).toBeNull()
      expect(outline()).toBeNull()

      canvas.setGraph(outer)
      await nextTick()
      await settleView()
      expect(banner()).toHaveTextContent('outside this subgraph')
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
