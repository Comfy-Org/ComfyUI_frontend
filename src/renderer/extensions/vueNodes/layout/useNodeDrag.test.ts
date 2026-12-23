import type { NodeLayout } from '@comfyorg/graph-model/layout'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import type { useLayoutMutations } from '@comfyorg/graph-state/layout/layoutMutations'
import { layoutStore } from '@comfyorg/graph-state/layout/layoutStore'
import { LayoutSource } from '@comfyorg/graph-state/layout/types'
import { runCanvasFramePhase } from '@comfyorg/litegraph/canvas/canvasFrame'
import { AutoPanController } from '@comfyorg/litegraph/canvas/useAutoPan'
import { LGraph, LGraphGroup, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import type { EffectScope } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import { useShiftKeySync } from '@/renderer/extensions/vueNodes/composables/useShiftKeySync'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'

// TODO: Simplify test setup — use real layoutStore + createTestingPinia instead
// of manually mocking every dependency. See https://github.com/Comfy-Org/ComfyUI_frontend/issues/10765
const ROOT_GRAPH_ID = vi.hoisted<UUID>(() => 'root-graph')

const testState = vi.hoisted(() => {
  return {
    nodeLayouts: new Map<string, Pick<NodeLayout, 'position' | 'size'>>(),
    mutationFns: {
      moveNode: vi.fn(),
      batchMoveNodes:
        vi.fn<ReturnType<typeof useLayoutMutations>['batchMoveNodes']>(),
    },
    nodeSnap: {
      shouldSnap: vi.fn(() => false),
      applySnapToPosition: vi.fn((pos: { x: number; y: number }) => pos),
    },
    capturedOnPan: {
      current: null as ((dx: number, dy: number) => void) | null,
    },
    capturedAutoPanInstance: {
      current: null as {
        updatePointer: ReturnType<typeof vi.fn>
        start: ReturnType<typeof vi.fn>
        stop: ReturnType<typeof vi.fn>
      } | null,
    },
    mockDs: { offset: [0, 0] as [number, number], scale: 1 },
  }
})

vi.mock(import('@comfyorg/litegraph/canvas/useAutoPan'), () => ({
  AutoPanController: vi.fn(),
}))

vi.mock<unknown>(
  import('@comfyorg/graph-state/layout/layoutMutations'),
  () => ({
    useLayoutMutations: () => testState.mutationFns,
  }),
)

vi.mock(import('@comfyorg/graph-state/layout/layoutStore'))

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/composables/useNodeSnap'),
  () => ({
    useNodeSnap: () => testState.nodeSnap,
  }),
)

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useShiftKeySync'),
  async () => {
    const { shallowRef } = await import('vue')
    const shiftKeySync: ReturnType<typeof useShiftKeySync> = {
      trackShiftKey: vi.fn(() => () => {}),
      isShiftHeld: shallowRef(false),
    }
    return { useShiftKeySync: () => shiftKeySync }
  },
)

const { useNodeDrag } =
  await import('@/renderer/extensions/vueNodes/layout/useNodeDrag')

const node1 = toNodeId('1')
let dragScope: EffectScope

function createScopedDrag() {
  const drag = dragScope.run(useNodeDrag)
  assert.exists(drag)
  return drag
}

function pointerEvent(
  clientX: number,
  clientY: number,
  shiftKey = false,
): PointerEvent {
  return new PointerEvent('pointermove', {
    clientX,
    clientY,
    pointerId: 1,
    shiftKey,
  })
}

function advanceFrame() {
  vi.advanceTimersByTime(16)
  runCanvasFramePhase(useCanvasStore().getCanvas(), 'update')
}

beforeEach(() => {
  vi.mocked(layoutStore.getNodeLayout).mockImplementation(
    (_rootGraphId, nodeId) => {
      const layout = testState.nodeLayouts.get(nodeId)
      return layout ? fromPartial<NodeLayout>(layout) : null
    },
  )
  vi.mocked(AutoPanController).mockImplementation(function (opts) {
    const controller = {
      updatePointer: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }
    testState.capturedOnPan.current = opts.onPan
    testState.capturedAutoPanInstance.current = controller
    return fromPartial<AutoPanController>(controller)
  })
  Object.assign(useCanvasStore(), { selectedNodeIds: new Set() })
  setCanvasSelection([])
  testState.nodeLayouts.clear()
  testState.nodeSnap.shouldSnap.mockReturnValue(false)
  testState.nodeSnap.applySnapToPosition.mockImplementation(
    (pos: { x: number; y: number }) => pos,
  )
  testState.capturedOnPan.current = null
  testState.capturedAutoPanInstance.current = null
  testState.mockDs.offset = [0, 0]
  testState.mockDs.scale = 1
})

