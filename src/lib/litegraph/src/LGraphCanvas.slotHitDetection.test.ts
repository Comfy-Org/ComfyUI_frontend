import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import type { CanvasPointerEvent } from '@/lib/litegraph/src/litegraph'
import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
  ToInputRenderLink,
} from '@/lib/litegraph/src/litegraph'
import { getSlotLayoutAtPoint } from '@/renderer/core/canvas/litegraph/slotCalculations'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))
vi.mock(
  import('@/renderer/core/canvas/litegraph/slotCalculations'), // oxlint-disable-line comfy/no-restricted-paths
  { spy: true },
)

describe('LGraphCanvas slot hit detection', () => {
  let graph: LGraph
  let canvas: LGraphCanvas
  let node: LGraphNode
  let canvasElement: HTMLCanvasElement

  beforeEach(() => {
    canvasElement = document.createElement('canvas')
    canvasElement.width = 800
    canvasElement.height = 600

    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 50 }),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      roundRect: vi.fn(),
      getTransform: vi
        .fn()
        .mockReturnValue({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      textAlign: 'left' as CanvasTextAlign,
      textBaseline: 'alphabetic' as CanvasTextBaseline,
    } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D

    canvasElement.getContext = vi.fn().mockReturnValue(ctx)
    canvasElement.getBoundingClientRect = vi.fn().mockReturnValue({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    })

    graph = new LGraph()
    canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
    })

    // Create a test node with an output slot
    node = new LGraphNode('Test Node')
    node.pos = [100, 100]
    node.size = [150, 80]
    node.addOutput('output', 'number')
    graph.add(node)

    // Enable Vue nodes mode for the test
    LiteGraph.vueNodesMode = true
  })

  afterEach(() => {
    LiteGraph.vueNodesMode = false
    LiteGraph.vueNodesSuspended = false
  })

  it('highlights the free fallback when hovering an incompatible input', () => {
    LiteGraph.vueNodesMode = false
    node.addInput('image', 'IMAGE')
    node.addInput('video', 'VIDEO')
    node.updateArea()
    canvas.visible_nodes = [node]

    const source = new LGraphNode('Source')
    source.addOutput('image', 'IMAGE')
    graph.add(source)
    canvas.linkConnector.state.connectingTo = 'input'
    canvas.linkConnector.renderLinks.push(
      new ToInputRenderLink(graph, source, source.outputs[0]),
    )

    const [clientX, clientY] = node.getInputPos(1)
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX,
        clientY,
        isPrimary: true,
      }),
    )

    expect(canvas._highlight_input).toBe(node.inputs[0])
    expect(canvas._highlight_pos).toEqual(node.getInputSlotPos(node.inputs[0]))
  })

  describe('processMouseDown slot fallback in Vue nodes mode', () => {
    it('should query slot geometry when clicking outside node bounds', () => {
      // Click position outside node bounds (node is at 100,100 with size 150x80)
      // So node covers x: 100-250, y: 100-180
      // Click at x=255 is outside the right edge
      const clickX = 255
      const clickY = 120

      // Verify the click is outside the node bounds
      expect(node.isPointInside(clickX, clickY)).toBe(false)
      expect(graph.getNodeOnPos(clickX, clickY)).toBeNull()

      // Mock the slot query to return our node's slot
      vi.mocked(getSlotLayoutAtPoint).mockReturnValue({
        nodeId: node.id,
        index: 0,
        type: 'output',
        position: { x: 252, y: 120 },
        bounds: { x: 246, y: 110, width: 20, height: 20 },
      })

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 2,
          clientX: clickX,
          clientY: clickY,
        }),
      )

      expect(node.selected).toBe(true)
      expect(getSlotLayoutAtPoint).toHaveBeenCalledWith(graph, {
        x: clickX,
        y: clickY,
      })
    })

    it('should NOT query layoutStore when node is found directly at click position', () => {
      // Initialize node's bounding rect
      node.updateArea()

      // Populate visible_nodes (normally done during render)
      canvas.visible_nodes = [node]

      // Click inside the node bounds
      const clickX = 150
      const clickY = 140

      // Verify the click is inside the node bounds
      expect(node.isPointInside(clickX, clickY)).toBe(true)
      expect(graph.getNodeOnPos(clickX, clickY)).toBe(node)

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 2,
          clientX: clickX,
          clientY: clickY,
        }),
      )

      expect(node.selected).toBe(true)
      expect(getSlotLayoutAtPoint).not.toHaveBeenCalled()
    })

    it('should NOT query derived slot geometry when not in Vue nodes mode', () => {
      LiteGraph.vueNodesMode = false

      const clickX = 255
      const clickY = 120

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 2,
          clientX: clickX,
          clientY: clickY,
        }),
      )

      expect(node.selected).not.toBe(true)
      expect(getSlotLayoutAtPoint).not.toHaveBeenCalled()
    })

    it('should find node via slot query for input slots extending beyond left edge', () => {
      node.addInput('input', 'number')

      // Click position left of node (node starts at x=100)
      const clickX = 95
      const clickY = 140

      // Verify outside bounds
      expect(node.isPointInside(clickX, clickY)).toBe(false)

      vi.mocked(getSlotLayoutAtPoint).mockReturnValue({
        nodeId: node.id,
        index: 0,
        type: 'input',
        position: { x: 98, y: 140 },
        bounds: { x: 88, y: 130, width: 20, height: 20 },
      })

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 2,
          clientX: clickX,
          clientY: clickY,
        }),
      )

      expect(node.selected).toBe(true)
      expect(getSlotLayoutAtPoint).toHaveBeenCalledWith(graph, {
        x: clickX,
        y: clickY,
      })
    })

    it('does not start invisible slot interactions while Vue nodes are suspended', () => {
      LiteGraph.vueNodesSuspended = true
      node.updateArea()
      canvas.visible_nodes = [node]
      const [clickX, clickY] = node.getOutputPos(0)
      const dragNewFromOutput = vi.spyOn(
        canvas.linkConnector,
        'dragNewFromOutput',
      )

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 0,
          clientX: clickX,
          clientY: clickY,
        }),
      )

      expect(dragNewFromOutput).not.toHaveBeenCalled()
    })

    it('does not activate invisible widgets while Vue nodes are suspended', () => {
      LiteGraph.vueNodesSuspended = true
      node.updateArea()
      canvas.visible_nodes = [node]
      const widget = node.addWidget('toggle', 'enabled', false, null)
      vi.spyOn(node, 'getWidgetOnPos').mockReturnValue(widget)
      const processWidgetClick = vi.spyOn(canvas, 'processWidgetClick')

      canvas.processMouseDown(
        new MouseEvent('pointerdown', {
          button: 0,
          clientX: node.pos[0] + 50,
          clientY: node.pos[1] + 50,
        }),
      )

      expect(processWidgetClick).not.toHaveBeenCalled()
    })

    it('offers the node menu, not a slot menu, on a right-click over an invisible slot while suspended', () => {
      LiteGraph.vueNodesSuspended = true
      const [canvasX, canvasY] = node.getOutputPos(0)
      const event = fromPartial<CanvasPointerEvent>({ canvasX, canvasY })
      const openNodeMenu = vi.fn()
      graphMenuHooks.openNodeMenu = openNodeMenu
      onTestFinished(() => {
        delete graphMenuHooks.openNodeMenu
      })
      const slotMenu = vi
        .spyOn(LiteGraph, 'ContextMenu')
        .mockImplementation(fromPartial<typeof LiteGraph.ContextMenu>(class {}))

      canvas.processContextMenu(node, event)

      expect(openNodeMenu).toHaveBeenCalledExactlyOnceWith(canvas, node, event)
      expect(slotMenu).not.toHaveBeenCalled()
    })

    it.for([
      { area: 'title', offsetY: -10, dblClicks: 1 },
      { area: 'body', offsetY: 50, dblClicks: 0 },
    ])(
      'runs node double-click handling $dblClicks times for the $area while suspended',
      ({ offsetY, dblClicks }) => {
        LiteGraph.vueNodesSuspended = true
        node.updateArea()
        canvas.visible_nodes = [node]
        const onDblClick = vi.fn()
        node.onDblClick = onDblClick
        const clientX = node.pos[0] + 50
        const clientY = node.pos[1] + offsetY

        canvas.processMouseDown(
          new MouseEvent('pointerdown', { button: 0, clientX, clientY }),
        )
        canvas.pointer.onDoubleClick?.(
          fromPartial<CanvasPointerEvent>({
            canvasX: clientX,
            canvasY: clientY,
          }),
        )

        expect(onDblClick).toHaveBeenCalledTimes(dblClicks)
      },
    )

    it('measures cold collapsed nodes at their collapsed size while suspended', () => {
      LiteGraph.vueNodesSuspended = true
      node.flags.collapsed = true

      node.updateArea()

      expect(node.boundingRect[2]).toBe(LiteGraph.NODE_COLLAPSED_WIDTH)
      expect(node.boundingRect[3]).toBe(LiteGraph.NODE_TITLE_HEIGHT)
    })

    it('updates the LOD threshold after the display DPR changes', () => {
      const originalDpr = window.devicePixelRatio
      try {
        Object.defineProperty(window, 'devicePixelRatio', {
          value: 1,
          configurable: true,
        })
        canvas.ds.scale = 0.5
        canvas.min_font_size_for_lod = 7
        canvas.min_font_size_for_lod = 8
        expect(canvas.low_quality).toBe(true)

        Object.defineProperty(window, 'devicePixelRatio', {
          value: 4,
          configurable: true,
        })
        expect(canvas.low_quality).toBe(false)
      } finally {
        Object.defineProperty(window, 'devicePixelRatio', {
          value: originalDpr,
          configurable: true,
        })
      }
    })
  })
})
