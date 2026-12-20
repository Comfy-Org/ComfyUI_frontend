import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useCachedRequest } from '@/composables/useCachedRequest'

describe('useCachedRequest', () => {
  let mockRequestFn: (params: unknown, signal?: AbortSignal) => Promise<unknown>
  let abortSpy: () => void

  beforeEach(() => {
    abortSpy = vi.fn()

    vi.stubGlobal(
      'AbortController',
      class MockAbortController {
        signal = { aborted: false }
        abort = abortSpy
      },
    )

    mockRequestFn = vi.fn(async (params: unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 8))

      if (params === null) return null

      return { data: `Result for ${JSON.stringify(params)}` }
    })
  })

  it('should cache results and not repeat calls with the same params', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    const result1 = await cachedRequest.call({ id: 1 })
    expect(result1).toEqual({ data: 'Result for {"id":1}' })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    const result2 = await cachedRequest.call({ id: 1 })
    expect(result2).toEqual({ data: 'Result for {"id":1}' })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    const result3 = await cachedRequest.call({ id: 2 })
    expect(result3).toEqual({ data: 'Result for {"id":2}' })
    expect(mockRequestFn).toHaveBeenCalledTimes(2)
  })

  it('should deduplicate in-flight requests with the same params', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    const promise1 = cachedRequest.call({ id: 1 })
    const promise2 = cachedRequest.call({ id: 1 })

    const [result1, result2] = await Promise.all([promise1, promise2])

    expect(result1).toEqual({ data: 'Result for {"id":1}' })
    expect(result2).toEqual({ data: 'Result for {"id":1}' })

    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })

  it('should not repeat requests that throw errors', async () => {
    const errorMockFn = vi.fn(async () => {
      throw new Error('Test error')
    })

    const cachedRequest = useCachedRequest(errorMockFn)

    const result = await cachedRequest.call({ id: 1 })

    expect(result).toBeNull()
    expect(errorMockFn).toHaveBeenCalledTimes(1)

    const result2 = await cachedRequest.call({ id: 1 })
    expect(result2).toBeNull()

    expect(errorMockFn).toHaveBeenCalledTimes(1)
  })

  it('should evict least recently used entries when cache exceeds maxSize', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn, { maxSize: 2 })

    await cachedRequest.call({ id: 1 })
    await cachedRequest.call({ id: 2 })
    await cachedRequest.call({ id: 3 })
    await cachedRequest.call({ id: 4 })

    expect(mockRequestFn).toHaveBeenCalledTimes(4)

    await cachedRequest.call({ id: 1 })
    expect(mockRequestFn).toHaveBeenCalledTimes(5)

    await cachedRequest.call({ id: 1 })
    await cachedRequest.call({ id: 4 })
    expect(mockRequestFn).toHaveBeenCalledTimes(5)
  })

  it('should not repeat calls with same params in different order', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    await cachedRequest.call({ a: 1, b: 2 })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    await cachedRequest.call({ b: 2, a: 1 })

    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })

  it('should use custom cache key function if provided', async () => {
    const cacheKeyFn = (params: unknown) => {
      if (typeof params !== 'object' || params === null) return String(params)
      return JSON.stringify(
        Object.keys(params as Record<string, unknown>)
          .sort()
          .reduce(
            (acc, key) => ({
              ...acc,
              [key]: (params as Record<string, unknown>)[key],
            }),
            {},
          ),
      )
    }

    const cachedRequest = useCachedRequest(mockRequestFn, { cacheKeyFn })

    const result1 = await cachedRequest.call({ a: 1, b: 2 })
    expect(result1).toEqual({ data: 'Result for {"a":1,"b":2}' })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    const result2 = await cachedRequest.call({ b: 2, a: 1 })
    expect(result2).toEqual({ data: 'Result for {"a":1,"b":2}' })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })

  it('should abort requests when cancel is called', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    const promise = cachedRequest.call({ id: 1 })

    cachedRequest.cancel()

    expect(abortSpy).toHaveBeenCalled()

    const result = await promise
    expect(
      result,
      'the mocked AbortController does not abort, so the request still resolves',
    ).toEqual({ data: 'Result for {"id":1}' })
  })

  it('should clear the cache when clear is called', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    await cachedRequest.call({ id: 1 })
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    cachedRequest.clear()

    await cachedRequest.call({ id: 1 })

    expect(mockRequestFn).toHaveBeenCalledTimes(2)
  })

  it('evicts only the entry for the given params', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)
    await cachedRequest.call({ id: 1 })
    await cachedRequest.call({ id: 2 })

    cachedRequest.evict({ id: 1 })
    await cachedRequest.call({ id: 1 })
    await cachedRequest.call({ id: 2 })

    expect(mockRequestFn).toHaveBeenCalledTimes(3)
    expect(mockRequestFn).toHaveBeenLastCalledWith({ id: 1 }, expect.anything())
  })

  it('should handle null results correctly', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    const result = await cachedRequest.call(null)
    expect(result).toBeNull()
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    const result2 = await cachedRequest.call(null)
    expect(result2).toBeNull()

    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })

  it('should handle string params correctly', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    await cachedRequest.call('string-param')
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    await cachedRequest.call('string-param')
    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })

  it('should handle number params correctly', async () => {
    const cachedRequest = useCachedRequest(mockRequestFn)

    await cachedRequest.call(123)
    expect(mockRequestFn).toHaveBeenCalledTimes(1)

    await cachedRequest.call(123)
    expect(mockRequestFn).toHaveBeenCalledTimes(1)
  })
})