beforeEach(() => {
  Object.assign(useCanvasStore(), { rootGraphId: ROOT_GRAPH_ID })
  useCanvasStore().canvas = fromPartial({
    ds: testState.mockDs,
    auto_pan_speed: 10,
    setDirty: vi.fn(),
    canvas: document.createElement('canvas'),
  })
  const scope = effectScope()
  dragScope = scope
  return () => scope.stop()
})

describe('useNodeDrag', () => {
  it('batches multi-node drag updates into one mutation call per frame', () => {
    Object.assign(useCanvasStore(), {
      selectedNodeIds: new Set([node1, toNodeId('2')]),
    })
    testState.nodeLayouts.set('1', {
      position: { x: 100, y: 100 },
      size: { width: 200, height: 120 },
    })
    testState.nodeLayouts.set('2', {
      position: { x: 200, y: 180 },
      size: { width: 210, height: 130 },
    })

    const { startDrag, handleDrag } = createScopedDrag()

    startDrag(pointerEvent(10, 20), node1, false)
    handleDrag(pointerEvent(30, 40), node1)
    advanceFrame()

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledTimes(1)
    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledWith(
      ROOT_GRAPH_ID,
      [
        { nodeId: '1', position: { x: 120, y: 120 } },
        { nodeId: '2', position: { x: 220, y: 200 } },
      ],
    )
    expect(testState.mutationFns.moveNode).not.toHaveBeenCalled()
  })

  it('uses the latest pointer and canvas scale before camera presentation catches up', () => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })

    const transform = dragScope.run(useTransformState)
    assert.exists(transform)
    testState.mockDs.scale = 2
    expect(transform.camera.z).toBe(1)
    const { startDrag, handleDrag } = createScopedDrag()

    startDrag(pointerEvent(5, 10), node1, false)
    handleDrag(pointerEvent(25, 30), node1)
    handleDrag(pointerEvent(35, 43), node1)
    advanceFrame()

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledTimes(1)
    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledWith(
      ROOT_GRAPH_ID,
      [{ nodeId: '1', position: { x: 65, y: 96.5 } }],
    )
    expect(testState.mutationFns.moveNode).not.toHaveBeenCalled()
  })

  it('moves selected non-node items without moving selected LiteGraph nodes', () => {
    const selectedNode = new LGraphNode('selected')
    selectedNode.pos = [300, 400]
    const selectedGroup = new LGraphGroup('selected')
    selectedGroup.pos = [500, 600]
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    setCanvasSelection([selectedNode, selectedGroup])
    testState.nodeLayouts.set('1', {
      position: { x: 100, y: 100 },
      size: { width: 200, height: 120 },
    })

    const { startDrag, handleDrag } = createScopedDrag()

    startDrag(pointerEvent(10, 20), node1, false)
    handleDrag(pointerEvent(30, 50), node1)
    advanceFrame()

    expect([...selectedNode.pos]).toEqual([300, 400])
    expect([...selectedGroup.pos]).toEqual([520, 630])
  })

  it('flushes pending movement before snapping and leaves no pending move', () => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })
    testState.nodeSnap.shouldSnap.mockReturnValue(true)
    testState.nodeSnap.applySnapToPosition.mockImplementation(({ x, y }) => ({
      x: x + 5,
      y: y + 7,
    }))

    const { startDrag, handleDrag, endDrag } = createScopedDrag()
    testState.mutationFns.batchMoveNodes.mockImplementation(
      (_graphId, updates) => {
        for (const { nodeId, position } of updates) {
          const layout = testState.nodeLayouts.get(nodeId)
          if (layout) layout.position = position
        }
      },
    )

    startDrag(pointerEvent(5, 10), node1, false)
    handleDrag(pointerEvent(25, 30), node1)
    endDrag(pointerEvent(35, 50), node1)
    advanceFrame()

    expect(
      testState.mutationFns.batchMoveNodes,
    ).toHaveBeenCalledExactlyOnceWith(ROOT_GRAPH_ID, [
      { nodeId: '1', position: { x: 70, y: 100 } },
    ])
    expect(layoutStore.batchUpdateNodeBounds).toHaveBeenCalledTimes(1)
    expect(layoutStore.batchUpdateNodeBounds).toHaveBeenCalledWith(
      ROOT_GRAPH_ID,
      [
        {
          nodeId: '1',
          bounds: {
            x: 75,
            y: 107,
            width: 180,
            height: 110,
          },
        },
      ],
      { source: LayoutSource.Vue },
    )
  })

  it('cancelDrag drops the pending frame and auto-pan without moving nodes', () => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })
    testState.nodeSnap.shouldSnap.mockReturnValue(true)
    const { startDrag, handleDrag, cancelDrag } = createScopedDrag()
    startDrag(pointerEvent(5, 10), node1, false)
    handleDrag(pointerEvent(25, 30), node1)
    const onPan = testState.capturedOnPan.current

    cancelDrag()
    advanceFrame()
    onPan?.(5, 0)
    handleDrag(pointerEvent(45, 50), node1)

    expect(testState.capturedAutoPanInstance.current?.stop).toHaveBeenCalled()
    expect(testState.mutationFns.batchMoveNodes).not.toHaveBeenCalled()
    expect(layoutStore.batchUpdateNodeBounds).not.toHaveBeenCalled()
  })

  it.for([
    {
      clearedGraph: ROOT_GRAPH_ID,
      title: 'ends the drag when the root graph is cleared, as undo does',
      moves: 0,
    },
    {
      clearedGraph: 'unrelated-graph',
      title: 'keeps dragging when an unrelated graph is cleared',
      moves: 2,
    },
  ])('$title', ({ clearedGraph, moves }) => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })
    const { startDrag, handleDrag } = createScopedDrag()
    startDrag(pointerEvent(5, 10), node1, false)
    handleDrag(pointerEvent(25, 30), node1)

    const graph = new LGraph()
    graph.id = clearedGraph
    graph.clear()
    advanceFrame()
    handleDrag(pointerEvent(45, 50), node1)
    advanceFrame()

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledTimes(moves)
  })

  it('drops pending movement and stops auto-pan when its last consumer is disposed', () => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })
    const { startDrag, handleDrag } = createScopedDrag()
    startDrag(pointerEvent(5, 10), node1, false)
    handleDrag(pointerEvent(25, 30), node1)
    const autoPan = testState.capturedAutoPanInstance.current
    assert.exists(autoPan)

    dragScope.stop()
    advanceFrame()

    expect(testState.mutationFns.batchMoveNodes).not.toHaveBeenCalled()
    expect(autoPan.stop).toHaveBeenCalledOnce()
  })

  it('tracks the shift state the caller passes, not the press event', () => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 50, y: 80 },
      size: { width: 180, height: 110 },
    })
    const { startDrag } = createScopedDrag()

    startDrag(pointerEvent(5, 10, true), node1, false)

    expect(useShiftKeySync().trackShiftKey).toHaveBeenCalledExactlyOnceWith(
      false,
    )
  })
})

