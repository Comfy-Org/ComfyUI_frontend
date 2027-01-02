import { expect, it, vi } from 'vitest'

import { drawGraphBackground } from '@/lib/litegraph/src/canvas/drawGraphBackground'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
  stubCanvasGetContext,
} from '@/utils/__tests__/canvasTestUtils'

function setup() {
  stubCanvasGetContext()
  vi.spyOn(HTMLImageElement.prototype, 'width', 'get').mockReturnValue(100)
  vi.spyOn(HTMLImageElement.prototype, 'height', 'get').mockReturnValue(40)
  const imageComplete = vi
    .spyOn(HTMLImageElement.prototype, 'complete', 'get')
    .mockReturnValue(true)
  const grid: CanvasPattern = { setTransform: vi.fn() }
  const createPattern = vi.fn(() => grid)
  let fills: CanvasRenderingContext2D['fillStyle'][] = []
  const ctx = createMockCanvasRenderingContext2D({
    canvas: document.createElement('canvas'),
    createPattern,
    fillRect: vi.fn(() => fills.push(ctx.fillStyle)),
  })
  const graph = new LGraph()
  const canvas = createTestCanvas(graph, ctx)
  function drawnFills() {
    fills = []
    drawGraphBackground(canvas, ctx, 1, undefined, undefined, graph)
    return fills
  }
  return { canvas, createPattern, drawnFills, grid, imageComplete }
}

it('paints the grid once its image has finished loading, not from a partial one', () => {
  const { drawnFills, grid, imageComplete } = setup()

  imageComplete.mockReturnValue(false)
  expect(drawnFills()).not.toContain(grid)

  imageComplete.mockReturnValue(true)
  expect(drawnFills()).toContain(grid)
})

it('paints the grid on a later draw when its tile could not be painted at first', () => {
  const { drawnFills, grid } = setup()

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  expect(drawnFills()).not.toContain(grid)

  stubCanvasGetContext()
  expect(drawnFills()).toContain(grid)
})

it('paints a rebuilt grid after the browser restores a lost canvas context', () => {
  const { canvas, createPattern, drawnFills, grid } = setup()
  const rebuiltGrid: CanvasPattern = { setTransform: vi.fn() }
  expect(drawnFills()).toContain(grid)

  createPattern.mockReturnValue(rebuiltGrid)
  canvas.dirty_bgcanvas = false
  canvas.bgcanvas.dispatchEvent(new Event('contextrestored'))
  expect(canvas.dirty_bgcanvas).toBe(true)

  const fills = drawnFills()
  expect(fills.some((fill) => fill === rebuiltGrid)).toBe(true)
  expect(fills.some((fill) => fill === grid)).toBe(false)
})
