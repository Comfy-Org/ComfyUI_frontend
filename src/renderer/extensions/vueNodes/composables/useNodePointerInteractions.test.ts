import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import { nextTick, ref } from 'vue'

import { useNodePointerInteractions } from '@/renderer/extensions/vueNodes/composables/useNodePointerInteractions'
import { useNodeEventHandlers } from '@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { NodeLayout } from '@/renderer/core/layout/types'
import { useAgentNodeSelectionStore } from '@/stores/agentNodeSelectionStore'
import { useNodeDrag } from '@/renderer/extensions/vueNodes/layout/useNodeDrag'
import { createNodeState } from '@/utils/__tests__/litegraphTestUtils'

const forwardEventToCanvasMock = vi.fn()

// Mock the dependencies
vi.mock<unknown>(
  import('@/renderer/core/canvas/useCanvasInteractions'),
  () => ({
    useCanvasInteractions: () => ({
      forwardEventToCanvas: forwardEventToCanvasMock,
      shouldHandleNodePointerEvents: ref(true)
    })
  })
)

vi.mock(import('@/renderer/extensions/vueNodes/layout/useNodeDrag'), () => {
  const startDrag = vi.fn()
  const handleDrag = vi.fn()
  const endDrag = vi.fn()
  return {
    useNodeDrag: () => ({
      startDrag,
      handleDrag,
      endDrag
    })
  }
})

vi.mock<unknown>(
  import('@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'),
  () => {
    const handleNodeSelect = vi.fn()
    const deselectNode = vi.fn()
    const selectNodes = vi.fn()
    const toggleNodeSelectionAfterPointerUp = vi.fn()
    const ensureNodeSelectedForShiftDrag = vi.fn()

    return {
      useNodeEventHandlers: () => ({
        handleNodeSelect,
        deselectNode,
        selectNodes,
        toggleNodeSelectionAfterPointerUp,
        ensureNodeSelectedForShiftDrag
      })
    }
  }
)

const mockData = vi.hoisted(() => {
  const fakeNodeLayout = {
    id: 'test-node-123',
    position: { x: 0, y: 0 },
    size: { width: 100, height: 100 },
    zIndex: 1,
    visible: true,
    bounds: {
      x: 0,
      y: 0,
      width: 100,
      height: 100
    }
  }
  return { fakeNodeLayout }
})

vi.mock<unknown>(import('@/renderer/core/layout/store/layoutStore'), () => {
  const isDraggingVueNodes = ref(false)
  const isResizingVueNodes = ref(false)
  const fakeNodeLayoutRef = ref(mockData.fakeNodeLayout)
  const getNodeLayoutRef = vi.fn(() => fakeNodeLayoutRef)
  return {
    layoutStore: {
      isDraggingVueNodes,
      isResizingVueNodes,
      getNodeLayoutRef
    }
  }
})

const testNodeId = fromAny<NodeLayout, unknown>(mockData.fakeNodeLayout).id
const testNodeState = createNodeState({ id: testNodeId })

const createPointerEvent = (
  eventType: string,
  overrides: Partial<PointerEventInit> = {}
): PointerEvent => {
  return new PointerEvent(eventType, {
    pointerId: 1,
    button: 0,
    clientX: 100,
    clientY: 100,
    ...overrides
  })
}

const createMouseEvent = (
  eventType: string,
  overrides: Partial<MouseEventInit> = {}
): MouseEvent => {
  return new MouseEvent(eventType, {
    button: 2, // Right click
    clientX: 100,
    clientY: 100,
    ...overrides
  })
}

