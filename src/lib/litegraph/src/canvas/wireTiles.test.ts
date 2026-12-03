import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import {
  drawWireTiles,
  releaseWireTiles
} from '@/lib/litegraph/src/canvas/wireTiles'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'
import {
  addLinkedPairs,
  stubTileContext,
  WIRES_ON_SCREEN
} from '@/utils/__tests__/wireTileTestUtils'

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
  let canvas: LGraphCanvas
  let backCtx: CanvasRenderingContext2D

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
    const graph = new LGraph()
    canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    backCtx = createMockCanvasRenderingContext2D({
      drawImage: vi.fn(),
      setTransform: vi.fn()
    })
    Object.defineProperty(backCtx, 'canvas', { value: canvas.bgcanvas })
    canvas.bgctx = backCtx
    canvas.background_image = ''
    canvas.wireTiles = true
    addLinkedPairs(graph, WIRES_ON_SCREEN)
    canvas.ds.computeVisibleArea(undefined)
  })

  afterEach(() => {
    releaseWireTiles(canvas)
  })

  function panAfterTilesAreDrawn() {
    canvas.drawBackCanvas()
    vi.advanceTimersByTime(500)
    vi.mocked(backCtx.drawImage).mockClear()
    canvas.ds.offset[0] += 1
    canvas.ds.computeVisibleArea(undefined)
    canvas.drawBackCanvas()
  }

  it('draws wires from tiles while panning when CSS paints the grid', () => {
    canvas.cssBackdrop = true
    panAfterTilesAreDrawn()

    expect(backCtx.drawImage).toHaveBeenCalled()
  })

  it('draws wires live while panning when the grid is painted on the canvas', () => {
    canvas.cssBackdrop = false
    panAfterTilesAreDrawn()

    expect(backCtx.drawImage).not.toHaveBeenCalled()
  })
})
