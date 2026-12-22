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
import { useAgentEditHighlightStore } from '@/stores/agentEditHighlightStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@/utils/__tests__/canvasTestUtils'
import { testI18n } from '@/utils/__tests__/testI18n'

import AgentEditsOverlay from './AgentEditsOverlay.vue'

const VIEW = [0, 0, 1000, 800] as const
const agent = { name: 'Comfy Agent', icon: 'icon-[lucide--astroid]' }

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
  document.body.append(canvas.canvas)
  useCanvasStore().canvas = canvas
  const { unmount } = render(AgentEditsOverlay, {
    global: { plugins: [testI18n] },
  })
  const store = useAgentEditHighlightStore()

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
  return { graph, canvas, store, frame, settleView, edit, unmount }
}

function at(id: number, subgraph: Subgraph | null = null): NodeLocatorId {
  return createNodeLocatorId(subgraph?.id ?? null, toNodeId(id))
}

function expectRingOn(canvas: LGraphCanvas, node: LGraphNode) {
  const [x, y, width, height] = node.boundingRect
  const { offset, scale } = canvas.ds
  expect(screen.getByTestId('agent-edit-ring')).toHaveStyle({
    left: `${(x + offset[0]) * scale - 4}px`,
    top: `${(y + offset[1]) * scale - 4}px`,
    width: `${width * scale + 8}px`,
    height: `${height * scale + 8}px`,
  })
}

