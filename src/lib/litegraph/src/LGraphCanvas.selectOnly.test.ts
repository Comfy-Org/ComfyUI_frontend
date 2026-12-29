import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const CLONABLE_NODE_TYPE = 'test/clonable'

function createHarness() {
  const canvasElement = document.createElement('canvas')
  canvasElement.width = 800
  canvasElement.height = 600
  canvasElement.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  canvasElement.getBoundingClientRect = vi.fn().mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  })

  const graph = new LGraph()
  const canvas = new LGraphCanvas(canvasElement, graph, { skip_render: true })
  const firstNode = new LGraphNode('First Node')
  const secondNode = new LGraphNode('Second Node')
  firstNode.pos = [100, 100]
  firstNode.size = [150, 80]
  firstNode.updateArea()
  secondNode.pos = [400, 100]
  secondNode.size = [150, 80]
  secondNode.updateArea()
  graph.add(firstNode)
  graph.add(secondNode)
  canvas.visible_nodes = [firstNode, secondNode]

  return { canvas, graph, firstNode, secondNode }
}

function createRenderedLink(harness: ReturnType<typeof createHarness>) {
  const { canvas, firstNode, secondNode } = harness
  firstNode.addOutput('out', 'number')
  secondNode.addInput('in', 'number')
  const link = firstNode.connect(0, secondNode, 0)
  if (!link) throw new Error('link was not created')
  canvas.renderedPaths.add(link)
  vi.mocked(layoutStore.queryLinkSegmentAtPoint).mockReturnValue({
    linkId: link.id,
    rerouteId: null,
  })
  return link
}

