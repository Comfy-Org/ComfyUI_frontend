import { describe, expect, it, vi } from 'vitest'

import { createRafCoalescer } from '@/utils/rafBatch'

describe('createRafCoalescer', () => {
  it('applies the latest pushed value on the next frame', () => {
    const apply = vi.fn()
    const coalescer = createRafCoalescer<number>(apply)

    coalescer.push(1)
    coalescer.push(2)
    coalescer.push(3)

    expect(apply).not.toHaveBeenCalled()

    vi.advanceTimersToNextFrame()

    expect(apply).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledWith(3)
  })

  it('does not apply after cancel', () => {
    const apply = vi.fn()
    const coalescer = createRafCoalescer<number>(apply)

    coalescer.push(42)
    coalescer.cancel()

    vi.advanceTimersToNextFrame()

    expect(apply).not.toHaveBeenCalled()
  })

  it('applies a pending value on flush and not again on the next frame', () => {
    const apply = vi.fn()
    const coalescer = createRafCoalescer<number>(apply)

    coalescer.push(1)
    coalescer.flush()
    coalescer.flush()
    vi.advanceTimersToNextFrame()

    expect(apply).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('reports scheduled state correctly', () => {
    const coalescer = createRafCoalescer<number>(vi.fn())

    expect(coalescer.isScheduled()).toBe(false)

    coalescer.push(1)
    expect(coalescer.isScheduled()).toBe(true)

    vi.advanceTimersToNextFrame()
    expect(coalescer.isScheduled()).toBe(false)
  })

  describe('while the page is hidden', () => {
    function setVisibility(state: DocumentVisibilityState) {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    }

    it('applies each pushed value immediately without waiting for a frame', () => {
      setVisibility('hidden')
      const apply = vi.fn()
      const coalescer = createRafCoalescer<number>(apply)

      coalescer.push(1)
      expect(apply).toHaveBeenLastCalledWith(1)
      coalescer.push(2)
      expect(apply).toHaveBeenLastCalledWith(2)

      expect(apply).toHaveBeenCalledTimes(2)
      expect(coalescer.isScheduled()).toBe(false)
    })

    it('applies a value queued while visible once a push arrives hidden', () => {
      setVisibility('visible')
      const apply = vi.fn()
      const coalescer = createRafCoalescer<number>(apply)

      coalescer.push(1)
      expect(apply).not.toHaveBeenCalled()

      setVisibility('hidden')
      coalescer.push(2)

      expect(apply).toHaveBeenCalledOnce()
      expect(apply).toHaveBeenCalledWith(2)

      vi.advanceTimersToNextFrame()
      expect(apply).toHaveBeenCalledOnce()
    })
  })
})