describe('useNodeDrag auto-pan', () => {
  beforeEach(() => {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    setCanvasSelection([])
    testState.nodeLayouts.clear()
    testState.nodeLayouts.set('1', {
      position: { x: 100, y: 200 },
      size: { width: 200, height: 100 },
    })
    testState.nodeLayouts.set('2', {
      position: { x: 300, y: 400 },
      size: { width: 200, height: 100 },
    })
    testState.nodeSnap.shouldSnap.mockReturnValue(false)
    testState.nodeSnap.applySnapToPosition.mockImplementation(
      (pos: { x: number; y: number }) => pos,
    )
    testState.capturedOnPan.current = null
    testState.capturedAutoPanInstance.current = null
    testState.mockDs.offset = [0, 0]
    testState.mockDs.scale = 1
  })

  it('moves node when auto-pan shifts the canvas offset', () => {
    const drag = createScopedDrag()
    drag.startDrag(pointerEvent(750, 300), node1, false)

    drag.handleDrag(pointerEvent(760, 300), node1)
    advanceFrame()

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenLastCalledWith(
      ROOT_GRAPH_ID,
      [{ nodeId: '1', position: { x: 110, y: 200 } }],
    )

    testState.mutationFns.batchMoveNodes.mockClear()

    testState.mockDs.offset[0] -= 5
    testState.capturedOnPan.current!(5, 0)

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledWith(
      ROOT_GRAPH_ID,
      [{ nodeId: '1', position: { x: 115, y: 200 } }],
    )
  })

  it('moves all selected nodes when auto-pan fires', () => {
    Object.assign(useCanvasStore(), {
      selectedNodeIds: new Set([node1, toNodeId('2')]),
    })
    const drag = createScopedDrag()

    drag.startDrag(pointerEvent(750, 300), node1, false)
    drag.handleDrag(pointerEvent(760, 300), node1)
    testState.mutationFns.batchMoveNodes.mockClear()

    testState.mockDs.offset[0] -= 5
    testState.capturedOnPan.current!(5, 0)

    expect(testState.mutationFns.batchMoveNodes).toHaveBeenCalledTimes(1)
    const calls = testState.mutationFns.batchMoveNodes.mock.calls[0][1]
    const nodeIds = calls.map((u: { nodeId: string }) => u.nodeId)
    expect(nodeIds).toContain('1')
    expect(nodeIds).toContain('2')
  })

  it('starts auto-pan on handleDrag', () => {
    const drag = createScopedDrag()
    drag.startDrag(pointerEvent(400, 300), node1, false)

    drag.handleDrag(pointerEvent(790, 300), node1)

    const autoPan = testState.capturedAutoPanInstance.current
    assert.exists(autoPan, 'Auto-pan controller was not created')
    expect(autoPan.start).toHaveBeenCalledTimes(1)
    expect(autoPan.updatePointer).toHaveBeenCalledWith(790, 300)
  })

  it('reuses auto-pan controller across handleDrag calls', () => {
    const drag = createScopedDrag()
    drag.startDrag(pointerEvent(400, 300), node1, false)

    drag.handleDrag(pointerEvent(790, 300), node1)
    const autoPan = testState.capturedAutoPanInstance.current
    assert.exists(autoPan, 'Auto-pan controller was not created')

    advanceFrame()
    drag.handleDrag(pointerEvent(795, 305), node1)

    expect(testState.capturedAutoPanInstance.current).toBe(autoPan)
    expect(autoPan.start).toHaveBeenCalledTimes(1)
    expect(autoPan.updatePointer).toHaveBeenLastCalledWith(795, 305)
  })

  it('does not start auto-pan before handleDrag', () => {
    const drag = createScopedDrag()

    drag.startDrag(pointerEvent(790, 300), node1, false)

    expect(testState.capturedAutoPanInstance.current).toBeNull()
  })

  it('stops auto-pan on endDrag', () => {
    const drag = createScopedDrag()
    drag.startDrag(pointerEvent(400, 300), node1, false)
    drag.handleDrag(pointerEvent(400, 300), node1)
    expect(testState.capturedAutoPanInstance.current).not.toBeNull()

    drag.endDrag(pointerEvent(400, 300), node1)

    expect(testState.capturedAutoPanInstance.current!.stop).toHaveBeenCalled()
  })

  it('does not move nodes if onPan fires after endDrag', () => {
    const drag = createScopedDrag()
    drag.startDrag(pointerEvent(400, 300), node1, false)
    drag.handleDrag(pointerEvent(400, 300), node1)
    const onPan = testState.capturedOnPan.current!

    drag.endDrag(pointerEvent(400, 300), node1)
    testState.mutationFns.batchMoveNodes.mockClear()

    onPan(5, 0)

    expect(testState.mutationFns.batchMoveNodes).not.toHaveBeenCalled()
  })
})

