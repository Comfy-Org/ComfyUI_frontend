import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { useCanvasResize } from './useCanvasResize'

describe('useCanvasResize', () => {
  let observers: FakeResizeObserver[]

  class FakeResizeObserver {
    readonly observed = new Set<Element>()
    disconnected = false
    constructor(readonly callback: ResizeObserverCallback) {
      observers.push(this)
    }
    observe(target: Element) {
      this.observed.add(target)
    }
    unobserve(target: Element) {
      this.observed.delete(target)
    }
    disconnect() {
      this.disconnected = true
      this.observed.clear()
    }
    notify(target: Element) {
      this.callback(
        [fromPartial<ResizeObserverEntry>({ target })],
        fromPartial<ResizeObserver>(this),
      )
    }
  }

  beforeEach(() => {
    observers = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })

  it('resizes the observed canvas when its CSS size changes', async () => {
    const canvas = document.createElement('canvas')
    const onResize = vi.fn()
    const stop = useCanvasResize(shallowRef(canvas), onResize)
    await nextTick()

    const [observer] = observers
    expect(observer.observed.has(canvas)).toBe(true)
    observer.notify(canvas)

    expect(onResize).toHaveBeenCalledExactlyOnceWith(canvas)
    stop()
  })

  it('ignores entries whose target is not a canvas', async () => {
    const onResize = vi.fn()
    const stop = useCanvasResize(
      shallowRef(document.createElement('canvas')),
      onResize,
    )
    await nextTick()

    observers[0].notify(document.createElement('div'))

    expect(onResize).not.toHaveBeenCalled()
    stop()
  })

  it('stops observing once stopped, even when registered outside any scope', async () => {
    const stop = useCanvasResize(
      shallowRef(document.createElement('canvas')),
      vi.fn(),
    )
    await nextTick()

    stop()

    expect(observers.every((observer) => observer.disconnected)).toBe(true)
  })
})