const pointer = () => screen.queryByTestId('agent-edit-pointer')
const ring = () => screen.queryByTestId('agent-edit-ring')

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

  it('rings and names the edited node, then clears two seconds after the last edit', async () => {
    const { graph, canvas, edit } = setup()
    const first = addNode(graph, 1, [200, 300])
    const second = addNode(graph, 2, [600, 300])

    await edit(at(1))
    expectRingOn(canvas, first)
    expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
      'Comfy Agent',
    )

    await vi.advanceTimersByTimeAsync(1500)
    await edit(at(2))
    expectRingOn(canvas, second)

    await vi.advanceTimersByTimeAsync(1900)
    expectRingOn(canvas, second)
    await vi.advanceTimersByTimeAsync(200)
    expect(ring()).toBeNull()
  })

  it('follows the canvas and drops the badge below half zoom', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))

    canvas.ds.scale = 0.5
    canvas.ds.offset = [40, 60]
    await frame()
    expectRingOn(canvas, node)
    expect(screen.getByTestId('agent-edit-badge')).toBeInTheDocument()

    canvas.ds.scale = 0.49
    await frame()
    expectRingOn(canvas, node)
    expect(screen.queryByTestId('agent-edit-badge')).toBeNull()
  })

  it('removes the ring when the highlighted node is deleted', async () => {
    const { graph, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    await edit(at(1))

    graph.remove(node)
    await frame()

    expect(ring()).toBeNull()
    expect(pointer()).toBeNull()
  })

  it('waits for a new node to be drawn before marking it', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = new LGraphNode('Fresh')
    node.id = toNodeId(1)
    graph.add(node)
    await edit(at(1))
    expect(ring()).toBeNull()
    expect(pointer()).toBeNull()

    place(node, [300, 300])
    await frame()
    expectRingOn(canvas, node)
  })

  it('shows nothing on another workflow whose nodes share the same ids', async () => {
    const { graph, canvas, edit, frame } = setup()
    const node = addNode(graph, 1, [300, 300])
    const other = createTestRootGraph()
    addNode(other, 1, [300, 300])
    await edit(at(1))

    canvas.setGraph(other)
    await frame()
    expect(ring()).toBeNull()

    canvas.setGraph(graph)
    await frame()
    expectRingOn(canvas, node)
  })

  describe('off-screen edits', () => {
    it('names one node, counts more, and never moves the view itself', async () => {
      const { graph, canvas, edit, settleView } = setup()
      addNode(graph, 1, [3000, 300], 'KSampler')
      addNode(graph, 2, [300, 3000])

      await edit(at(1))
      expect(pointer()).toHaveTextContent('Comfy Agent edited KSampler')
      expect(pointer()).toHaveStyle({ left: '972px' })

      await edit(at(2), at(2))
      await settleView()
      expect(pointer()).toHaveTextContent('Comfy Agent edited 2 nodes')
      expect(pointer()).toHaveStyle({ top: '716px' })
      expect([...canvas.ds.offset]).toEqual([0, 0])
    })

    it('goes to the latest edit, then the one before', async () => {
      const { graph, canvas, edit, frame } = setup()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const first = addNode(graph, 1, [3000, 300], 'First')
      const latest = addNode(graph, 2, [3000, 3000], 'Latest')
      const goTo = vi.spyOn(canvas, 'animateToBounds')
      await edit(at(1))
      await edit(at(2))

      await user.click(screen.getByRole('button', { name: /2 nodes/ }))
      expect(goTo).toHaveBeenLastCalledWith(latest.boundingRect, {
        zoom: 0,
        viewport: VIEW,
      })
      await frame()
      await user.click(screen.getByRole('button', { name: /First/ }))
      expect(goTo).toHaveBeenLastCalledWith(first.boundingRect, {
        zoom: 0,
        viewport: VIEW,
      })
      await frame()
      expect(pointer()).toBeNull()
    })

    it('jumps without animating when animations are off', async () => {
      const { graph, canvas, edit } = setup()
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
      const animate = vi.spyOn(canvas, 'animateToBounds')
      addNode(graph, 1, [3000, 300])
      await edit(at(1))

      await user.click(screen.getByTestId('agent-edit-pointer'))

      expect(animate).not.toHaveBeenCalled()
      expect(canvas.ds.offset[0]).toBeLessThan(-2000)
    })

    it('forgets an edit once the view rests on it, but not while passing over', async () => {
      const { graph, canvas, edit, frame, settleView } = setup()
      addNode(graph, 1, [3000, 300])
      await edit(at(1))
      await settleView()

      canvas.ds.offset = [-2700, 0]
      await frame()
      expect(pointer()).toBeNull()
      canvas.ds.offset = [0, 0]
      await settleView()
      expect(pointer()).toBeInTheDocument()

      canvas.ds.offset = [-2700, 0]
      await settleView()
      canvas.ds.offset = [0, 0]
      await settleView()
      expect(pointer()).toBeNull()
    })
  })

  describe('subgraphs', () => {
    function nestedWorkflow() {
      const root = createTestRootGraph()
      const outer = createTestSubgraph({ rootGraph: root })
      const inner = createTestSubgraph({ rootGraph: root })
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

    it('rings the subgraph node for an edit one level down', async () => {
      const { root, outer, outerHost } = nestedWorkflow()
      const { canvas, edit } = setup(root)

      await edit(at(21, outer))

      expectRingOn(canvas, outerHost)
      expect(screen.getByTestId('agent-edit-badge')).toHaveTextContent(
        'Comfy Agent',
      )
    })

    it('rings the outermost subgraph node for an edit in a nested subgraph', async () => {
      const { root, inner, outerHost } = nestedWorkflow()
      const { canvas, edit } = setup(root)

      await edit(at(30, inner))

      expectRingOn(canvas, outerHost)
    })

    it('moves to the right node at once while entering and leaving', async () => {
      const { root, outer, inner, outerHost, innerHost, innerNode } =
        nestedWorkflow()
      const { canvas, edit } = setup(root)
      await edit(at(30, inner))

      canvas.setGraph(outer)
      await nextTick()
      expectRingOn(canvas, innerHost)

      canvas.setGraph(inner)
      await nextTick()
      expectRingOn(canvas, innerNode)

      canvas.setGraph(outer)
      await nextTick()
      expectRingOn(canvas, innerHost)

      canvas.setGraph(root)
      await nextTick()
      expectRingOn(canvas, outerHost)
    })

    it('counts several edits inside one off-screen subgraph as one node', async () => {
      const { root, outer, inner, outerHost } = nestedWorkflow()
      const { edit, frame } = setup(root)
      place(outerHost, [3000, 300])
      outerHost.title = 'Upscale'

      await edit(at(21, outer), at(30, inner))
      await frame()

      expect(pointer()).toHaveTextContent('Comfy Agent edited Upscale')
    })
  })
})
