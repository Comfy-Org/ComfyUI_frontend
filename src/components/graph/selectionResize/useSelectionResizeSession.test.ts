import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { fromPartial } from '@total-typescript/shoehorn'
import { noop } from 'es-toolkit'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { effectScope, markRaw } from 'vue'
import type { EffectScope } from 'vue'

import type {
  LGraph,
  LGraphCanvas,
  Positionable,
} from '@/lib/litegraph/src/litegraph'
import {
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { createTestSubgraphData } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { notifyLayoutChanges } from '@/renderer/core/canvas/litegraph/notifyLayoutChanges'
import { bindMountedNodeSize } from '@/renderer/core/layout/store/mountedNodeSizes'
import type { NodeResizeContract } from '@/renderer/core/layout/store/mountedNodeSizes'
import { app } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'

import {
  resizableSelection,
  useSelectionResizeSession,
} from './useSelectionResizeSession'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/scripts/api'))

function canvasSelecting(
  graph: LGraph,
  items: Positionable[],
  mode: { read_only?: boolean; selectOnly?: boolean } = {},
) {
  return fromPartial<LGraphCanvas>({
    graph,
    selectedItems: new Set(items),
    read_only: false,
    selectOnly: false,
    ...mode,
    setDirty: vi.fn(),
    deselect: vi.fn(),
  })
}

describe('selection resize session', () => {
  let graph: LGraph
  let a: LGraphNode
  let b: LGraphNode
  let canvas: LGraphCanvas
  let tracker: ChangeTracker
  let scope: EffectScope
  let session: ReturnType<typeof useSelectionResizeSession>

  const startBounds = [
    [0, 0, 200, 100],
    [230, 0, 150, 100],
  ]
  const bounds = () => [a, b].map((node) => [...node.pos, ...node.size])
  const expectBounds = (expected: number[][]) =>
    expect(bounds()).toEqual(
      expected.map((box) => box.map((value) => expect.closeTo(value, 6))),
    )
  const undoSizes = () =>
    tracker.undoQueue.map((state) => state.nodes.map((node) => node.size))

  function mountAsVueNodes(
    contractOf: (node: LGraphNode) => NodeResizeContract | undefined,
  ) {
    LiteGraph.vueNodesMode = true
    const bindings = [a, b].map((node) =>
      bindMountedNodeSize(graph, node.id, noop, () => contractOf(node)),
    )
    onTestFinished(() => {
      LiteGraph.vueNodesMode = false
      bindings.forEach((binding) => binding.dispose())
    })
  }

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
    canvas = canvasSelecting(graph, [a, b])
    useCanvasStore().canvas = canvas
    const workflow = fromPartial<
      ConstructorParameters<typeof ChangeTracker>[0]
    >({ path: '/test/selection-resize.json', graph })
    tracker = markRaw(
      new ChangeTracker(workflow, zComfyWorkflow.parse(graph.serialize())),
    )
    useWorkflowStore().activeWorkflow = fromPartial({ changeTracker: tracker })
    tracker.captureCanvasState()
    tracker.undoQueue.length = 0
    scope = effectScope()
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
      [270, 0, 180, 100],
    ])
    expect(undoSizes()).toEqual([
      [
        [200, 100],
        [150, 100],
      ],
    ])
    expect(tracker.activeState.nodes.map((node) => node.pos)).toEqual([
      [0, 0],
      [270, 0],
    ])
  })

  it('anchors the side opposite the dragged handle', () => {
    session.start({ x: 'start' })
    session.preview({ x: -70, y: 0 })
    session.commit()

    expectBounds([
      [-70, 0, 240, 100],
      [200, 0, 180, 100],
    ])
  })

  it('grows the node bodies from the bottom handle', () => {
    session.start({ y: 'end' })
    session.preview({ x: 0, y: 26 })
    session.commit()

    expectBounds([
      [0, 0, 200, 126],
      [230, 0, 150, 126],
    ])
  })

  it('stops each node at its computed minimum size', () => {
    a.computeSize = () => [150, 60]
    b.computeSize = () => [100, 60]
    session.start({ x: 'end', y: 'end' })
    session.preview({ x: -500, y: -500 })
    session.commit()

    expectBounds([
      [0, 0, 150, 60],
      [180, 0, 100, 60],
    ])
  })

  it('keeps the padding a node adds to its bounds out of its stored size', () => {
    a.onBounding = (out) => {
      out[2] += 20
    }
    a.updateArea()
    session.start({ x: 'end' })
    session.preview({ x: 74, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 244, 100],
      [274, 0, 180, 100],
    ])
  })

  it('runs the onResize of a node it resizes during the drag', async () => {
    onTestFinished(notifyLayoutChanges(canvas))
    const onResize = vi.fn()
    a.onResize = onResize
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })

    await vi.waitFor(() => expect(onResize).toHaveBeenCalledWith(a.size))
  })

  it('keeps the stored height of mounted Vue nodes whose drawn height does not change', () => {
    mountAsVueNodes((node) => ({
      minAt: () => ({ width: 50, height: node.boundingRect[3] }),
      requestedSize: ({ width, height }) => ({ width, height: height - 12 }),
    }))

    session.start({ x: 'end', y: 'end' })
    session.preview({ x: 70, y: -40 })
    session.commit()

    expectBounds([
      [0, 0, 240, 100],
      [270, 0, 180, 100],
    ])
  })

  it('stores the height a mounted Vue node requests for its new drawn height', () => {
    mountAsVueNodes(() => ({
      minAt: () => ({ width: 50, height: 50 }),
      requestedSize: ({ width, height }) => ({ width, height: height - 12 }),
    }))

    session.start({ y: 'end' })
    session.preview({ x: 0, y: 40 })
    session.commit()

    expectBounds([
      [0, 0, 200, 158],
      [230, 0, 150, 158],
    ])
  })

  it('moves a node that cannot be resized and gives its share to the others', () => {
    b.resizable = false
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 270, 100],
      [300, 0, 150, 100],
    ])
  })

  it('moves a collapsed node without resizing it', () => {
    b.collapse()
    const collapsedSize = [...b.size]
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    session.commit()

    expect([...a.size]).toEqual([270, 100])
    expect([...b.pos]).toEqual([300, 0])
    expect([...b.size]).toEqual(collapsedSize)
  })

  it('moves a node whose minimum size is not a number without resizing it', () => {
    a.computeSize = () => [NaN, 60]
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 200, 100],
      [230, 0, 220, 100],
    ])
  })

  it('restores every node and records nothing when cancelled', () => {
    session.start({ x: 'end', y: 'end' })
    session.preview({ x: 70, y: 50 })
    session.cancel()
    tracker.captureCanvasState()

    expectBounds(startBounds)
    expect(tracker.undoQueue).toEqual([])
    expect(session.isResizing.value).toBe(false)
  })

  it('records later edits after a cancelled drag', () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    session.cancel()
    a.pos = [5, 5]
    tracker.captureCanvasState()

    expect(tracker.undoQueue).toHaveLength(1)
  })

  it('cancels the drag when the user undoes during it', async () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    await tracker.undo()

    expect(session.isResizing.value).toBe(false)
    expectBounds(startBounds)
  })

  it('keeps the first drag when a second starts before it ends', () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })

    expect(session.start({ x: 'start' })).toBe(false)
    session.preview({ x: 35, y: 0 })
    session.commit()

    expectBounds([
      [0, 0, 220, 100],
      [250, 0, 165, 100],
    ])
    expect(tracker.undoQueue).toHaveLength(1)
  })

  it.for<{ name: string; lock: () => void }>([
    { name: 'a selected node is pinned', lock: () => b.pin(true) },
    {
      name: 'the canvas turns read-only',
      lock: () => {
        canvas.read_only = true
      },
    },
  ])('cancels the drag on the next preview after $name', ({ lock }) => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    lock()
    session.preview({ x: 140, y: 0 })

    expect(session.isResizing.value).toBe(false)
    expectBounds(startBounds)
  })

  it('cancels when the canvas navigates to another graph', () => {
    const destination = graph.createSubgraph(createTestSubgraphData())
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    useCanvasStore().currentGraph = destination
    tracker.captureCanvasState()

    expectBounds(startBounds)
    expect(session.isResizing.value).toBe(false)
    expect(tracker.undoQueue).toEqual([])
  })

  it('cancels when its scope is disposed mid-drag', () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    scope.stop()

    expectBounds(startBounds)
  })

  it('keeps resizing the nodes that remain when one is removed mid-drag, and leaves its replacement alone', () => {
    session.start({ x: 'end' })
    session.preview({ x: 70, y: 0 })
    const id = b.id
    graph.remove(b)
    const replacement = new LGraphNode('Replacement')
    replacement.id = id
    graph.add(replacement)
    replacement.pos = [700, 100]
    replacement.setSize([90, 60])
    session.preview({ x: 140, y: 0 })

    expect([...replacement.pos, ...replacement.size]).toEqual([
      700, 100, 90, 60,
    ])
    expect([...a.size]).toEqual([expect.closeTo(280, 6), 100])
    session.cancel()
    expect([...a.pos, ...a.size]).toEqual([0, 0, 200, 100])
  })

  it.for<{ name: string; arrange: () => LGraphCanvas }>([
    {
      name: 'a selected node is pinned',
      arrange: () => {
        b.pin(true)
        return canvasSelecting(graph, [a, b])
      },
    },
    {
      name: 'the selection holds something other than nodes',
      arrange: () => canvasSelecting(graph, [a, b, new LGraphGroup('Group')]),
    },
    {
      name: 'only one node is selected',
      arrange: () => canvasSelecting(graph, [a]),
    },
    {
      name: 'no selected node can be resized',
      arrange: () => {
        a.resizable = false
        b.resizable = false
        return canvasSelecting(graph, [a, b])
      },
    },
    {
      name: 'no selected node is mounted as a resizable Vue node',
      arrange: () => {
        mountAsVueNodes(() => undefined)
        return canvasSelecting(graph, [a, b])
      },
    },
    {
      name: 'the canvas is read-only',
      arrange: () => canvasSelecting(graph, [a, b], { read_only: true }),
    },
    {
      name: 'the canvas only allows selecting',
      arrange: () => canvasSelecting(graph, [a, b], { selectOnly: true }),
    },
  ])('refuses to start when $name', ({ arrange }) => {
    const selecting = arrange()
    useCanvasStore().canvas = selecting

    expect(resizableSelection(selecting)).toBeUndefined()
    expect(session.start({ x: 'end' })).toBe(false)
  })
})
