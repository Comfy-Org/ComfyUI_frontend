import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useSteadyLoading } from './useSteadyLoading'

function setup(loading: boolean) {
  vi.useFakeTimers()
  const isLoading = ref(loading)
  const scope = effectScope()
  const shown = scope.run(() =>
    useSteadyLoading(isLoading, { delayMs: 150, minVisibleMs: 200 })
  )!
  return { isLoading, shown, stop: () => scope.stop() }
}

describe('useSteadyLoading', () => {
  it('never shows a load that finishes within the delay', async () => {
    const { isLoading, shown } = setup(true)

    await vi.advanceTimersByTimeAsync(100)
    isLoading.value = false
    await vi.advanceTimersByTimeAsync(500)

    expect(shown.value).toBe(false)
  })

  it('shows a load that outlasts the delay', async () => {
    const { shown } = setup(true)

    await vi.advanceTimersByTimeAsync(149)
    expect(shown.value).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(shown.value).toBe(true)
  })

  it('keeps a shown load up for the minimum time', async () => {
    const { isLoading, shown } = setup(true)

    await vi.advanceTimersByTimeAsync(160)
    isLoading.value = false
    await nextTick()
    expect(shown.value).toBe(true)

    await vi.advanceTimersByTimeAsync(189)
    expect(shown.value).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(shown.value).toBe(false)
  })

  it('leaves no timer behind when its scope ends mid-delay', async () => {
    const { shown, stop } = setup(true)

    stop()
    await vi.advanceTimersByTimeAsync(500)

    expect(shown.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
