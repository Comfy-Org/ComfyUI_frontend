import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LLink } from '@/lib/litegraph/src/LLink'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import { WireTileCache } from '@/lib/litegraph/src/canvas/wireTileCache'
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
    drawLive.mockReset()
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

  it('keeps the wires clickable from the tiles it shows', () => {
    frame()
    settle()
    canvas.renderedPaths.clear()
    frame()

    expect([...canvas.renderedPaths]).toContain(segment)
  })

  it('redraws its tiles when a node moves', () => {
    frame()
    settle()
    const drawn = drawLive.mock.calls.length
    source.pos = [0, 40]
    frame()
    settle()

    expect(drawLive.mock.calls.length).toBeGreaterThan(drawn)
  })
})
