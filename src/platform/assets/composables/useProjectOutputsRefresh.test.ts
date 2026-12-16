import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import {
  PROJECT_OUTPUTS_REFRESH_MS,
  useProjectOutputsRefresh
} from '@/platform/assets/composables/useProjectOutputsRefresh'

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useProjectOutputsRefresh', () => {
  let scope: ReturnType<typeof effectScope>

  beforeEach(() => {
    vi.useFakeTimers()
    setVisibility('visible')
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    setVisibility('visible')
  })

  it('reloads the newest outputs on an interval while active and visible', () => {
    const loadNew = vi.fn()
    scope.run(() => useProjectOutputsRefresh(() => true, loadNew))

    expect(loadNew).not.toHaveBeenCalled()
    vi.advanceTimersByTime(PROJECT_OUTPUTS_REFRESH_MS)
    expect(loadNew).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(PROJECT_OUTPUTS_REFRESH_MS)
    expect(loadNew).toHaveBeenCalledTimes(2)
  })

  it('does not reload while inactive', () => {
    const loadNew = vi.fn()
    scope.run(() => useProjectOutputsRefresh(() => false, loadNew))

    vi.advanceTimersByTime(PROJECT_OUTPUTS_REFRESH_MS * 3)
    expect(loadNew).not.toHaveBeenCalled()
  })

  it('stops when it turns inactive', async () => {
    const loadNew = vi.fn()
    const active = ref(true)
    scope.run(() => useProjectOutputsRefresh(active, loadNew))

    active.value = false
    await nextTick()
    vi.advanceTimersByTime(PROJECT_OUTPUTS_REFRESH_MS * 3)
    expect(loadNew).not.toHaveBeenCalled()
  })

  it('pauses while the page is hidden and reloads when it is shown again', async () => {
    const loadNew = vi.fn()
    scope.run(() => useProjectOutputsRefresh(() => true, loadNew))

    setVisibility('hidden')
    await nextTick()
    vi.advanceTimersByTime(PROJECT_OUTPUTS_REFRESH_MS * 3)
    expect(loadNew).not.toHaveBeenCalled()

    setVisibility('visible')
    await nextTick()
    expect(loadNew).toHaveBeenCalledTimes(1)
  })
})
