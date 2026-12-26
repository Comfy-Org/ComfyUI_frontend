import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CanvasItem } from '@comfyorg/graph-model/globalEnums'

import {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))
vi.mock(
  import('@/renderer/core/canvas/litegraph/slotCalculations'), // oxlint-disable-line comfy/no-restricted-paths
  { spy: true },
)

describe('LGraphCanvas cursor style', () => {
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

    node = new LGraphNode('Test Node')
    node.pos = [100, 100]
    node.size = [150, 80]
    node.addOutput('output', 'number')
    graph.add(node)
    node.updateArea()
    canvas.visible_nodes = [node]

    LiteGraph.vueNodesMode = false
  })

  afterEach(() => {
    LiteGraph.vueNodesMode = false
  })

  const movePointerTo = (clientX: number, clientY: number) => {
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        clientX,
        clientY,
        isPrimary: true,
      }),
    )
  }

  it('shows the slot cursor over a node output slot', () => {
    const [slotX, slotY] = node.getOutputPos(0)

    movePointerTo(slotX, slotY)

    expect(canvas.hoveringOver & CanvasItem.NodeSlot).toBeTruthy()
    expect(canvasElement.style.cursor).toBe('crosshair')
  })

  it('shows the slot cursor over a node input slot', () => {
    node.addInput('input', 'number')
    node.updateArea()
    const [slotX, slotY] = node.getInputPos(0)

    movePointerTo(slotX, slotY)

    expect(canvas.hoveringOver & CanvasItem.NodeSlot).toBeTruthy()
    expect(canvasElement.style.cursor).toBe('crosshair')
  })

  it('shows the node body cursor over the node body', () => {
    movePointerTo(node.pos[0] + 40, node.pos[1] + 40)

    expect(canvas.hoveringOver & CanvasItem.NodeSlot).toBeFalsy()
    expect(canvas.hoveringOver & CanvasItem.Node).toBeTruthy()
    expect(canvasElement.style.cursor).toBe('move')
  })

  it('keeps the slot and node body cursors distinct', () => {
    const [slotX, slotY] = node.getOutputPos(0)
    movePointerTo(slotX, slotY)
    const slotCursor = canvasElement.style.cursor

    movePointerTo(node.pos[0] + 40, node.pos[1] + 40)
    const bodyCursor = canvasElement.style.cursor

    expect(slotCursor).not.toBe(bodyCursor)
  })
})
