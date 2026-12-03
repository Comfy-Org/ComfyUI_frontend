import { beforeEach, describe, expect, it, vi } from 'vitest'

import { idleSlices } from '@/lib/litegraph/src/canvas/idleSlices'

describe('idleSlices', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestIdleCallback',
        'cancelIdleCallback'
      ]
    })
  })

  it('runs work in slices until none is left', () => {
    let left = 3
    const slices = idleSlices(() => --left > 0)

    slices.request()
    vi.advanceTimersByTime(500)

    expect(left).toBe(0)
  })

  it('waits while work may not run, then runs it', () => {
    let ready = false
    const work = vi.fn(() => false)
    const slices = idleSlices(work, () => ready)

    slices.request()
    vi.advanceTimersByTime(200)
    expect(work).not.toHaveBeenCalled()

    ready = true
    vi.advanceTimersByTime(200)
    expect(work).toHaveBeenCalledOnce()
  })

  it('runs nothing once cancelled', () => {
    const work = vi.fn(() => false)
    const slices = idleSlices(work)

    slices.request()
    slices.cancel()
    vi.advanceTimersByTime(500)

    expect(work).not.toHaveBeenCalled()
  })
})
