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

  it('gives each slice at most 6 ms', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
    vi.stubGlobal('requestIdleCallback', undefined)
    let budget = 0
    const slices = idleSlices((until) => {
      budget = until - performance.now()
      return false
    })

    slices.request()
    vi.advanceTimersByTime(10)

    expect(budget).toBeGreaterThanOrEqual(1)
    expect(budget).toBeLessThanOrEqual(6)
  })

  it('stops when work cancels it, even if work was left', () => {
    const work = vi.fn(() => {
      slices.cancel()
      return true
    })
    const slices = idleSlices(work)

    slices.request()
    vi.advanceTimersByTime(500)

    expect(work).toHaveBeenCalledOnce()
  })

  it('checks again only every so often while work may not run', () => {
    const ready = vi.fn(() => false)
    const slices = idleSlices(() => false, ready)

    slices.request()
    vi.advanceTimersByTime(1000)

    expect(ready.mock.calls.length).toBeLessThanOrEqual(11)
  })

  it('goes back to idle scheduling once work may run again', () => {
    let ready = false
    const idle = vi.fn((callback: IdleRequestCallback) =>
      setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 5 }))
    )
    vi.stubGlobal('requestIdleCallback', idle)
    vi.stubGlobal('cancelIdleCallback', vi.fn())
    const slices = idleSlices(
      () => false,
      () => ready
    )

    slices.request()
    vi.advanceTimersByTime(50)
    ready = true
    idle.mockClear()
    vi.advanceTimersByTime(150)

    expect(idle).toHaveBeenCalled()
  })
})
