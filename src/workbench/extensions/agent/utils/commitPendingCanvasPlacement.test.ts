import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

import { commitPendingCanvasPlacement } from './commitPendingCanvasPlacement'

function canvasWith(ghostNodeId: number | string | null) {
  return {
    state: fromPartial<LGraphCanvas['state']>({ ghostNodeId }),
    finalizeGhostPlacement: vi.fn<LGraphCanvas['finalizeGhostPlacement']>()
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

  it('ignores a partial canvas without placement state', () => {
    expect(commitPendingCanvasPlacement({})).toBe(false)
  })

  it('does nothing before the canvas exists', () => {
    expect(commitPendingCanvasPlacement(undefined)).toBe(false)
    expect(commitPendingCanvasPlacement(null)).toBe(false)
  })
})