describe('useNodeDrag non-node positionables', () => {
  /**
   * Models just the Positionable contract the drag path uses. Real LGraphGroup
   * would be preferable; see the harness TODO at the top of this file.
   */
  function selectedGroupAt(x: number, y: number) {
    const pos: [number, number] = [x, y]
    const group = {
      pos,
      pinned: false,
      move(deltaX: number, deltaY: number) {
        if (group.pinned) return
        pos[0] += deltaX
        pos[1] += deltaY
      },
    }
    setCanvasSelection([fromPartial(group)])
    return group
  }

  function dragNodeBy(delta: number) {
    Object.assign(useCanvasStore(), { selectedNodeIds: new Set([node1]) })
    testState.nodeLayouts.set('1', {
      position: { x: 0, y: 0 },
      size: { width: 100, height: 50 },
    })

    const { startDrag, handleDrag } = createScopedDrag()
    startDrag(pointerEvent(0, 0), node1, false)
    handleDrag(pointerEvent(delta, delta), node1)
    advanceFrame()
  }

  it('leaves a pinned group where it is', () => {
    const group = selectedGroupAt(300, 400)
    group.pinned = true

    dragNodeBy(25)

    expect([...group.pos]).toEqual([300, 400])
  })

  it('carries non-node items along when auto-pan shifts the canvas', () => {
    const group = selectedGroupAt(300, 400)

    dragNodeBy(25)
    testState.capturedOnPan.current?.(10, 5)
    advanceFrame()

    expect([...group.pos]).toEqual([335, 430])
  })
})
