import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

import {
  commitPendingCanvasPlacement,
  createPanelPlacementCommit,
} from './commitPendingCanvasPlacement'
function canvasWith(ghostNodeId: number | string | null) {
  return {
    state: fromPartial<LGraphCanvas['state']>({ ghostNodeId }),
    finalizeGhostPlacement: vi.fn<LGraphCanvas['finalizeGhostPlacement']>(),
  }
}

describe('commitPendingCanvasPlacement', () => {
  it('places a node that is still following the cursor', () => {
    const canvas = canvasWith(7)
    expect(commitPendingCanvasPlacement(canvas)).toBe(true)
    expect(canvas.finalizeGhostPlacement).toHaveBeenCalledWith(false)
  })

  it('places a node whose id is 0', () => {
    const canvas = canvasWith(0)
    expect(commitPendingCanvasPlacement(canvas)).toBe(true)
    expect(canvas.finalizeGhostPlacement).toHaveBeenCalledOnce()
  })

  it('does nothing when no placement is in progress', () => {
    const canvas = canvasWith(null)
    expect(commitPendingCanvasPlacement(canvas)).toBe(false)
    expect(canvas.finalizeGhostPlacement).not.toHaveBeenCalled()
  })

  it('places the node on a primary-button press', () => {
    const canvas = canvasWith(7)
    const event = new MouseEvent('pointerdown', { button: 0 })
    expect(commitPendingCanvasPlacement(canvas, event)).toBe(true)
    expect(canvas.finalizeGhostPlacement).toHaveBeenCalledWith(false)
  })

  it('leaves the placement alone on a right-click or middle-click', () => {
    const canvas = canvasWith(7)
    for (const button of [1, 2]) {
      const event = new MouseEvent('pointerdown', { button })
      expect(commitPendingCanvasPlacement(canvas, event)).toBe(false)
    }
    expect(canvas.finalizeGhostPlacement).not.toHaveBeenCalled()
  })

  it('places the node when focus moves into the panel', () => {
    const canvas = canvasWith(7)
    expect(
      commitPendingCanvasPlacement(canvas, new FocusEvent('focusin')),
    ).toBe(true)
  })

  it('ignores a partial canvas without placement state', () => {
    expect(commitPendingCanvasPlacement({})).toBe(false)
  })

  it('does nothing before the canvas exists', () => {
    expect(commitPendingCanvasPlacement(undefined)).toBe(false)
    expect(commitPendingCanvasPlacement(null)).toBe(false)
  })
})

describe('createPanelPlacementCommit', () => {
  function press(button: number) {
    return new MouseEvent('pointerdown', { button }) as PointerEvent
  }

  it('places the node on a primary press and on a plain focusin', () => {
    const canvas = canvasWith(7)
    const commit = createPanelPlacementCommit(() => canvas)
    commit.onPointerDown(press(0))
    commit.onFocusIn(new FocusEvent('focusin'))
    expect(canvas.finalizeGhostPlacement).toHaveBeenCalledTimes(2)
  })

  it('skips the focusin caused by a right-click, then commits later focus', () => {
    vi.useFakeTimers()
    const canvas = canvasWith(7)
    const commit = createPanelPlacementCommit(() => canvas)
    commit.onPointerDown(press(2))
    commit.onFocusIn(new FocusEvent('focusin'))
    expect(canvas.finalizeGhostPlacement).not.toHaveBeenCalled()
    vi.runAllTimers()
    commit.onFocusIn(new FocusEvent('focusin'))
    expect(canvas.finalizeGhostPlacement).toHaveBeenCalledOnce()
  })
})
