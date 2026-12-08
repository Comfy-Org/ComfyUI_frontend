import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { effectScope, markRaw, nextTick, ref } from 'vue'

import {
  resizableSelection,
  useSelectionResizeSession
} from './useSelectionResizeSession'
import type { SelectionHandle } from '@comfyorg/graph-model/arrange/selectionResize'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type {
  LGraph,
  LGraphCanvas,
  Positionable
} from '@/lib/litegraph/src/litegraph'
import {
  LGraphGroup,
  LGraphNode,
  LiteGraph
} from '@/lib/litegraph/src/litegraph'
import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { bindMountedNodeResize } from '@/renderer/extensions/vueNodes/interactions/resize/mountedNodeResize'
import { app } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'

vi.mock(import('@vueuse/router'), () => ({ useRouteHash: () => ref('') }))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

function canvasSelecting(
  graph: LGraph,
  items: Positionable[],
  mode: { read_only?: boolean; selectOnly?: boolean } = {}
) {
  return fromPartial<LGraphCanvas>({
    graph,
    selectedItems: new Set(items),
    read_only: false,
    selectOnly: false,
    ...mode,
    setDirty: vi.fn(),
    deselect: vi.fn()
  })
}

describe('selection resize session', () => {
  let graph: LGraph
  let a: LGraphNode
  let b: LGraphNode
  let tracker: ChangeTracker
  let session: ReturnType<typeof useSelectionResizeSession>

  const bounds = () => [a, b].map((node) => [...node.pos, ...node.size])
  const expectBounds = (expected: number[][]) =>
    expect(bounds()).toEqual(
      expected.map((box) => box.map((value) => expect.closeTo(value, 6)))
    )
  const undoSizes = () =>
    tracker.undoQueue.map((state) => state.nodes.map((node) => node.size))

  beforeEach(() => {
    graph = app.rootGraph
    a = new LGraphNode('A')
    b = new LGraphNode('B')
    graph.add(a)
    graph.add(b)
    a.pos = [0, 0]
    b.pos = [230, 0]
    a.setSize([200, 100])
    b.setSize([150, 100])
    app.canvas.graph = graph
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvasSelecting(graph, [a, b])
    canvasStore.currentGraph = graph
    const workflow = fromPartial<
      ConstructorParameters<typeof ChangeTracker>[0]
    >({ path: '/test/selection-resize.json', graph })
    tracker = markRaw(
      new ChangeTracker(workflow, zComfyWorkflow.parse(graph.serialize()))
    )
    useWorkflowStore().activeWorkflow = fromPartial({ changeTracker: tracker })
    tracker.captureCanvasState()
    tracker.undoQueue.length = 0
    useQueueSettingsStore().mode = 'instant-idle'
    app.ui.autoQueueEnabled = false
    const scope = effectScope()
    const scopedSession = scope.run(useSelectionResizeSession)
    assert.exists(scopedSession)
    session = scopedSession
    return () => scope.stop()
  })

  it('scales both nodes, keeps the gap between them and records one undo step', () => {
    session.start({ x: 'end' })
    session.preview({ x: 35, y: 0 })
    session.preview({ x: 70, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 240, 100],
      [270, 0, 180, 100]
    ])
    expect(undoSizes()).toEqual([
      [
        [200, 100],
        [150, 100]
      ]
    ])
    expect(tracker.activeState.nodes.map((node) => node.pos)).toEqual([
      [0, 0],
      [270, 0]
    ])
  })

  it('anchors the side opposite the dragged handle', () => {
    session.start({ x: 'start' })
    session.preview({ x: -70, y: 0 })
    session.commit()

    expectBounds([
      [-70, 0, 240, 100],
      [200, 0, 180, 100]
    ])
  })

  it.for<SelectionHandle>([{ x: 'end' }, { x: 'end', y: 'end' }])(
    'keeps the stored height of mounted Vue nodes whose drawn height does not change, dragging %o',
    (handle) => {
      LiteGraph.vueNodesMode = true
      const withdrawals = [a, b].map((node) =>
        bindMountedNodeResize(node.id, {
          minimumAt: () => ({ width: 50, height: node.boundingRect[3] }),
          requestedSize: ({ width, height }) => ({ width, height: height - 12 })
        })
      )
      onTestFinished(() => {
        LiteGraph.vueNodesMode = false
        withdrawals.forEach((withdraw) => withdraw())
      })

      session.start(handle)
      session.preview({ x: 70, y: -40 })
      session.commit()

      expectBounds([
        [0, 0, 240, 100],
        [270, 0, 180, 100]
      ])
    }
  )

  it('moves a node that cannot be resized and gives its share to the others', () => {
    b.resizable = false
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 270, 100],
      [300, 0, 150, 100]
    ])
  })

  it('restores every node and records nothing when cancelled', () => {
    session.start({ x: 'end', y: 'end' })
    session.preview({ x: 70, y: 50 })
    session.cancel()
    tracker.captureCanvasState()

    expectBounds([
      [0, 0, 200, 100],
      [230, 0, 150, 100]
    ])
    expect(tracker.undoQueue).toEqual([])
    expect(session.isResizing.value).toBe(false)
  })

  it('cancels when the canvas navigates to another graph', async () => {
    const destination = graph.createSubgraph(createTestSubgraphData())
    tracker.captureCanvasState()
    tracker.undoQueue.length = 0
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    useCanvasStore().currentGraph = destination
    await nextTick()
    tracker.captureCanvasState()

    expectBounds([
      [0, 0, 200, 100],
      [230, 0, 150, 100]
    ])
    expect(session.isResizing.value).toBe(false)
    expect(tracker.undoQueue).toEqual([])
  })

  it('leaves a replacement node alone when the resized node was removed mid-drag', () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    const id = b.id
    graph.remove(b)
    const replacement = new LGraphNode('Replacement')
    replacement.id = id
    graph.add(replacement)
    replacement.pos = [700, 100]
    replacement.setSize([90, 60])
    session.cancel()

    expect([...replacement.pos, ...replacement.size]).toEqual([
      700, 100, 90, 60
    ])
  })

  it.for<{ name: string; arrange: () => LGraphCanvas }>([
    {
      name: 'a selected node is pinned',
      arrange: () => {
        b.pin(true)
        return canvasSelecting(graph, [a, b])
      }
    },
    {
      name: 'the selection holds something other than nodes',
      arrange: () => canvasSelecting(graph, [a, b, new LGraphGroup('Group')])
    },
    {
      name: 'only one node is selected',
      arrange: () => canvasSelecting(graph, [a])
    },
    {
      name: 'no selected node can be resized',
      arrange: () => {
        a.resizable = false
        b.resizable = false
        return canvasSelecting(graph, [a, b])
      }
    },
    {
      name: 'the canvas is read-only',
      arrange: () => canvasSelecting(graph, [a, b], { read_only: true })
    },
    {
      name: 'the canvas only allows selecting',
      arrange: () => canvasSelecting(graph, [a, b], { selectOnly: true })
    }
  ])('refuses to start when $name', ({ arrange }) => {
    const canvas = arrange()
    useCanvasStore().canvas = canvas

    expect(resizableSelection(canvas)).toBeUndefined()
    expect(session.start({ x: 'end' })).toBe(false)
    expect(session.isResizing.value).toBe(false)
  })
})
