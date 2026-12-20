import { describe, expect, it, vi } from 'vitest'

import type { NewNodePosition } from '@/lib/litegraph/src/utils/arrange'
import { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

function createCanvas() {
  const element = document.createElement('canvas')
  element.getContext = vi
    .fn()
    .mockReturnValue(createMockCanvasRenderingContext2D())
  return new LGraphCanvas(element, new LGraph(), { skip_render: true })
}

describe('LGraphCanvas deprecated aliases', () => {
  it('forwards repositionNodesVueMode to applyNodePositions', () => {
    const applyNodePositions = vi.fn()
    const canvas: LGraphCanvas = Object.assign(
      Object.create(LGraphCanvas.prototype),
      { applyNodePositions },
    )
    const positions: NewNodePosition[] = []

    canvas.repositionNodesVueMode(positions)

    expect(applyNodePositions).toHaveBeenCalledWith(positions)
  })

  it('keeps the constructed canvas active when an extension assigns active_canvas', () => {
    const other = createCanvas()
    const canvas = createCanvas()

    LGraphCanvas.active_canvas = other

    expect(LGraphCanvas.active_canvas).toBe(canvas)
  })
})