describe('useNodePointerInteractions', () => {
  it('forwards root hover events to the current host node', () => {
    const canvas = fromPartial<LGraphCanvas>({
      graph_mouse: [0, 0],
      adjustMouseEvent: (event: PointerEvent) => {
        Object.assign(event, { canvasX: 80, canvasY: 90 })
      }
    })
    useCanvasStore().canvas = canvas
    const firstEnter = vi.fn()
    const firstLeave = vi.fn()
    const secondEnter = vi.fn()
    const secondLeave = vi.fn()
    let host = new LGraphNode('first')
    host.pos = [10, 20]
    host.onMouseEnter = firstEnter
    host.onMouseLeave = firstLeave
    const { pointerHandlers } = useNodePointerInteractions(
      testNodeState,
      () => host
    )
    const enterEvent = createPointerEvent('pointerenter')

    pointerHandlers.onPointerenter(enterEvent)
    expect(firstEnter).toHaveBeenCalledWith(
      expect.objectContaining({ canvasX: 80, canvasY: 90 })
    )

    host = new LGraphNode('second')
    host.pos = [30, 40]
    host.onMouseEnter = secondEnter
    host.onMouseLeave = secondLeave
    const leaveEvent = createPointerEvent('pointerleave')
    pointerHandlers.onPointerenter(createPointerEvent('pointerenter'))
    pointerHandlers.onPointerleave(leaveEvent)

    expect(secondEnter).toHaveBeenCalledOnce()
    expect(secondLeave).toHaveBeenCalledWith(
      expect.objectContaining({ canvasX: 80, canvasY: 90 })
    )
    expect(firstLeave).not.toHaveBeenCalled()
  })

  it('ignores hover events when the host or callback is missing', () => {
    const { pointerHandlers } = useNodePointerInteractions(
      testNodeState,
      () => undefined
    )

    expect(() =>
      pointerHandlers.onPointerenter(createPointerEvent('pointerenter'))
    ).not.toThrow()
    const callbacklessHost = new LGraphNode('callbackless')
    expect(() =>
      useNodePointerInteractions(
        testNodeState,
        callbacklessHost
      ).pointerHandlers.onPointerleave(createPointerEvent('pointerleave'))
    ).not.toThrow()
  })

  it('should only start drag on left-click', async () => {
    const { handleNodeSelect } = useNodeEventHandlers()
    const { startDrag } = useNodeDrag()

    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    // Right-click should not trigger selection
    const rightClickEvent = createPointerEvent('pointerdown', { button: 2 })
    pointerHandlers.onPointerdown(rightClickEvent)

    expect(handleNodeSelect).not.toHaveBeenCalled()

    // Left-click should trigger selection on pointer down
    const leftClickEvent = createPointerEvent('pointerdown', { button: 0 })
    pointerHandlers.onPointerdown(leftClickEvent)

    expect(startDrag).toHaveBeenCalledWith(leftClickEvent, testNodeId)
  })

  it('should handle drag termination via cancel and context menu', async () => {
    const { handleNodeSelect } = useNodeEventHandlers()

    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    // Test pointer cancel - selection happens on pointer down
    pointerHandlers.onPointerdown(
      createPointerEvent('pointerdown', { clientX: 100, clientY: 100 })
    )

    // Simulate drag by moving pointer beyond threshold
    pointerHandlers.onPointermove(
      createPointerEvent('pointermove', {
        clientX: 110,
        clientY: 110,
        buttons: 1
      })
    )

    expect(handleNodeSelect).toHaveBeenCalledTimes(1)

    pointerHandlers.onPointercancel(createPointerEvent('pointercancel'))

    // Selection should have been called on pointer down only
    expect(handleNodeSelect).toHaveBeenCalledTimes(1)

    vi.mocked(handleNodeSelect).mockClear()

    // Test context menu during drag prevents default
    pointerHandlers.onPointerdown(
      createPointerEvent('pointerdown', { clientX: 100, clientY: 100 })
    )
    // Simulate drag by moving pointer beyond threshold
    pointerHandlers.onPointermove(
      createPointerEvent('pointermove', {
        clientX: 110,
        clientY: 110,
        buttons: 1
      })
    )

    const contextMenuEvent = createMouseEvent('contextmenu')
    const preventDefaultSpy = vi.spyOn(contextMenuEvent, 'preventDefault')

    pointerHandlers.onContextmenu(contextMenuEvent)

    expect(preventDefaultSpy).toHaveBeenCalled()
  })

  it('should integrate with layout store dragging state', async () => {
    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    // Pointer down alone shouldn't set dragging state
    pointerHandlers.onPointerdown(
      createPointerEvent('pointerdown', { clientX: 100, clientY: 100 })
    )
    expect(layoutStore.isDraggingVueNodes.value).toBe(false)

    // Move pointer beyond threshold to start drag
    pointerHandlers.onPointermove(
      createPointerEvent('pointermove', {
        clientX: 110,
        clientY: 110,
        buttons: 1
      })
    )
    await nextTick()
    expect(layoutStore.isDraggingVueNodes.value).toBe(true)

    // End drag
    pointerHandlers.onPointercancel(createPointerEvent('pointercancel'))
    await nextTick()
    expect(layoutStore.isDraggingVueNodes.value).toBe(false)
  })

  it('should select node immediately when drag starts', async () => {
    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    // Pointer down should select node immediately
    const downEvent = createPointerEvent('pointerdown', {
      clientX: 100,
      clientY: 100
    })
    pointerHandlers.onPointerdown(downEvent)
    const { handleNodeSelect } = useNodeEventHandlers()

    // Dragging state should NOT be active yet
    expect(layoutStore.isDraggingVueNodes.value).toBe(false)

    const pointerMove = createPointerEvent('pointermove', {
      clientX: 150,
      clientY: 150,
      buttons: 1
    })
    // Move the pointer beyond threshold (start dragging)
    pointerHandlers.onPointermove(pointerMove)

    // Now dragging state should be active
    expect(layoutStore.isDraggingVueNodes.value).toBe(true)

    // Selection should happen on pointer down (before move)
    expect(handleNodeSelect).toHaveBeenCalledWith(pointerMove, testNodeId)
    expect(handleNodeSelect).toHaveBeenCalledTimes(1)

    // End drag
    pointerHandlers.onPointerup(
      createPointerEvent('pointerup', { clientX: 150, clientY: 150 })
    )

    // Selection should still only have been called once
    expect(handleNodeSelect).toHaveBeenCalledTimes(1)
  })

  it('should not start drag on shift+move when pointerdown was stopped by a child', async () => {
    const { handleNodeSelect } = useNodeEventHandlers()
    const { startDrag } = useNodeDrag()

    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    pointerHandlers.onPointermove(
      createPointerEvent('pointermove', {
        shiftKey: true,
        buttons: 1,
        clientX: 200,
        clientY: 200
      })
    )

    await nextTick()
    expect(layoutStore.isDraggingVueNodes.value).toBe(false)
    expect(startDrag).not.toHaveBeenCalled()
    expect(handleNodeSelect).not.toHaveBeenCalled()
  })

  it('on ctrl+click: calls toggleNodeSelectionAfterPointerUp on pointer up (not pointer down)', async () => {
    const { pointerHandlers } = useNodePointerInteractions(testNodeState)
    const { toggleNodeSelectionAfterPointerUp } = useNodeEventHandlers()

    // Pointer down with ctrl
    const downEvent = createPointerEvent('pointerdown', {
      ctrlKey: true,
      clientX: 100,
      clientY: 100
    })
    pointerHandlers.onPointerdown(downEvent)

    // On pointer down: toggle handler should NOT be called yet
    expect(toggleNodeSelectionAfterPointerUp).not.toHaveBeenCalled()

    // Pointer up with ctrl (no drag - same position)
    const upEvent = createPointerEvent('pointerup', {
      ctrlKey: true,
      clientX: 100,
      clientY: 100
    })
    pointerHandlers.onPointerup(upEvent)

    // On pointer up: toggle handler IS called with correct params
    expect(toggleNodeSelectionAfterPointerUp).toHaveBeenCalledWith(
      testNodeId,
      true
    )
  })

  it('toggles without dragging or clearing selection in node selection mode', () => {
    const { handleNodeSelect, toggleNodeSelectionAfterPointerUp } =
      useNodeEventHandlers()
    const { startDrag } = useNodeDrag()
    useAgentNodeSelectionStore().isActive = true
    const { pointerHandlers } = useNodePointerInteractions(testNodeState)

    pointerHandlers.onPointerdown(
      createPointerEvent('pointerdown', { clientX: 100, clientY: 100 })
    )
    pointerHandlers.onPointermove(
      createPointerEvent('pointermove', {
        clientX: 150,
        clientY: 150,
        buttons: 1
      })
    )

    expect(startDrag).not.toHaveBeenCalled()
    expect(handleNodeSelect).not.toHaveBeenCalled()
    expect(layoutStore.isDraggingVueNodes.value).toBe(false)

    pointerHandlers.onPointerup(
      createPointerEvent('pointerup', { clientX: 150, clientY: 150 })
    )

    expect(toggleNodeSelectionAfterPointerUp).toHaveBeenCalledWith(
      testNodeId,
      true
    )
  })
})
