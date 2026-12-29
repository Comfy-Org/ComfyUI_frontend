import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'

function createCanvas(graph: LGraph) {
  const canvasElement = document.createElement('canvas')
  canvasElement.width = 800
  canvasElement.height = 600
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    measureText: vi.fn().mockReturnValue({ width: 50 }),
    setTransform: vi.fn(),
    getTransform: vi
      .fn()
      .mockReturnValue({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D
  canvasElement.getContext = vi.fn().mockReturnValue(ctx)
  canvasElement.getBoundingClientRect = vi.fn().mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  })
  return new LGraphCanvas(canvasElement, graph, {
    skip_render: true,
    skip_events: true,
  })
}

function moveOver(canvas: LGraphCanvas, clientX: number, clientY: number) {
  canvas.processMouseMove(
    new PointerEvent('pointermove', { clientX, clientY, isPrimary: true }),
  )
}

describe('LGraphCanvas processMouseMove mouseOver state', () => {
  let canvas: LGraphCanvas
  let node: LGraphNode

  beforeEach(() => {
    const graph = new LGraph()
    canvas = createCanvas(graph)
    node = new LGraphNode('Test Node')
    node.pos = [100, 100]
    node.size = [150, 80]
    node.addInput('in', 'number')
    graph.add(node)
    node.updateArea()
    canvas.visible_nodes = [node]
  })

  it.for([
    { label: 'a boolean', value: true },
    { label: 'a frozen object', value: Object.freeze({}) },
  ])(
    'recovers when an extension replaces mouseOver with $label',
    ({ value }) => {
      node.onMouseEnter = function (this: LGraphNode) {
        Object.assign(this, { mouseOver: value })
      }
      const [x, y] = node.getInputPos(0)

      expect(() => moveOver(canvas, x, y)).not.toThrow()
      expect(node.mouseOver).toEqual(expect.objectContaining({ inputId: 0 }))
      expect(Object.isFrozen(node.mouseOver)).toBe(false)
    },
  )

  it('recovers when onMouseMove overwrites mouseOver on a later move', () => {
    const [x, y] = node.getInputPos(0)
    moveOver(canvas, 160, 150)
    node.onMouseMove = function (this: LGraphNode) {
      Object.assign(this, { mouseOver: true })
    }

    expect(() => moveOver(canvas, x, y)).not.toThrow()
    expect(node.mouseOver).toEqual(expect.objectContaining({ inputId: 0 }))
  })
})
