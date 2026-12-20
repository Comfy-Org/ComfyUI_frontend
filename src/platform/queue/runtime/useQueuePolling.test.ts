import { render } from '@testing-library/vue'
import { nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useQueuePolling } from '@/platform/queue/runtime/useQueuePolling'
import { useQueueStore } from '@/platform/queue/stores/queueStore'

function mountUseQueuePolling() {
  render({
    template: '<div />',
    setup() {
      useQueuePolling()
      return {}
    },
  })
}

describe('useQueuePolling', () => {
  let store: ReturnType<typeof useQueueStore>

  beforeEach(() => {
    store = useQueueStore()
    Object.assign(store, { activeJobsCount: 0 })
    store.isLoading = false
    vi.mocked(store.update).mockResolvedValue(undefined)
  })

  async function finishExternalUpdate() {
    store.isLoading = true
    await nextTick()
    store.isLoading = false
    await nextTick()
  }

  it('does not call update on creation', () => {
    mountUseQueuePolling()
    expect(store.update).not.toHaveBeenCalled()
  })

  it('polls when activeJobsCount is exactly 1', async () => {
    mountUseQueuePolling()

    Object.assign(store, { activeJobsCount: 1 })
    await vi.advanceTimersByTimeAsync(8_000)

    expect(store.update).toHaveBeenCalledOnce()
  })

  it('does not poll when activeJobsCount > 1', async () => {
    mountUseQueuePolling()

    Object.assign(store, { activeJobsCount: 2 })
    await vi.advanceTimersByTimeAsync(16_000)

    expect(store.update).not.toHaveBeenCalled()
  })

  it('stops polling when activeJobsCount drops to 0', async () => {
    Object.assign(store, { activeJobsCount: 1 })
    mountUseQueuePolling()

    Object.assign(store, { activeJobsCount: 0 })
    await vi.advanceTimersByTimeAsync(16_000)

    expect(store.update).not.toHaveBeenCalled()
  })

  it('resets timer when loading completes', async () => {
    Object.assign(store, { activeJobsCount: 1 })
    mountUseQueuePolling()

    await vi.advanceTimersByTimeAsync(5_000)
    expect(store.update).not.toHaveBeenCalled()

    await finishExternalUpdate()

    await vi.advanceTimersByTimeAsync(3_000)
    expect(
      store.update,
      'the reset timer does not fire at the original 8 s mark',
    ).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(5_000)
    expect(store.update, 'fires 8 s after the reset').toHaveBeenCalledOnce()
  })

  it('applies exponential backoff on successive polls', async () => {
    Object.assign(store, { activeJobsCount: 1 })
    mountUseQueuePolling()

    await vi.advanceTimersByTimeAsync(8_000)
    expect(store.update).toHaveBeenCalledTimes(1)

    await finishExternalUpdate()

    await vi.advanceTimersByTimeAsync(11_000)
    expect(store.update).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(
      store.update,
      'the second poll comes 12 s (8 s x 1.5) after the first',
    ).toHaveBeenCalledTimes(2)
  })

  it('skips poll when an update is already in-flight', async () => {
    Object.assign(store, { activeJobsCount: 1 })
    mountUseQueuePolling()

    store.isLoading = true

    await vi.advanceTimersByTimeAsync(8_000)
    expect(store.update).not.toHaveBeenCalled()

    store.isLoading = false

    await vi.advanceTimersByTimeAsync(8_000)
    expect(
      store.update,
      'polling resumes once the in-flight update completes',
    ).toHaveBeenCalledOnce()
  })

  it('resets backoff when activeJobsCount changes', async () => {
    Object.assign(store, { activeJobsCount: 1 })
    mountUseQueuePolling()

    await vi.advanceTimersByTimeAsync(8_000)
    expect(store.update).toHaveBeenCalledTimes(1)

    await finishExternalUpdate()

    Object.assign(store, { activeJobsCount: 0 })
    await nextTick()
    Object.assign(store, { activeJobsCount: 1 })
    await nextTick()

    vi.mocked(store.update).mockClear()
    await vi.advanceTimersByTimeAsync(8_000)
    expect(
      store.update,
      'the backoff is back to 8 s after the count changed',
    ).toHaveBeenCalledOnce()
  })
})
