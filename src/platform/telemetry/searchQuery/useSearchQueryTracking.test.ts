import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EffectScope, Ref } from 'vue'
import { effectScope, ref } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'

vi.mock(import('@comfyorg/telemetry'))

import { useSearchQueryTracking } from './useSearchQueryTracking'

describe('useSearchQueryTracking', () => {
  const scopes: EffectScope[] = []

  function track(
    query: Ref<string>,
    results: Ref<{ length: number }>
  ): EffectScope {
    const scope = effectScope()
    scope.run(() => {
      useSearchQueryTracking('node_sidebar', query, results)
    })
    scopes.push(scope)
    return scope
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    scopes.forEach((s) => s.stop())
    scopes.length = 0
  })

  it('fires with surface, trimmed query, length, and result_count', async () => {
    const query = ref('')
    const results = ref<string[]>(['a', 'b', 'c'])
    track(query, results)
    query.value = '  hello  '
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
      surface: 'node_sidebar',
      query: 'hello',
      query_length: 5,
      result_count: 3,
      has_results: true
    })
  })

  it('sets has_results false when results are empty', async () => {
    const query = ref('')
    const results = ref<string[]>([])
    track(query, results)
    query.value = 'nothingmatches'
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
      surface: 'node_sidebar',
      query: 'nothingmatches',
      query_length: 14,
      result_count: 0,
      has_results: false
    })
  })

  it('waits for the results to be ready, then sends the final count once', async () => {
    const query = ref('')
    const results = ref<string[]>([])
    const ready = ref(true)
    const scope = effectScope()
    scope.run(() => {
      useSearchQueryTracking('templates', query, results, ready)
    })
    scopes.push(scope)

    ready.value = false
    query.value = 'flux'
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).not.toHaveBeenCalled()

    results.value = ['a', 'b']
    ready.value = true
    await vi.advanceTimersByTimeAsync(0)
    ready.value = false
    ready.value = true
    await vi.advanceTimersByTimeAsync(0)

    expect(useTelemetry()?.trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
      surface: 'templates',
      query: 'flux',
      query_length: 4,
      result_count: 2,
      has_results: true
    })
  })

  it('drops a waiting search when a newer one starts', async () => {
    const query = ref('')
    const ready = ref(false)
    const scope = effectScope()
    scope.run(() => {
      useSearchQueryTracking('templates', query, ref(['a']), ready)
    })
    scopes.push(scope)

    query.value = 'flux'
    await vi.advanceTimersByTimeAsync(500)
    query.value = 'wan'
    ready.value = true
    await vi.advanceTimersByTimeAsync(0)

    expect(useTelemetry()?.trackSearchQuery).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ query: 'wan' })
    )
  })

  it('skips empty queries', async () => {
    const query = ref('seed')
    const results = ref<string[]>(['a', 'b'])
    track(query, results)
    query.value = '   '
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).not.toHaveBeenCalled()
  })

  it('cancels a pending debounced call when the scope is disposed', async () => {
    const query = ref('')
    const results = ref<string[]>(['a', 'b'])
    const scope = track(query, results)
    query.value = 'hello'
    scope.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).not.toHaveBeenCalled()
  })

  it('truncates query to 100 chars while preserving original length', async () => {
    const query = ref('')
    const results = ref<string[]>(['a'])
    track(query, results)
    const long = 'x'.repeat(250)
    query.value = long
    await vi.advanceTimersByTimeAsync(500)
    expect(useTelemetry()?.trackSearchQuery).toHaveBeenCalledExactlyOnceWith({
      surface: 'node_sidebar',
      query: 'x'.repeat(100),
      query_length: 250,
      result_count: 1,
      has_results: true
    })
  })
})
