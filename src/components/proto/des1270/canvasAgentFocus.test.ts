import { describe, expect, it, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { animateToNodes } from './canvasAgentFocus'

function node(x: number, y: number, width: number, height: number) {
  return { boundingRect: [x, y, width, height] } as unknown as LGraphNode
}

function fakeCanvas() {
  return {
    animateToBounds: vi.fn(),
    ds: { getViewportSize: () => [1440, 900] }
  } as unknown as Parameters<typeof animateToNodes>[0] & {
    animateToBounds: ReturnType<typeof vi.fn>
  }
}

describe('jumping to a chat’s nodes', () => {
  it('animates to one node like Fit View, with its 10 px padding', () => {
    const canvas = fakeCanvas()

    expect(animateToNodes(canvas, [node(100, 200, 300, 150)])).toBe(true)

    expect(canvas.animateToBounds).toHaveBeenCalledWith([90, 190, 320, 170], {
      viewport: [0, 0, 1440, 900]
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

  it('does nothing when none of the chat’s nodes are left', () => {
    const canvas = fakeCanvas()

    expect(animateToNodes(canvas, [])).toBe(false)
    expect(canvas.animateToBounds).not.toHaveBeenCalled()
  })
})
