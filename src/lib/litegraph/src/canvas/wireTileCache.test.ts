import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LLink } from '@/lib/litegraph/src/LLink'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import { WireTileCache } from '@/lib/litegraph/src/canvas/wireTileCache'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'
import {
  addLinkedPairs,
  stubTileContext,
  WIRES_ON_SCREEN
} from '@/utils/__tests__/wireTileTestUtils'

describe('WireTileCache', () => {
  let cache: WireTileCache
  let graph: LGraph
  let canvas: LGraphCanvas
  let ctx: CanvasRenderingContext2D
  let source: LGraphNode
  const segment = new LLink(toLinkId(99), 'STRING', 1, 0, 2, 0)
  const drawLive = vi.fn()

  function settle() {
    vi.advanceTimersByTime(500)
  }

  function frame() {
    canvas.ds.offset[0] += 1
    canvas.ds.computeVisibleArea(undefined)
    return cache.draw(ctx, graph)
  }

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
    drawLive.mockImplementation(() => {
      canvas.renderedPaths.clear()
      canvas.renderedPaths.add(segment)
    })
    canvas.drawConnections = drawLive
    ctx = createMockCanvasRenderingContext2D({ drawImage: vi.fn() })

    source = addLinkedPairs(graph, WIRES_ON_SCREEN)
    cache = new WireTileCache(canvas)
    isViewMoving(canvas)
  })

  afterEach(() => {
    cache.clear()
  })

  it('draws wires into tiles in idle time and then shows the tiles', () => {
    expect(frame()).toBe(true)
    expect(ctx.drawImage).not.toHaveBeenCalled()

    settle()
    expect(drawLive).toHaveBeenCalled()
    expect(frame()).toBe(true)
    expect(ctx.drawImage).toHaveBeenCalled()
  })

  it('leaves the wires to be drawn live when only a few are in view', () => {
    const fewGraph = new LGraph()
    const fewCanvas = createTestCanvas(
      fewGraph,
      createMockCanvasRenderingContext2D()
    )
    addLinkedPairs(fewGraph, 3)
    isViewMoving(fewCanvas)
    fewCanvas.ds.offset[0] += 1
    fewCanvas.ds.computeVisibleArea(undefined)

    expect(new WireTileCache(fewCanvas).draw(ctx, fewGraph)).toBe(false)
  })

  it('leaves the wires to be drawn live while the view is still', () => {
    frame()
    settle()
    canvas.ds.computeVisibleArea(undefined)

    expect(cache.draw(ctx, graph)).toBe(false)
  })

  it('draws wires live where no tile covers them yet', () => {
    frame()

    expect(drawLive).toHaveBeenCalledOnce()
    expect([...canvas.renderedPaths]).toContain(segment)
  })

  it('shows the last zoom tiles, scaled, while the view keeps zooming', () => {
    frame()
    settle()
    drawLive.mockClear()
    vi.mocked(ctx.drawImage).mockClear()

    for (const scale of [1.1, 1.2, 1.3, 1.4, 1.5]) {
      canvas.ds.scale = scale
      frame()
    }
    vi.mocked(ctx.drawImage).mockClear()
    canvas.ds.scale = 1.6
    frame()

    expect(drawLive).not.toHaveBeenCalled()
    expect(ctx.drawImage).toHaveBeenCalled()
  })

  it('has the tiles around the view ready for a short pan', () => {
    frame()
    settle()
    drawLive.mockClear()

    canvas.ds.offset[0] -= 700
    frame()

    expect(drawLive).not.toHaveBeenCalled()
  })

  it('keeps the wires clickable while only scaled tiles of another level cover the view', () => {
    frame()
    settle()
    canvas.renderedPaths.clear()
    drawLive.mockClear()

    canvas.ds.scale = 1.2
    frame()

    expect(drawLive).not.toHaveBeenCalled()
    expect([...canvas.renderedPaths]).toContain(segment)
  })

  it('keeps the wires clickable from the tiles it shows', () => {
    frame()
    settle()
    canvas.renderedPaths.clear()
    frame()

    expect([...canvas.renderedPaths]).toContain(segment)
  })

  it('redraws its tiles when a node moves, and shows the new tiles', () => {
    frame()
    settle()
    source.pos = [0, 40]
    frame()
    drawLive.mockClear()
    vi.mocked(ctx.drawImage).mockClear()

    settle()
    expect(drawLive).toHaveBeenCalled()
    drawLive.mockClear()
    frame()
    expect(ctx.drawImage).toHaveBeenCalled()
    expect(drawLive).not.toHaveBeenCalled()
  })

  it('draws wires live where a tile canvas could not be made, instead of caching it empty', () => {
    stubTileContext(null)
    frame()
    settle()
    vi.mocked(ctx.drawImage).mockClear()
    drawLive.mockClear()

    frame()

    expect(ctx.drawImage).not.toHaveBeenCalled()
    expect(drawLive).toHaveBeenCalled()
  })

  it('draws wires live where drawing a tile failed, and keeps filling the others', () => {
    frame()
    drawLive.mockImplementationOnce(() => {
      throw new Error('tile failed')
    })
    settle()
    drawLive.mockClear()

    frame()

    expect(reportError).toHaveBeenCalledOnce()
    expect(drawLive).toHaveBeenCalled()
  })

  it('makes new tiles after the screen pixel ratio changes', () => {
    frame()
    settle()
    canvas.dpr = 2
    vi.mocked(ctx.drawImage).mockClear()

    frame()

    expect(ctx.drawImage).not.toHaveBeenCalled()
  })

  it('keeps every tile on screen, so a still view stops drawing tiles', () => {
    canvas.dpr = 8
    frame()
    settle()
    canvas.ds.computeVisibleArea(undefined)
    cache.draw(ctx, graph)
    settle()
    const drawn = drawLive.mock.calls.length

    cache.draw(ctx, graph)
    settle()

    expect(drawLive.mock.calls.length).toBe(drawn)
  })
})
