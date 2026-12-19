import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { isViewMoving } from '@/lib/litegraph/src/canvas/viewMotion'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'

describe('isViewMoving', () => {
  let canvas: LGraphCanvas

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    canvas = createTestCanvas(
      new LGraph(),
      createMockCanvasRenderingContext2D()
    )
  })

  it('is still until the view pans or zooms', () => {
    expect(isViewMoving(canvas)).toBe(false)
    canvas.ds.offset[0] += 10
    expect(isViewMoving(canvas)).toBe(true)
    canvas.ds.scale = 2
    expect(isViewMoving(canvas)).toBe(true)
  })

  it('comes to rest shortly after the last change and redraws once', () => {
    isViewMoving(canvas)
    const setDirty = vi.spyOn(canvas, 'setDirty')
    canvas.ds.offset[0] += 10
    isViewMoving(canvas)

    vi.advanceTimersByTime(200)

    expect(isViewMoving(canvas)).toBe(false)
    expect(setDirty).toHaveBeenCalledOnce()
  })
})
