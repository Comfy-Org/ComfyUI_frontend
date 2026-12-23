import { render } from '@testing-library/vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import { useTransformSettling } from '@/renderer/core/layout/transform/useTransformSettling'

describe('useTransformSettling', () => {
  let element: HTMLDivElement

  beforeEach(() => {
    element = document.createElement('div')
    document.body.appendChild(element)
  })

  afterEach(() => {
    document.body.removeChild(element)
  })

  it('should track wheel events and settle after delay', async () => {
    const { isTransforming } = useTransformSettling(element, {
      settleDelay: 200,
    })

    expect(isTransforming.value).toBe(false)

    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    await nextTick()

    expect(isTransforming.value).toBe(true)

    vi.advanceTimersByTime(100)
    expect(isTransforming.value).toBe(true)

    vi.advanceTimersByTime(150)
    expect(isTransforming.value).toBe(false)
  })

  it('should reset settle timer on subsequent wheel events', async () => {
    const { isTransforming } = useTransformSettling(element, {
      settleDelay: 300,
    })

    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    await nextTick()
    expect(isTransforming.value).toBe(true)

    vi.advanceTimersByTime(200)
    expect(isTransforming.value).toBe(true)

    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    await nextTick()

    vi.advanceTimersByTime(200)
    expect(isTransforming.value).toBe(true)

    vi.advanceTimersByTime(100)
    expect(isTransforming.value).toBe(false)
  })

  it('should track pointer drag as pan interaction', async () => {
    const { isTransforming } = useTransformSettling(element, {
      settleDelay: 200,
    })

    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    await nextTick()

    expect(isTransforming.value).toBe(true)

    element.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    vi.advanceTimersByTime(200)

    expect(isTransforming.value).toBe(false)
  })

  it('should not treat right-click as pan', async () => {
    const { isTransforming } = useTransformSettling(element, {
      settleDelay: 200,
    })

    element.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 2 }),
    )
    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    await nextTick()

    expect(isTransforming.value).toBe(false)
  })

  it('should not track pointermove without pointerdown', async () => {
    const { isTransforming } = useTransformSettling(element)

    element.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
    await nextTick()

    expect(isTransforming.value).toBe(false)
  })

  it('should work with ref target', async () => {
    const targetRef = ref<HTMLElement | null>(null)
    const { isTransforming } = useTransformSettling(targetRef, {
      settleDelay: 200,
    })

    expect(isTransforming.value).toBe(false)

    targetRef.value = element
    await nextTick()

    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    await nextTick()
    expect(isTransforming.value).toBe(true)

    vi.advanceTimersByTime(200)
    expect(isTransforming.value).toBe(false)
  })

  it('should use capture phase for events', async () => {
    const captureHandler = vi.fn()
    const bubbleHandler = vi.fn()

    element.addEventListener('wheel', captureHandler, true)
    element.addEventListener('wheel', bubbleHandler, false)

    const { isTransforming } = useTransformSettling(element)

    const child = document.createElement('div')
    element.appendChild(child)

    child.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    await nextTick()

    expect(captureHandler).toHaveBeenCalled()
    expect(isTransforming.value).toBe(true)

    element.removeEventListener('wheel', captureHandler, true)
    element.removeEventListener('wheel', bubbleHandler, false)
  })

  it('should clean up event listeners when component unmounts', async () => {
    const removeEventListenerSpy = vi.spyOn(element, 'removeEventListener')

    const TestComponent = {
      setup() {
        const { isTransforming } = useTransformSettling(element)
        return { isTransforming }
      },
      template: '<div>{{ isTransforming }}</div>',
    }

    const { unmount } = render(TestComponent)
    await nextTick()

    unmount()

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'wheel',
      expect.any(Function),
      expect.objectContaining({ capture: true }),
    )
  })

  it('should use passive listeners when specified', async () => {
    const addEventListenerSpy = vi.spyOn(element, 'addEventListener')

    useTransformSettling(element, {
      passive: true,
    })

    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'wheel',
      expect.any(Function),
      expect.objectContaining({ passive: true, capture: true }),
    )
  })
})
