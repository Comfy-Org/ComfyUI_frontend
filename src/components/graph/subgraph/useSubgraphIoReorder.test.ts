import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import type { EffectScope } from 'vue'

import { useSubgraphIoReorder } from './useSubgraphIoReorder'

const ROW_PX = 50
const ROW_COUNT = 24
const LIST = new DOMRect(0, 100, 300, 400)

function createRow(index: number) {
  const row = document.createElement('div')
  vi.spyOn(row, 'offsetTop', 'get').mockReturnValue(index * ROW_PX)
  vi.spyOn(row, 'offsetHeight', 'get').mockReturnValue(ROW_PX)
  return row
}

function pointer(type: 'pointermove' | 'pointerup', clientY: number) {
  window.dispatchEvent(new PointerEvent(type, { clientY }))
}

describe('useSubgraphIoReorder', () => {
  let scope: EffectScope

  beforeEach(() => {
    vi.useFakeTimers()
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
  })

  function setup({ scrolls }: { scrolls: boolean }) {
    const element = document.createElement('div')
    vi.spyOn(element, 'offsetHeight', 'get').mockReturnValue(LIST.height)
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(LIST)
    const list = shallowRef<HTMLElement | null>(element)
    const rows = Array.from({ length: ROW_COUNT }, (_, i) => createRow(i))
    const onReorder = vi.fn()
    const reorder = scope.run(() =>
      useSubgraphIoReorder(
        () => rows,
        list,
        () => ({ first: 0, last: ROW_COUNT - 1 }),
        onReorder,
        scrolls ? list : undefined,
      ),
    )!
    const grab = (index: number, clientY: number) =>
      reorder.startDrag(
        new PointerEvent('pointerdown', { button: 0, clientY }),
        index,
      )
    return { element, grab, onReorder }
  }

  it('scrolls down while a row is held near the bottom edge, and drops it there', () => {
    const { element, grab, onReorder } = setup({ scrolls: true })
    grab(1, 175)
    pointer('pointermove', 495)
    vi.advanceTimersByTime(500)
    expect(element.scrollTop).toBeGreaterThan(300)

    pointer('pointerup', 495)
    expect(onReorder).toHaveBeenCalledOnce()
    expect(onReorder.mock.calls[0][1]).toBeGreaterThan(12)

    const dropped = element.scrollTop
    vi.advanceTimersByTime(500)
    expect(element.scrollTop).toBe(dropped)
  })

  it('scrolls up near the top edge', () => {
    const { element, grab } = setup({ scrolls: true })
    element.scrollTop = 600
    grab(16, 325)
    pointer('pointermove', 105)
    vi.advanceTimersByTime(300)
    expect(element.scrollTop).toBeLessThan(600)
  })

  it.for([
    { name: 'away from the edges', scrolls: true, clientY: 300 },
    { name: 'without a scroller', scrolls: false, clientY: 495 },
  ])('does not scroll $name', ({ scrolls, clientY }) => {
    const { element, grab } = setup({ scrolls })
    grab(1, 175)
    pointer('pointermove', clientY)
    vi.advanceTimersByTime(500)
    expect(element.scrollTop).toBe(0)
  })
})