describe('LGraphCanvas selectOnly', () => {
  beforeEach(() => {
    LiteGraph.vueNodesMode = false
    LiteGraph.middle_click_slot_add_default_node = false
    LiteGraph.alt_drag_do_clone_nodes = false
    LiteGraph.registerNodeType(CLONABLE_NODE_TYPE, LGraphNode)
  })

  it.for([
    { selectOnly: false, nodeCount: 4 },
    { selectOnly: true, nodeCount: 3 },
  ])(
    'alt-click with selectOnly=$selectOnly leaves $nodeCount nodes on the graph',
    ({ selectOnly, nodeCount }) => {
      const { canvas, graph } = createHarness()
      const clonable = LiteGraph.createNode(CLONABLE_NODE_TYPE)
      assert.exists(clonable, 'clonable node type is not registered')
      clonable.pos = [700, 100]
      graph.add(clonable)
      LiteGraph.alt_drag_do_clone_nodes = true
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](
        fromPartial<CanvasPointerEvent>({
          canvasX: 710,
          canvasY: 110,
          altKey: true,
        }),
        clonable,
      )

      expect(graph.nodes).toHaveLength(nodeCount)
    },
  )

  it('accumulates ordinary node clicks and toggles a clicked node off', () => {
    const { canvas, firstNode, secondNode } = createHarness()
    canvas.selectOnly = true

    canvas.processSelect(firstNode, undefined)
    canvas.processSelect(secondNode, undefined)

    expect([...canvas.selectedItems]).toEqual([firstNode, secondNode])

    canvas.processSelect(firstNode, undefined)

    expect([...canvas.selectedItems]).toEqual([secondNode])
    expect(firstNode.selected).toBe(false)
    expect(secondNode.selected).toBe(true)
  })

  it('preserves selected nodes when empty canvas space is clicked', () => {
    const { canvas, firstNode } = createHarness()
    canvas.selectOnly = true
    canvas.select(firstNode)

    canvas.processSelect(null, undefined)

    expect([...canvas.selectedItems]).toEqual([firstNode])
    expect(firstNode.selected).toBe(true)
  })

  it('does not select non-node canvas items', () => {
    const { canvas } = createHarness()
    const group = new LGraphGroup('Group')
    canvas.selectOnly = true

    canvas.select(group)

    expect(canvas.selectedItems.has(group)).toBe(false)
    expect(group.selected).toBeFalsy()
  })

  it('keeps collapse clicks as node selection clicks', () => {
    const { canvas, firstNode } = createHarness()
    const event = fromPartial<CanvasPointerEvent>({ canvasX: 110, canvasY: 80 })
    const collapseSpy = vi.spyOn(firstNode, 'collapse')
    canvas.selectOnly = true

    expect(firstNode.isPointInCollapse(event.canvasX, event.canvasY)).toBe(true)
    canvas['_processPrimaryButton'](event, firstNode)
    canvas.pointer.onClick?.(event)

    expect(collapseSpy).not.toHaveBeenCalled()
    expect([...canvas.selectedItems]).toEqual([firstNode])
  })

  it('does not open a context menu on right click', () => {
    const { canvas, firstNode } = createHarness()
    canvas.selectOnly = true

    canvas.processMouseDown(
      new MouseEvent('pointerdown', {
        button: 2,
        clientX: 150,
        clientY: 140,
      }),
    )

    expect(canvas.pointer.onClick).toBeUndefined()
    expect(firstNode.selected).toBeFalsy()
  })

  it('does not open a context menu on double click', () => {
    const { canvas, firstNode } = createHarness()
    const event = new MouseEvent('pointerdown', {
      button: 0,
      clientX: 150,
      clientY: 140,
    })
    Object.defineProperty(event, 'isPrimary', { value: true })
    canvas.pointer.isDown = true
    vi.spyOn(canvas.pointer, 'down').mockImplementation(() => {})
    canvas.selectOnly = true

    canvas.processMouseDown(event)

    expect(canvas.pointer.isDouble).toBe(true)
    expect(canvas.pointer.onClick).toBeUndefined()
    expect(firstNode.selected).toBeFalsy()
  })

  it('does not resize groups', () => {
    const { canvas, graph } = createHarness()
    const group = new LGraphGroup('Group')
    const event = fromPartial<CanvasPointerEvent>({
      canvasX: 399,
      canvasY: 399,
    })
    group._bounding.set([300, 300, 100, 100])
    graph.add(group)
    const resizeSpy = vi.spyOn(group, 'resize')
    canvas.selectOnly = true

    canvas['_processPrimaryButton'](event, undefined)
    canvas.pointer.onDrag?.(
      fromPartial<CanvasPointerEvent>({ canvasX: 450, canvasY: 450 }),
    )

    expect(resizeSpy).not.toHaveBeenCalled()
  })

  it('does not create default nodes from middle-clicked slots', () => {
    const { canvas, firstNode } = createHarness()
    firstNode.addOutput('output', 'number')
    const [canvasX, canvasY] = firstNode.getOutputPos(0)
    LiteGraph.middle_click_slot_add_default_node = true
    canvas.selectOnly = true

    canvas['_processMiddleButton'](
      fromPartial<CanvasPointerEvent>({ canvasX, canvasY }),
      firstNode,
    )

    expect(canvas.pointer.onClick).toBeUndefined()
  })

  it('selects nodes without starting a drag', () => {
    const { canvas, firstNode } = createHarness()
    const event = fromPartial<CanvasPointerEvent>({
      canvasX: 150,
      canvasY: 140,
    })
    canvas.allow_dragnodes = true
    canvas.selectOnly = true

    canvas['_processPrimaryButton'](event, firstNode)
    canvas.pointer.onDragStart?.(canvas.pointer)
    canvas.pointer.onClick?.(event)

    expect([...canvas.selectedItems]).toEqual([firstNode])
    expect(canvas.pointer.onDragStart).toBeUndefined()
    expect(canvas.isDragging).toBe(false)
  })

  it('does not start dragging groups', () => {
    const { canvas, graph } = createHarness()
    const group = new LGraphGroup('Group')
    group._bounding.set([300, 300, 100, 100])
    graph.add(group)
    canvas.selectOnly = true

    canvas['_processPrimaryButton'](
      fromPartial<CanvasPointerEvent>({ canvasX: 350, canvasY: 310 }),
      undefined,
    )
    canvas.pointer.onDragStart?.(canvas.pointer)

    expect(group.selected).toBeFalsy()
    expect(canvas.isDragging).toBe(false)
  })

  it('retains normal node dragging when disabled', () => {
    const { canvas, firstNode } = createHarness()
    canvas.allow_dragnodes = true

    canvas['_startDraggingItems'](firstNode, canvas.pointer, { sticky: true })

    expect(canvas.isDragging).toBe(true)
  })

  it('retains the normal replace-and-clear selection behavior when disabled', () => {
    const { canvas, firstNode, secondNode } = createHarness()
    const event = fromPartial<CanvasPointerEvent>({})

    canvas.processSelect(firstNode, event)
    canvas.processSelect(secondNode, event)

    expect([...canvas.selectedItems]).toEqual([secondNode])

    canvas.processSelect(null, event)

    expect(canvas.selectedItems.size).toBe(0)
  })

  it('supports deselecting through the deprecated selectNode API', () => {
    const { canvas, firstNode } = createHarness()
    canvas.selectNode(firstNode)

    canvas.selectNode(null)

    expect(canvas.selectedItems.size).toBe(0)
    expect(firstNode.selected).toBe(false)
  })

  it.for([
    { selectOnly: false, snaps: 1 },
    { selectOnly: true, snaps: 0 },
  ])(
    'ending a group title-bar drag with selectOnly=$selectOnly snaps the selected items $snaps times',
    ({ selectOnly, snaps }) => {
      const { canvas, graph } = createHarness()
      const group = new LGraphGroup('Group')
      group._bounding.set([300, 300, 100, 100])
      graph.add(group)
      const snapToGrid = vi.spyOn(graph, 'snapToGrid')
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](
        fromPartial<CanvasPointerEvent>({ canvasX: 350, canvasY: 310 }),
        undefined,
      )
      canvas.pointer.onDragEnd?.(
        fromPartial<CanvasPointerEvent>({ shiftKey: true }),
      )

      expect(snapToGrid).toHaveBeenCalledTimes(snaps)
    },
  )

  it.for([
    { selectOnly: false, reorders: 1 },
    { selectOnly: true, reorders: 0 },
  ])(
    'clicking a node with selectOnly=$selectOnly brings it to the front $reorders times',
    ({ selectOnly, reorders }) => {
      const { canvas, firstNode } = createHarness()
      const bringToFront = vi
        .spyOn(canvas, 'bringToFront')
        .mockImplementation(() => {})
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](
        fromPartial<CanvasPointerEvent>({ canvasX: 150, canvasY: 140 }),
        firstNode,
      )

      expect(bringToFront).toHaveBeenCalledTimes(reorders)
    },
  )

  it.for([
    { selectOnly: false, searchBoxes: 1 },
    { selectOnly: true, searchBoxes: 0 },
  ])(
    'double-clicking empty canvas with selectOnly=$selectOnly opens the node search $searchBoxes times',
    ({ selectOnly, searchBoxes }) => {
      const { canvas } = createHarness()
      const showSearchBox = vi
        .spyOn(canvas, 'showSearchBox')
        .mockReturnValue(document.createElement('div'))
      const event = fromPartial<CanvasPointerEvent>({
        canvasX: 700,
        canvasY: 500,
        preventDefault: vi.fn(),
      })
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](event, undefined)
      canvas.pointer.onDoubleClick?.(event)

      expect(showSearchBox).toHaveBeenCalledTimes(searchBoxes)
      expect(canvas.pointer.onClick).toBeDefined()
    },
  )

  it.for([
    { selectOnly: false, events: 1 },
    { selectOnly: true, events: 0 },
  ])(
    'double-clicking a group body with selectOnly=$selectOnly emits group-double-click $events times',
    ({ selectOnly, events }) => {
      const { canvas, graph } = createHarness()
      const group = new LGraphGroup('Group')
      group._bounding.set([300, 300, 100, 100])
      graph.add(group)
      const emitEvent = vi.spyOn(canvas, 'emitEvent')
      const event = fromPartial<CanvasPointerEvent>({
        canvasX: 350,
        canvasY: 360,
      })
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](event, undefined)
      canvas.pointer.onDoubleClick?.(event)

      expect(emitEvent).toHaveBeenCalledTimes(events)
    },
  )

  it.for([
    {
      selectOnly: false,
      modifiers: { shiftKey: true, altKey: false },
      linkDrags: 1,
      reroutes: 0,
    },
    {
      selectOnly: true,
      modifiers: { shiftKey: true, altKey: false },
      linkDrags: 0,
      reroutes: 0,
    },
    {
      selectOnly: false,
      modifiers: { shiftKey: false, altKey: true },
      linkDrags: 0,
      reroutes: 1,
    },
    {
      selectOnly: true,
      modifiers: { shiftKey: false, altKey: true },
      linkDrags: 0,
      reroutes: 0,
    },
  ])(
    'clicking a link with $modifiers and selectOnly=$selectOnly starts $linkDrags link drags and creates $reroutes reroutes',
    ({ selectOnly, modifiers, linkDrags, reroutes }) => {
      const harness = createHarness()
      const { canvas, graph } = harness
      createRenderedLink(harness)
      const dragFromLinkSegment = vi
        .spyOn(canvas.linkConnector, 'dragFromLinkSegment')
        .mockImplementation(() => {})
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](
        fromPartial<CanvasPointerEvent>({
          canvasX: 300,
          canvasY: 140,
          ...modifiers,
        }),
        undefined,
      )

      expect(dragFromLinkSegment).toHaveBeenCalledTimes(linkDrags)
      expect(graph.reroutes.size).toBe(reroutes)
    },
  )

  it.for([
    { selectOnly: false, linkDrags: 1 },
    { selectOnly: true, linkDrags: 0 },
  ])(
    'shift-clicking a reroute with selectOnly=$selectOnly starts $linkDrags link drags',
    ({ selectOnly, linkDrags }) => {
      const harness = createHarness()
      const { canvas, graph } = harness
      const link = createRenderedLink(harness)
      const reroute = graph.createReroute([300, 300], link)
      assert.exists(reroute, 'reroute was not created')
      canvas._visibleReroutes.add(reroute)
      const dragFromReroute = vi
        .spyOn(canvas.linkConnector, 'dragFromReroute')
        .mockImplementation(() => {})
      canvas.selectOnly = selectOnly

      canvas['_processPrimaryButton'](
        fromPartial<CanvasPointerEvent>({
          canvasX: 300,
          canvasY: 300,
          shiftKey: true,
        }),
        undefined,
      )
      canvas.pointer.onDragStart?.(canvas.pointer)

      expect(dragFromReroute).toHaveBeenCalledTimes(linkDrags)
    },
  )

  it.for([
    { type: 'keydown', callback: 'onKeyDown' },
    { type: 'keyup', callback: 'onKeyUp' },
  ] satisfies { type: string; callback: 'onKeyDown' | 'onKeyUp' }[])(
    '$type continues selected node handling and completes graph change after an extension throws',
    ({ type, callback }) => {
      const { canvas, graph, firstNode, secondNode } = createHarness()
      const cause = new Error('extension keyboard callback failed')
      firstNode[callback] = () => {
        firstNode.title = 'Changed before failure'
        throw new Error(cause.message)
      }
      secondNode[callback] = () => {
        secondNode.title += '!'
      }
      canvas.select(firstNode)
      canvas.select(secondNode)
      graph.on_change = vi.fn()
      canvas.dirty_canvas = false
      canvas.dirty_bgcanvas = false
      const press = () =>
        canvas.processKey(new KeyboardEvent(type, { key: 'ArrowRight' }))

      press()
      press()
      press()

      expect(firstNode.title).toBe('Changed before failure')
      expect(secondNode.title).toBe('Second Node!!!')
      expect(graph.on_change).toHaveBeenCalledTimes(3)
      expect(graph.on_change).toHaveBeenLastCalledWith(graph)
      expect(canvas.dirty_canvas).toBe(true)
      expect(canvas.dirty_bgcanvas).toBe(true)
      expect(reportError).toHaveBeenCalledExactlyOnceWith(cause, {
        errorType: 'error_handling_node_keyboard_event',
        surface: 'graph',
        context: { nodeId: firstNode.id, eventType: type },
      })
      expect(console.error).toHaveBeenCalledTimes(2)
      expect(console.error).toHaveBeenLastCalledWith(cause)

      secondNode[callback] = () => {
        throw new Error(cause.message)
      }
      press()
      press()

      expect(reportError).toHaveBeenCalledTimes(2)
      expect(reportError).toHaveBeenLastCalledWith(cause, {
        errorType: 'error_handling_node_keyboard_event',
        surface: 'graph',
        context: { nodeId: secondNode.id, eventType: type },
      })
      expect(graph.on_change).toHaveBeenCalledTimes(5)
    },
  )

  it.for([
    { type: 'keydown', selectOnly: false, calls: 1 },
    { type: 'keydown', selectOnly: true, calls: 0 },
    { type: 'keyup', selectOnly: false, calls: 1 },
    { type: 'keyup', selectOnly: true, calls: 0 },
  ] as const)(
    '$type with selectOnly=$selectOnly reaches the selected node callback $calls times',
    ({ type, selectOnly, calls }) => {
      const { canvas, firstNode } = createHarness()
      const callback = vi.fn()
      firstNode[type === 'keydown' ? 'onKeyDown' : 'onKeyUp'] = callback
      canvas.select(firstNode)
      canvas.selectOnly = selectOnly

      canvas.processKey(
        fromPartial<KeyboardEvent>({
          type,
          key: 'ArrowRight',
          shiftKey: false,
          target: canvas.canvas,
        }),
      )

      expect(callback).toHaveBeenCalledTimes(calls)
    },
  )
})
