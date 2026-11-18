import { describe, expect, it, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { FIT_VIEW_ZOOM, animateToNodes, jumpZoom } from './canvasAgentFocus'

function node(x: number, y: number, width: number, height: number) {
  return { boundingRect: [x, y, width, height] } as unknown as LGraphNode
}

function fakeCanvas(scale = 0.4) {
  return {
    animateToBounds: vi.fn(),
    ds: { scale, getViewportSize: () => [1440, 900] }
  } as unknown as Parameters<typeof animateToNodes>[0] & {
    animateToBounds: ReturnType<typeof vi.fn>
  }
}

const VIEW = [0, 0, 1440, 900] as const
const scaleFor = (zoom: number, bounds: readonly number[]) =>
  Math.min(
    (zoom * VIEW[2]) / Math.max(bounds[2], 300),
    (zoom * VIEW[3]) / Math.max(bounds[3], 300)
  )

describe('jumping to a chat’s nodes', () => {
  it('animates to one node like Fit View, with its 10 px padding', () => {
    const canvas = fakeCanvas()

    expect(animateToNodes(canvas, [node(100, 200, 300, 150)])).toBe(true)

    expect(canvas.animateToBounds).toHaveBeenCalledWith([90, 190, 320, 170], {
      viewport: [0, 0, 1440, 900],
      zoom: FIT_VIEW_ZOOM
    })
  })

  it('fits every node of the chat, not just the first', () => {
    const canvas = fakeCanvas()

    animateToNodes(canvas, [node(100, 200, 300, 150), node(600, -50, 200, 100)])

    expect(canvas.animateToBounds).toHaveBeenCalledWith(
      [90, -60, 720, 420],
      expect.anything()
    )
  })

  it('passes the capped zoom to animateToBounds', () => {
    const canvas = fakeCanvas()

    animateToNodes(canvas, [node(100, 200, 300, 150)], { maxScale: 1 })

    const { zoom } = canvas.animateToBounds.mock.calls[0][1]
    expect(scaleFor(zoom, [90, 190, 320, 170])).toBeCloseTo(1)
  })

  it('does nothing when none of the chat’s nodes are left', () => {
    const canvas = fakeCanvas()

    expect(animateToNodes(canvas, [])).toBe(false)
    expect(canvas.animateToBounds).not.toHaveBeenCalled()
  })
})

describe('jump zoom', () => {
  const small = [0, 0, 320, 300] as const
  const wide = [0, 0, 3000, 1200] as const

  it('stops at 100% when Fit View would frame a small node closer', () => {
    expect(scaleFor(FIT_VIEW_ZOOM, small)).toBeGreaterThan(1)
    expect(scaleFor(jumpZoom(small, VIEW, 0.4, 1), small)).toBeCloseTo(1)
  })

  it('keeps Fit View framing when the nodes already fit below 100%', () => {
    expect(jumpZoom(wide, VIEW, 0.4, 1)).toBe(FIT_VIEW_ZOOM)
  })

  it('is plain Fit View when uncapped', () => {
    expect(jumpZoom(small, VIEW, 0.4, null)).toBe(FIT_VIEW_ZOOM)
  })

  it('only pans when already zoomed in past 100%', () => {
    expect(jumpZoom(small, VIEW, 1.5, 1)).toBe(0)
  })

  it('zooms out when the nodes would not fit at the current zoom', () => {
    expect(jumpZoom(wide, VIEW, 1.5, 1)).toBe(FIT_VIEW_ZOOM)
  })
})
