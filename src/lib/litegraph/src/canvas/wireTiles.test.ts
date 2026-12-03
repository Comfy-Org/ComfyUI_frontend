import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import {
  drawWireTiles,
  releaseWireTiles
} from '@/lib/litegraph/src/canvas/wireTiles'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

function stubTileContext(ctx: CanvasRenderingContext2D | null) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ctx) as typeof HTMLCanvasElement.prototype.getContext
  )
}

const WIRES_ON_SCREEN = 60

/** Adds linked node pairs across the default view; returns the first source. */
function addLinkedPairs(graph: LGraph, count: number): LGraphNode {
  const sources: LGraphNode[] = []
  for (let index = 0; index < count; index++) {
    const x = (index % 10) * 70
    const y = Math.floor(index / 10) * 90
    const source = new LGraphNode('Source')
    source.pos = [x, y]
    source.size = [30, 30]
    source.addOutput('out', 'STRING')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.pos = [x + 35, y + 40]
    target.size = [30, 30]
    target.addInput('in', 'STRING')
    graph.add(target)
    source.connect(0, target, 0)
    sources.push(source)
  }
  return sources[0]
}

describe('drawWireTiles', () => {
  let graph: LGraph
  let canvas: LGraphCanvas

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestIdleCallback',
        'cancelIdleCallback',
        'performance'
      ]
    })
    stubTileContext(createMockCanvasRenderingContext2D())
    graph = new LGraph()
    canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    addLinkedPairs(graph, WIRES_ON_SCREEN)
    isViewMoving(canvas)
  })

  afterEach(() => {
    releaseWireTiles(canvas)
  })

  it('leaves the wires to be drawn live while a node is dragged', () => {
    canvas.isDragging = true
    canvas.ds.offset[0] += 1
    canvas.ds.computeVisibleArea(undefined)

    expect(
      drawWireTiles(canvas, createMockCanvasRenderingContext2D(), graph)
    ).toBe(false)
  })
})

describe('LGraphCanvas wire tiles', () => {
  function canvasWithWires(): {
    canvas: LGraphCanvas
    backCtx: CanvasRenderingContext2D
  } {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestIdleCallback',
        'cancelIdleCallback',
        'performance'
      ]
    })
    stubTileContext(createMockCanvasRenderingContext2D())
    const graph = new LGraph()
    const canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    const backCtx = createMockCanvasRenderingContext2D({
      drawImage: vi.fn(),
      setTransform: vi.fn()
    })
    Object.defineProperty(backCtx, 'canvas', { value: canvas.bgcanvas })
    canvas.bgctx = backCtx
    canvas.background_image = ''
    canvas.wireTiles = true
    addLinkedPairs(graph, WIRES_ON_SCREEN)
    canvas.ds.computeVisibleArea(undefined)
    return { canvas, backCtx }
  }

  it.for([
    { grid: 'painted with CSS', cssBackdrop: true, tiles: true },
    { grid: 'painted on the canvas', cssBackdrop: false, tiles: false }
  ])(
    'with the grid $grid, wires are drawn from tiles while panning: $tiles',
    ({ cssBackdrop, tiles }) => {
      const { canvas, backCtx } = canvasWithWires()
      canvas.cssBackdrop = cssBackdrop
      canvas.drawBackCanvas()
      vi.advanceTimersByTime(500)
      vi.mocked(backCtx.drawImage).mockClear()

      canvas.ds.offset[0] += 1
      canvas.ds.computeVisibleArea(undefined)
      canvas.drawBackCanvas()

      expect(vi.mocked(backCtx.drawImage).mock.calls.length > 0).toBe(tiles)
      releaseWireTiles(canvas)
    }
  )
})
