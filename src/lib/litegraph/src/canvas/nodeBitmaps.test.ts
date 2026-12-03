import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { reportError } from '@comfyorg/telemetry/reportError'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import {
  bitmapBounds,
  drawNodeBitmap,
  releaseNodeBitmaps,
  reusableAtZoom
} from '@/lib/litegraph/src/canvas/nodeBitmaps'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

function createNode(graph: LGraph): LGraphNode {
  const node = new LGraphNode('Sampler')
  node.pos = [100, 100]
  node.size = [200, 120]
  node.addWidget('number', 'steps', 20, null)
  node.addInput('model', 'MODEL')
  node.addOutput('latent', 'LATENT')
  graph.add(node)
  return node
}

describe('bitmapBounds', () => {
  it('covers the body, the title bar, the badges above it and an outline margin', () => {
    const [x, y, width, height] = bitmapBounds([200, 120], 30)
    expect(x).toBeLessThan(0)
    expect(y).toBeLessThan(-30)
    expect(x + width).toBeGreaterThan(200)
    expect(y + height).toBeGreaterThan(120)
  })
})

describe('reusableAtZoom', () => {
  it.for([
    { drawn: 1, zoom: 1.5, reusable: true },
    { drawn: 1, zoom: 0.6, reusable: true },
    { drawn: 1, zoom: 3, reusable: false },
    { drawn: 1, zoom: 0.4, reusable: false }
  ])(
    'a picture drawn at $drawn stands in at $zoom: $reusable',
    ({ drawn, zoom, reusable }) => {
      expect(reusableAtZoom(drawn, zoom)).toBe(reusable)
    }
  )
})

function stubPictureContext(ctx: CanvasRenderingContext2D | null) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => ctx) as typeof HTMLCanvasElement.prototype.getContext
  )
}

describe('drawNodeBitmap', () => {
  let graph: LGraph
  let canvas: LGraphCanvas
  let node: LGraphNode
  let ctx: CanvasRenderingContext2D
  let drawLive: ReturnType<
    typeof vi.fn<(node: LGraphNode, ctx: CanvasRenderingContext2D) => void>
  >

  function settle() {
    vi.advanceTimersByTime(500)
  }

  function pan() {
    canvas.ds.offset[0] += 5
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
    stubPictureContext(createMockCanvasRenderingContext2D())
    graph = new LGraph()
    canvas = createTestCanvas(graph, createMockCanvasRenderingContext2D())
    drawLive =
      vi.fn<(node: LGraphNode, ctx: CanvasRenderingContext2D) => void>()
    canvas.drawNode = drawLive
    node = createNode(graph)
    ctx = createMockCanvasRenderingContext2D({ drawImage: vi.fn() })
  })

  afterEach(() => {
    releaseNodeBitmaps(canvas)
  })

  it('draws live until a picture is made in idle time, then draws the picture while panning', () => {
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    settle()
    expect(drawLive).toHaveBeenCalledOnce()

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(true)
    expect(ctx.drawImage).toHaveBeenCalledOnce()
  })

  it('draws live once the view is still, so a still view looks exactly as without pictures', () => {
    drawNodeBitmap(canvas, node, ctx)
    settle()
    pan()
    drawNodeBitmap(canvas, node, ctx)
    settle()

    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
  })

  it('draws live again once something drawn on the node changes', () => {
    drawNodeBitmap(canvas, node, ctx)
    settle()
    node.widgets![0].value = 42

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    settle()
    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(true)
  })

  it('keeps showing the picture while zooming, and redraws it at the new zoom', () => {
    drawNodeBitmap(canvas, node, ctx)
    settle()
    canvas.ds.scale = 1.5

    expect(drawNodeBitmap(canvas, node, ctx)).toBe(true)
    settle()
    expect(drawLive).toHaveBeenCalledTimes(2)
  })

  it('draws live after the screen pixel ratio changes, until a new picture is made', () => {
    drawNodeBitmap(canvas, node, ctx)
    settle()
    canvas.dpr = 2

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    settle()
    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(true)
  })

  it('does not ask for a redraw when it finishes pictures, so a still view stays idle', () => {
    const setDirty = vi.spyOn(canvas, 'setDirty')
    node.size = [5000, 5000]
    drawNodeBitmap(canvas, node, ctx)
    settle()

    expect(setDirty).not.toHaveBeenCalled()
  })

  it('draws a node whose look cannot be read live, and makes no picture of it', () => {
    node.strokeStyles.broken = () => {
      throw new Error('broken stroke')
    }

    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    settle()
    expect(drawLive).not.toHaveBeenCalled()
  })

  it('keeps making pictures of other nodes when one fails to draw, and reports it once', () => {
    const other = createNode(graph)
    drawLive.mockImplementation((drawn) => {
      if (drawn === node) throw new Error('foreground failed')
    })
    drawNodeBitmap(canvas, node, ctx)
    drawNodeBitmap(canvas, other, ctx)
    settle()

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    expect(drawNodeBitmap(canvas, other, ctx)).toBe(true)
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('draws a node live while its upload spinner turns', () => {
    node.isUploading = true
    drawNodeBitmap(canvas, node, ctx)
    settle()

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
  })

  it('draws a collapsed node live', () => {
    node.collapse(true)
    drawNodeBitmap(canvas, node, ctx)
    settle()

    pan()
    expect(drawNodeBitmap(canvas, node, ctx)).toBe(false)
    expect(drawLive).not.toHaveBeenCalled()
  })
})
