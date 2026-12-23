import type { WebSession } from '@comfyorg/account-core/webSession'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import type {
  WebSessionRequestScope,
  WebSessionRequests,
} from '@comfyorg/api-client/webSessionFetch'
import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import type { IWidget } from '@comfyorg/litegraph/litegraph'
import {
  LGraph,
  LGraphNode,
  isComboWidget,
} from '@comfyorg/litegraph/litegraph'
import type { RemoteWidgetConfig } from '@comfyorg/object-info-parser'
import { fromPartial } from '@total-typescript/shoehorn'
import axios, { AxiosHeaders } from 'axios'
import type { AxiosResponse } from 'axios'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useRemoteWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useRemoteWidget'
import { api } from '@/scripts/api'

function createMockWidget(overrides: Partial<IWidget> = {}): IWidget {
  const widget = fromPartial<IWidget>({
    name: 'test_widget',
    type: 'text',
    value: '',
    options: {},
  })
  return Object.assign(widget, overrides)
}

const mockCloudAuth = vi.hoisted(() => ({
  isCloud: false,
  authHeader: null as AuthHeader | null,
}))

vi.mock(import('axios'), { spy: true })
vi.mock(import('firebase/auth'), { spy: true })

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockCloudAuth.isCloud
  },
}))

const FIRST_BACKOFF = 1000 // backoff is 1s on first retry
const DEFAULT_VALUE = 'Loading...'

function createMockConfig(overrides = {}): RemoteWidgetConfig {
  return {
    route: `/api/test/${Date.now()}${Math.random().toString(36).substring(2, 15)}`,
    refresh: 0,
    ...overrides,
  }
}

const createMockOptions = (inputOverrides = {}) => ({
  remoteConfig: createMockConfig(inputOverrides),
  defaultValue: DEFAULT_VALUE,
  node: createMockLGraphNode({
    addWidget: vi.fn(() => createMockWidget()),
    onRemoved: undefined,
  }),
  widget: createMockWidget(),
})

function mockAxiosResponse(data: unknown, status = 200) {
  const response: AxiosResponse<unknown> = {
    data,
    status,
    statusText: '',
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  }
  vi.mocked(axios.get).mockResolvedValueOnce(response)
}

function mockAxiosError(error: Error | string) {
  const err = error instanceof Error ? error : new Error(error)
  vi.mocked(axios.get).mockRejectedValueOnce(err)
}

function createHookWithData(data: unknown, inputOverrides = {}) {
  mockAxiosResponse(data)
  const hook = useRemoteWidget(createMockOptions(inputOverrides))
  return hook
}

async function setupHookWithResponse(data: unknown, inputOverrides = {}) {
  const hook = createHookWithData(data, inputOverrides)
  const result = await getResolvedValue(hook)
  return { hook, result }
}

async function getResolvedValue(hook: ReturnType<typeof useRemoteWidget>) {
  // Create a promise that resolves when the fetch is complete
  const responsePromise = new Promise<void>((resolve) => {
    hook.getValue(() => resolve())
  })
  await responsePromise
  return hook.getCachedValue()
}

beforeEach(() => {
  stubFirebaseAuthHarness()
  vi.mocked(useAuthStore().getAuthHeader).mockImplementation(
    async () => mockCloudAuth.authHeader,
  )
})

describe('useRemoteWidget', () => {
  describe('initialization', () => {
    it('preserves a saved non-first option and initializes its callback once', async () => {
      const options = createMockOptions({ control_after_refresh: 'first' })
      options.widget.callback = vi.fn()
      const hook = useRemoteWidget(options)
      options.widget.value = 'optionB'
      mockAxiosResponse(['optionA', 'optionB'])

      await getResolvedValue(hook)
      await getResolvedValue(hook)

      expect(options.widget.value).toBe('optionB')
      expect(options.widget.callback).toHaveBeenCalledWith('optionB')
      expect(options.widget.callback).toHaveBeenCalledTimes(1)
    })

    it('selects the first option when the saved value is unavailable', async () => {
      const options = createMockOptions()
      options.widget = createMockWidget({
        value: 'unavailable',
        callback: vi.fn(),
      })
      const hook = useRemoteWidget(options)
      mockAxiosResponse(['optionA', 'optionB'])

      await getResolvedValue(hook)

      expect(options.widget.value).toBe('optionA')
      expect(options.widget.callback).toHaveBeenCalledWith('optionA')
    })

    it('should create hook with default values', () => {
      const hook = useRemoteWidget(createMockOptions())
      expect(hook.getCachedValue()).toBeUndefined()
      expect(hook.getValue()).toBe('Loading...')
    })

    it('should generate consistent cache keys', () => {
      const options = createMockOptions()
      const hook1 = useRemoteWidget(options)
      const hook2 = useRemoteWidget(options)
      expect(hook1.cacheKey).toBe(hook2.cacheKey)
    })

    it('should handle query params in cache key', () => {
      const hook1 = useRemoteWidget(
        createMockOptions({ query_params: { a: 1 } }),
      )
      const hook2 = useRemoteWidget(
        createMockOptions({ query_params: { a: 2 } }),
      )
      expect(hook1.cacheKey).not.toBe(hook2.cacheKey)
    })
  })

  describe('fetchOptions', () => {
    it('should fetch data successfully', async () => {
      const mockData = ['optionA', 'optionB']
      const { hook, result } = await setupHookWithResponse(mockData)
      expect(result).toEqual(mockData)
      expect(axios.get).toHaveBeenCalledWith(
        hook.cacheKey.split(';')[0], // Get the route part from cache key
        expect.any(Object),
      )
    })

    it('should use response_key if provided', async () => {
      const mockResponse = { items: ['optionB', 'optionA', 'optionC'] }
      const { result } = await setupHookWithResponse(mockResponse, {
        response_key: 'items',
      })
      expect(result).toEqual(mockResponse.items)
    })

    it('should cache successful responses', async () => {
      const mockData = ['optionA', 'optionB', 'optionC', 'optionD']
      const { hook } = await setupHookWithResponse(mockData)
      const entry = hook.getCacheEntry()

      expect(entry?.data).toEqual(mockData)
      expect(entry?.error).toBeNull()
    })

    it('should handle fetch errors', async () => {
      const error = new Error('Network error')
      mockAxiosError(error)

      const { hook } = await setupHookWithResponse([])

      const entry = hook.getCacheEntry()
      expect(entry?.error).toBeTruthy()
      expect(entry?.lastErrorTime).toBeDefined()
    })

    it('should handle empty array responses', async () => {
      const options = createMockOptions()
      options.widget.value = 'unavailable'
      const hook = useRemoteWidget(options)
      mockAxiosResponse([])

      const result = await getResolvedValue(hook)

      expect(result).toEqual([])
      expect(options.widget.value).toBe(DEFAULT_VALUE)
    })

    it('should handle malformed response data', async () => {
      const hook = useRemoteWidget(createMockOptions())

      mockAxiosResponse(null)
      const data1 = hook.getValue()

      mockAxiosResponse(undefined)
      const data2 = hook.getValue()

      expect(data1).toBe(DEFAULT_VALUE)
      expect(data2).toBe(DEFAULT_VALUE)
    })

    it('should handle non-200 status codes', async () => {
      mockAxiosError('Request failed with status code 404')

      const { hook } = await setupHookWithResponse([])
      const entry = hook.getCacheEntry()
      expect(entry?.error?.message).toBe('Request failed with status code 404')
    })
  })

  describe('refresh behavior', () => {
    describe('permanent widgets (no refresh)', () => {
      it('permanent widgets should not attempt fetch after initialization', async () => {
        const mockData = ['data that is permanent after initialization']
        const { hook } = await setupHookWithResponse(mockData)

        await getResolvedValue(hook)
        await getResolvedValue(hook)

        expect(axios.get).toHaveBeenCalledTimes(1)
      })

      it('permanent widgets should re-fetch if refreshValue is called', async () => {
        const mockData = ['data that is permanent after initialization']
        const { hook } = await setupHookWithResponse(mockData)

        await getResolvedValue(hook)
        expect(hook.getCachedValue()).toEqual(mockData)

        const refreshedData = ['data that user forced to be fetched']
        mockAxiosResponse(refreshedData)

        hook.refreshValue()

        // Wait for cache to update with refreshed data
        await vi.waitFor(() => {
          expect(hook.getCachedValue()).toEqual(refreshedData)
        })

        expect(axios.get).toHaveBeenCalledTimes(2)
      })

      it('permanent widgets should still retry if request fails', async () => {
        mockAxiosError('Network error')

        const hook = useRemoteWidget(createMockOptions())
        await getResolvedValue(hook)
        expect(axios.get).toHaveBeenCalledTimes(1)

        vi.advanceTimersByTime(FIRST_BACKOFF)
        const secondData = await getResolvedValue(hook)
        expect(secondData).toBe('Loading...')
        expect(axios.get).toHaveBeenCalledTimes(2)
      })

      it('should treat empty refresh field as permanent', async () => {
        const { hook } = await setupHookWithResponse(['data that is permanent'])

        await getResolvedValue(hook)
        await getResolvedValue(hook)

        expect(axios.get).toHaveBeenCalledTimes(1)
      })
    })

    it('should refresh when data is stale', async () => {
      const refresh = 256
      const mockData1 = ['option1']
      const mockData2 = ['option2']

      const { hook } = await setupHookWithResponse(mockData1, { refresh })
      mockAxiosResponse(mockData2)

      vi.advanceTimersByTime(refresh)
      const newData = await getResolvedValue(hook)

      expect(newData).toEqual(mockData2)
      expect(axios.get).toHaveBeenCalledTimes(2)
    })

    it('should not refresh when data is not stale', async () => {
      const { hook } = await setupHookWithResponse(['option1'], {
        refresh: 512,
      })

      vi.advanceTimersByTime(128)
      await getResolvedValue(hook)

      expect(axios.get).toHaveBeenCalledTimes(1)
    })

    it('should use backoff instead of refresh after error', async () => {
      const refresh = 4096
      const { hook } = await setupHookWithResponse(['first success'], {
        refresh,
      })

      mockAxiosError('Network error')
      vi.advanceTimersByTime(refresh)
      await getResolvedValue(hook)
      expect(axios.get).toHaveBeenCalledTimes(2)

      mockAxiosResponse(['second success'])
      vi.advanceTimersByTime(FIRST_BACKOFF)
      const thirdData = await getResolvedValue(hook)
      expect(thirdData).toEqual(['second success'])
      expect(axios.get).toHaveBeenCalledTimes(3)
    })

    it('should use last valid value after error', async () => {
      const refresh = 4096
      const { hook } = await setupHookWithResponse(['a valid value'], {
        refresh,
      })

      mockAxiosError('Network error')
      vi.advanceTimersByTime(refresh)
      const secondData = await getResolvedValue(hook)

      expect(secondData).toEqual(['a valid value'])
      expect(axios.get).toHaveBeenCalledTimes(2)
    })
  })

  describe('error handling and backoff', () => {
    it('should implement exponential backoff on errors', async () => {
      mockAxiosError('Network error')

      const hook = useRemoteWidget(createMockOptions())
      await getResolvedValue(hook)
      const entry1 = hook.getCacheEntry()
      expect(entry1?.error).toBeTruthy()

      await getResolvedValue(hook)
      expect(axios.get).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(500)
      await getResolvedValue(hook)
      expect(axios.get).toHaveBeenCalledTimes(1) // Still backing off

      vi.advanceTimersByTime(3000)
      await getResolvedValue(hook)
      expect(axios.get).toHaveBeenCalledTimes(2)
      expect(entry1?.data).toBeDefined()
    })

    it('should reset error state on successful fetch', async () => {
      mockAxiosError('Network error')
      const hook = useRemoteWidget(createMockOptions())
      const firstData = await getResolvedValue(hook)
      expect(firstData).toBe('Loading...')

      vi.advanceTimersByTime(3000)
      mockAxiosResponse(['option1'])
      const secondData = await getResolvedValue(hook)
      expect(secondData).toEqual(['option1'])

      const entry = hook.getCacheEntry()
      expect(entry?.error).toBeNull()
      expect(entry?.retryCount).toBe(0)
    })

    it('should save successful data after backoff', async () => {
      mockAxiosError('Network error')
      const hook = useRemoteWidget(createMockOptions())
      await getResolvedValue(hook)
      const entry1 = hook.getCacheEntry()
      expect(entry1?.error).toBeTruthy()

      vi.advanceTimersByTime(3000)
      mockAxiosResponse(['success after backoff'])
      const secondData = await getResolvedValue(hook)
      expect(secondData).toEqual(['success after backoff'])

      const entry2 = hook.getCacheEntry()
      expect(entry2?.error).toBeNull()
      expect(entry2?.retryCount).toBe(0)
    })

    it('should save successful data after multiple backoffs', async () => {
      mockAxiosError('Network error')
      mockAxiosError('Network error')
      mockAxiosError('Network error')
      const hook = useRemoteWidget(createMockOptions())
      await getResolvedValue(hook)
      const entry1 = hook.getCacheEntry()
      expect(entry1?.error).toBeTruthy()

      vi.advanceTimersByTime(3000)
      const secondData = await getResolvedValue(hook)
      expect(secondData).toBe('Loading...')
      expect(entry1?.error).toBeDefined()

      vi.advanceTimersByTime(9000)
      const thirdData = await getResolvedValue(hook)
      expect(thirdData).toBe('Loading...')
      expect(entry1?.error).toBeDefined()

      vi.advanceTimersByTime(120_000)
      mockAxiosResponse(['success after multiple backoffs'])
      const fourthData = await getResolvedValue(hook)
      expect(fourthData).toEqual(['success after multiple backoffs'])

      const entry2 = hook.getCacheEntry()
      expect(entry2?.error).toBeNull()
      expect(entry2?.retryCount).toBe(0)
    })
  })

  describe('cache management', () => {
    it('should clear cache entries', async () => {
      const { hook } = await setupHookWithResponse(['to be cleared'])
      expect(hook.getCachedValue()).toBeDefined()

      hook.refreshValue()
      expect(hook.getCachedValue()).toBe(DEFAULT_VALUE)
    })

    it('should prevent duplicate in-flight requests', async () => {
      const mockData = ['non-duplicate']
      mockAxiosResponse(mockData)

      const hook = useRemoteWidget(createMockOptions())

      // Start two concurrent getValue calls
      const promise1 = new Promise<void>((resolve) => {
        hook.getValue(() => resolve())
      })
      const promise2 = new Promise<void>((resolve) => {
        hook.getValue(() => resolve())
      })

      // Wait for both e
      await Promise.all([promise1, promise2])

      // Both should see the same cached data
      expect(hook.getCachedValue()).toEqual(mockData)
      // Only one axios call should have been made
      expect(axios.get).toHaveBeenCalledTimes(1)
    })
  })

  describe('concurrent access and multiple instances', () => {
    it('should handle concurrent hook instances with same route', async () => {
      mockAxiosResponse(['shared data'])
      const options = createMockOptions()
      const hook1 = useRemoteWidget(options)
      const hook2 = useRemoteWidget(options)

      // Since they have the same route, only one request will be made
      await Promise.all([getResolvedValue(hook1), getResolvedValue(hook2)])

      const data1 = hook1.getValue()
      const data2 = hook2.getValue()

      expect(data1).toEqual(['shared data'])
      expect(data2).toEqual(['shared data'])
      expect(axios.get).toHaveBeenCalledTimes(1)
      expect(hook1.getCachedValue()).toBe(hook2.getCachedValue())
    })

    it('should use shared cache across multiple hooks', async () => {
      mockAxiosResponse(['shared data'])
      const options = createMockOptions()
      const hook1 = useRemoteWidget(options)
      const hook2 = useRemoteWidget(options)
      const hook3 = useRemoteWidget(options)
      const hook4 = useRemoteWidget(options)

      const data1 = await getResolvedValue(hook1)
      const data2 = await getResolvedValue(hook2)
      const data3 = await getResolvedValue(hook3)
      const data4 = await getResolvedValue(hook4)

      expect(data1).toEqual(['shared data'])
      expect(data2).toBe(data1)
      expect(data3).toBe(data1)
      expect(data4).toBe(data1)
      expect(axios.get).toHaveBeenCalledTimes(1)
      expect(hook1.getCachedValue()).toBe(hook2.getCachedValue())
      expect(hook2.getCachedValue()).toBe(hook3.getCachedValue())
      expect(hook3.getCachedValue()).toBe(hook4.getCachedValue())
    })

    it('should handle rapid cache clearing during fetch', async () => {
      let resolvePromise: (value: { data: unknown; status?: number }) => void
      const delayedPromise = new Promise<{ data: unknown; status?: number }>(
        (resolve) => {
          resolvePromise = resolve
        },
      )

      vi.mocked(axios.get).mockImplementationOnce(() => delayedPromise)

      const hook = useRemoteWidget(createMockOptions())
      hook.getValue()
      hook.refreshValue()

      resolvePromise!({ data: ['delayed data'] })
      const data = await getResolvedValue(hook)

      // The value should be the default value because the refreshValue
      // clears the cache and the fetch is aborted
      expect(data).toEqual(DEFAULT_VALUE)
      expect(hook.getCachedValue()).toBe(DEFAULT_VALUE)
    })

    it('should handle widget destroyed during fetch', async () => {
      let resolvePromise: (value: { data: unknown; status?: number }) => void
      const delayedPromise = new Promise<{ data: unknown; status?: number }>(
        (resolve) => {
          resolvePromise = resolve
        },
      )

      vi.mocked(axios.get).mockImplementationOnce(() => delayedPromise)

      let hook: ReturnType<typeof useRemoteWidget> | null =
        useRemoteWidget(createMockOptions())
      const fetchPromise = hook.getValue()

      hook = null

      resolvePromise!({ data: ['delayed data'] })
      await fetchPromise

      expect(hook).toBeNull()
      hook = useRemoteWidget(createMockOptions())

      const data2 = await getResolvedValue(hook)
      expect(data2).toEqual(DEFAULT_VALUE)
    })
  })

  describe('cloud distribution authentication', () => {
    describe('when distribution is cloud', () => {
      describe('when authenticated', () => {
        it('passes Firebase authentication token in request headers', async () => {
          const mockData = ['authenticated data']
          mockCloudAuth.authHeader = null
          mockCloudAuth.isCloud = true
          mockCloudAuth.authHeader = { Authorization: 'Bearer test-token' }
          mockAxiosResponse(mockData)

          const hook = useRemoteWidget(createMockOptions())
          await getResolvedValue(hook)

          expect(axios.get).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({
              headers: { Authorization: 'Bearer test-token' },
            }),
          )
        })
      })

      it('sends no Cloud credential to a route on another origin', async () => {
        mockCloudAuth.isCloud = true
        mockCloudAuth.authHeader = { 'X-API-KEY': 'stored-key' }
        mockAxiosResponse(['external data'])
        const route = 'https://example.com/options'

        const hook = useRemoteWidget(createMockOptions({ route }))
        await getResolvedValue(hook)

        expect(axios.get).toHaveBeenCalledExactlyOnceWith(route, {
          params: undefined,
          signal: expect.any(AbortSignal),
          timeout: 4096,
        })
      })
    })

    describe('when distribution is not cloud', () => {
      it('bypasses authentication for non-cloud environments', async () => {
        const mockData = ['non-cloud data']
        mockCloudAuth.isCloud = false
        mockAxiosResponse(mockData)

        const hook = useRemoteWidget(createMockOptions())
        await getResolvedValue(hook)

        const axiosCall = vi.mocked(axios.get).mock.calls[0][1]
        expect(axiosCall).not.toHaveProperty('headers')
      })
    })
  })

  describe('web session', () => {
    const sessionScope = (): WebSessionRequestScope | undefined => ({
      session: fromPartial<WebSession>({}),
      epoch: 1,
    })
    let release: (() => void) | undefined
    let scope: () => WebSessionRequestScope | undefined
    let send: ReturnType<
      typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>
    >

    const provideSession = () => {
      release = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({
          scope: async () => scope(),
          workspaceId: () => undefined,
          send: (url, init) => send(url, init),
        }),
      )
    }

    beforeEach(() => {
      scope = sessionScope
      send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    })

    afterEach(() => {
      release?.()
      release = undefined
      mockCloudAuth.isCloud = false
      mockCloudAuth.authHeader = null
    })

    const jsonBody = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status })

    let routeCount = 0
    const uniqueRoute = () => `/api/models/${routeCount++}`

    it.for([
      {
        name: 'a plain route',
        suffix: '',
        params: undefined,
        responseKey: undefined,
        body: ['a', 'b'],
        value: ['a', 'b'],
      },
      {
        name: 'a route that already has a query',
        suffix: '?a=1',
        params: { b: '2' },
        responseKey: undefined,
        body: ['a'],
        value: ['a'],
        query: '?a=1&b=2',
      },
      {
        name: 'query params on a plain route',
        suffix: '',
        params: { b: '2' },
        responseKey: undefined,
        body: ['a'],
        value: ['a'],
        query: '?b=2',
      },
      {
        name: 'a response key',
        suffix: '',
        params: undefined,
        responseKey: 'items',
        body: { items: ['k'] },
        value: ['k'],
      },
    ])(
      'fetches on the web session: $name',
      async ({ suffix, params, responseKey, body, value, query = '' }) => {
        provideSession()
        send.mockResolvedValueOnce(jsonBody(body))
        const route = uniqueRoute()
        const hook = useRemoteWidget(
          createMockOptions({
            route: `${route}${suffix}`,
            query_params: params,
            response_key: responseKey,
          }),
        )

        await getResolvedValue(hook)

        expect(send).toHaveBeenCalledExactlyOnceWith(
          `${route}${query || suffix}`,
          {
            method: 'GET',
            signal: expect.any(AbortSignal),
          },
        )
        expect(axios.get).not.toHaveBeenCalled()
        expect(hook.getCachedValue()).toEqual(value)
      },
    )

    it('keeps a body that is not JSON as text', async () => {
      provideSession()
      send.mockResolvedValueOnce(new Response('plain'))
      const hook = useRemoteWidget(createMockOptions())

      await getResolvedValue(hook)

      expect(hook.getCachedValue()).toBe('plain')
    })

    it('treats a failed status as an error and keeps the default', async () => {
      provideSession()
      send.mockResolvedValueOnce(jsonBody({ message: 'no' }, 500))
      const hook = useRemoteWidget(createMockOptions())

      await getResolvedValue(hook)

      expect(hook.getInventoryStatus()).toBe('error')
      expect(hook.getCachedValue()).toBe(DEFAULT_VALUE)
    })

    it('aborts a session request that outlives its timeout', async () => {
      provideSession()
      send.mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new Error('aborted')),
            )
          }),
      )
      const hook = useRemoteWidget(createMockOptions({ timeout: 50 }))

      const settled = getResolvedValue(hook)
      await vi.advanceTimersByTimeAsync(50)
      await settled

      expect(hook.getInventoryStatus()).toBe('error')
    })

    it.for([
      {
        name: 'a cross-origin route, without the Cloud credential',
        route: 'https://example.com/x',
        sessionScope: sessionScope,
        headers: {},
      },
      {
        name: 'a protocol-relative route, without the Cloud credential',
        route: '//example.com/x',
        sessionScope: sessionScope,
        headers: {},
      },
      {
        name: 'a tab that is not on the session',
        route: uniqueRoute(),
        sessionScope: () => undefined,
        headers: { headers: { Authorization: 'Bearer test-token' } },
      },
    ])(
      'stays on axios for $name',
      async ({ route, sessionScope: nextScope, headers }) => {
        mockCloudAuth.isCloud = true
        mockCloudAuth.authHeader = { Authorization: 'Bearer test-token' }
        scope = nextScope
        provideSession()
        mockAxiosResponse(['ax'])
        const hook = useRemoteWidget(createMockOptions({ route }))

        await getResolvedValue(hook)

        expect(send).not.toHaveBeenCalled()
        expect(axios.get).toHaveBeenCalledExactlyOnceWith(route, {
          params: undefined,
          signal: expect.any(AbortSignal),
          timeout: 4096,
          ...headers,
        })
        expect(hook.getCachedValue()).toEqual(['ax'])
      },
    )

    it.for([
      { name: 'not cloud', isCloud: false, headers: {} },
      {
        name: 'cloud with a token',
        isCloud: true,
        headers: { headers: { Authorization: 'Bearer test-token' } },
      },
    ])(
      'sends flag-off traffic through axios only ($name)',
      async ({ isCloud, headers }) => {
        mockCloudAuth.isCloud = isCloud
        mockCloudAuth.authHeader = isCloud
          ? { Authorization: 'Bearer test-token' }
          : null
        mockAxiosResponse(['ax'])
        const options = createMockOptions({ query_params: { q: '1' } })
        const hook = useRemoteWidget(options)

        await getResolvedValue(hook)

        expect(axios.get).toHaveBeenCalledExactlyOnceWith(
          options.remoteConfig.route,
          {
            params: { q: '1' },
            signal: expect.any(AbortSignal),
            timeout: 4096,
            ...headers,
          },
        )
        expect(fetch).not.toHaveBeenCalled()
      },
    )
  })

  describe('auto-refresh on task completion', () => {
    it('should add auto-refresh toggle widget', () => {
      const mockNode = createMockLGraphNode({
        addWidget: vi.fn(),
        widgets: [],
      })
      const mockWidget = createMockWidget({
        refresh: vi.fn(),
      })

      useRemoteWidget({
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
        node: mockNode,
        widget: mockWidget,
      })

      // Should add auto-refresh toggle widget
      expect(mockNode.addWidget).toHaveBeenCalledWith(
        'toggle',
        'Auto-refresh after generation',
        false,
        expect.any(Function),
        {
          serialize: false,
        },
      )
    })

    it('should register event listener when enabled', async () => {
      const addEventListenerSpy = vi.spyOn(api, 'addEventListener')

      const mockNode = createMockLGraphNode({
        addWidget: vi.fn(),
        widgets: [],
      })
      const mockWidget = createMockWidget({
        refresh: vi.fn(),
      })

      useRemoteWidget({
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
        node: mockNode,
        widget: mockWidget,
      })

      // Event listener should be registered immediately
      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'execution_success',
        expect.any(Function),
      )
    })

    it('should refresh widget when workflow completes successfully', async () => {
      let executionSuccessHandler: (() => void) | undefined

      vi.spyOn(api, 'addEventListener').mockImplementation((event, handler) => {
        if (event === 'execution_success') {
          executionSuccessHandler = handler as () => void
        }
      })

      const mockNode = createMockLGraphNode({
        addWidget: vi.fn(),
        widgets: [],
      })
      const mockWidget = createMockWidget({})

      useRemoteWidget({
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
        node: mockNode,
        widget: mockWidget,
      })

      // Spy on the refresh function that was added by useRemoteWidget
      const refreshSpy = vi.spyOn(mockWidget, 'refresh')

      // Get the toggle callback and enable auto-refresh
      const addWidgetMock = mockNode.addWidget as ReturnType<typeof vi.fn>
      const toggleCallback = addWidgetMock.mock.calls.find(
        (call: unknown[]) => call[0] === 'toggle',
      )?.[3]
      toggleCallback?.(true)

      // Simulate workflow completion
      executionSuccessHandler?.()

      expect(refreshSpy).toHaveBeenCalled()
    })

    it('should not refresh when toggle is disabled', async () => {
      let executionSuccessHandler: (() => void) | undefined

      vi.spyOn(api, 'addEventListener').mockImplementation((event, handler) => {
        if (event === 'execution_success') {
          executionSuccessHandler = handler as () => void
        }
      })

      const mockNode = createMockLGraphNode({
        addWidget: vi.fn(),
        widgets: [],
      })
      const mockWidget = createMockWidget({})

      useRemoteWidget({
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
        node: mockNode,
        widget: mockWidget,
      })

      // Spy on the refresh function that was added by useRemoteWidget
      const refreshSpy = vi.spyOn(mockWidget, 'refresh')

      // Toggle is disabled by default
      // Simulate workflow completion
      executionSuccessHandler?.()

      expect(refreshSpy).not.toHaveBeenCalled()
    })

    it('initializes a remote widget after the same node is removed and re-added', async () => {
      const graph = new LGraph()
      const node = new LGraphNode('remote')
      graph.add(node)
      const widget = node.addWidget('combo', 'model', DEFAULT_VALUE, () => {}, {
        values: [],
      })
      assert(isComboWidget(widget))
      const hook = useRemoteWidget({
        node,
        widget,
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
      })

      try {
        graph.remove(node)
        graph.add(node)
        mockAxiosResponse(['optionA', 'optionB'])

        await getResolvedValue(hook)

        expect(widget.value).toBe('optionA')
      } finally {
        graph.remove(node)
      }
    })

    it('does not apply a pending response after the owning widget is removed', async () => {
      let resolveResponse!: (value: AxiosResponse<string[]>) => void
      const response = new Promise<AxiosResponse<string[]>>((resolve) => {
        resolveResponse = resolve
      })
      vi.mocked(axios.get).mockReturnValueOnce(response)
      const options = createMockOptions()
      options.widget.value = 'saved'
      const cleanup = vi.fn()
      options.widget.onRemove = cleanup
      const hook = useRemoteWidget(options)
      const loaded = getResolvedValue(hook)
      options.widget.onRemove()
      resolveResponse({
        data: ['replacement'],
        status: 200,
        statusText: 'OK',
        headers: new AxiosHeaders(),
        config: { headers: new AxiosHeaders() },
      })
      await loaded
      expect(options.widget.value).toBe('saved')
      expect(cleanup).toHaveBeenCalledOnce()
    })

    it('should cleanup event listener on node removal', async () => {
      let executionSuccessHandler: (() => void) | undefined

      vi.spyOn(api, 'addEventListener').mockImplementation((event, handler) => {
        if (event === 'execution_success') {
          executionSuccessHandler = handler as () => void
        }
      })

      const removeEventListenerSpy = vi.spyOn(api, 'removeEventListener')

      const mockNode = createMockLGraphNode({
        addWidget: vi.fn(),
        widgets: [],
        onRemoved: undefined,
      })
      const mockWidget = createMockWidget({
        refresh: vi.fn(),
      })

      useRemoteWidget({
        remoteConfig: createMockConfig(),
        defaultValue: DEFAULT_VALUE,
        node: mockNode,
        widget: mockWidget,
      })

      // Simulate node removal
      mockNode.onRemoved?.()

      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'execution_success',
        executionSuccessHandler,
      )
    })
  })
  describe('inventory', () => {
    it('does not start a request for an already cancelled inventory check', async () => {
      const hook = useRemoteWidget(createMockOptions())
      const controller = new AbortController()
      controller.abort()

      await hook.waitForInventory(controller.signal)

      expect(axios.get).not.toHaveBeenCalled()
    })

    it('stops a cancelled wait without following or aborting a replacement request', async () => {
      let resolveOriginal: (value: { data: string[] }) => void = () => undefined
      let resolveReplacement: (value: { data: string[] }) => void = () =>
        undefined
      const original = new Promise<{ data: string[] }>((resolve) => {
        resolveOriginal = resolve
      })
      const replacement = new Promise<{ data: string[] }>((resolve) => {
        resolveReplacement = resolve
      })
      vi.mocked(axios.get)
        .mockReturnValueOnce(original)
        .mockReturnValueOnce(replacement)
      const hook = useRemoteWidget(createMockOptions())
      hook.getValue()
      const controller = new AbortController()
      const waiting = hook.waitForInventory(controller.signal)
      controller.abort()
      hook.refreshValue()
      resolveOriginal({ data: ['original'] })

      await waiting

      expect(axios.get).toHaveBeenCalledTimes(2)
      expect(vi.mocked(axios.get).mock.calls[1][1]?.signal?.aborted).toBe(false)
      resolveReplacement({ data: ['replacement'] })
      await hook.waitForInventory()
      expect(hook.getCachedValue()).toEqual(['replacement'])
      expect(hook.getInventoryStatus()).toBe('ready')
    })

    it('reports loading until the in-flight request settles', async () => {
      const hook = createHookWithData(['option1'])
      hook.getValue()

      expect(hook.getInventoryStatus()).toBe('loading')
      await hook.waitForInventory()

      expect(hook.getInventoryStatus()).toBe('ready')
      expect(axios.get).toHaveBeenCalledTimes(1)
    })

    it('reports error when the request fails', async () => {
      mockAxiosError('Network error')
      const hook = useRemoteWidget(createMockOptions())

      await hook.waitForInventory()

      expect(hook.getInventoryStatus()).toBe('error')
    })

    it('treats expired data as loading until the refresh settles', async () => {
      const refresh = 4096
      const { hook } = await setupHookWithResponse(['option1'], { refresh })

      vi.advanceTimersByTime(refresh)
      expect(hook.getInventoryStatus()).toBe('loading')

      mockAxiosError('Network error')
      await hook.waitForInventory()

      expect(hook.getInventoryStatus()).toBe('error')
    })

    it('reports loading while a retry after a failed stale refresh is in flight', async () => {
      const refresh = 4096
      const { hook } = await setupHookWithResponse(['option1'], { refresh })
      mockAxiosError('Network error')
      vi.advanceTimersByTime(refresh)
      await hook.waitForInventory()
      expect(hook.getInventoryStatus()).toBe('error')

      vi.advanceTimersByTime(FIRST_BACKOFF)
      mockAxiosResponse(['option2'])
      const waiting = hook.waitForInventory()
      expect(hook.getInventoryStatus()).toBe('loading')
      await waiting

      expect(hook.getInventoryStatus()).toBe('ready')
    })

    it('handles errors thrown by the completion callback', async () => {
      const error = new Error('completion callback failed')
      const hook = createHookWithData(['option1'])

      hook.getValue(() => {
        throw error
      })

      await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith(error))
      expect(hook.getInventoryStatus()).toBe('ready')
    })

    it('settles even when the widget callback throws on first load', async () => {
      const options = createMockOptions()
      options.widget.callback = () => {
        throw new Error('callback failed')
      }
      mockAxiosResponse(['option1'])
      const hook = useRemoteWidget(options)

      await hook.waitForInventory()

      expect(hook.getInventoryStatus()).toBe('ready')
    })

    it('follows a replacement request that interrupts its own request', async () => {
      let resolveOriginal: (value: unknown) => void = () => undefined
      vi.mocked(axios.get).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOriginal = resolve
        }),
      )
      const hook = useRemoteWidget(createMockOptions())
      const waiting = hook.waitForInventory()

      mockAxiosResponse(['replacement'])
      hook.refreshValue()
      resolveOriginal({ data: ['original'], status: 200 })
      await waiting

      expect(hook.getInventoryStatus()).toBe('ready')
      expect(hook.getCachedValue()).toEqual(['replacement'])
    })

    it('stays loading for a new widget until its own first load settles on a warm cache', async () => {
      const route = '/api/shared-inventory'
      await setupHookWithResponse(['first', 'restored'], { route })
      const options = createMockOptions({ route })
      options.widget.value = 'restored'
      const hook = useRemoteWidget(options)

      expect(hook.getInventoryStatus()).toBe('loading')
      await hook.waitForInventory()

      expect(hook.getInventoryStatus()).toBe('ready')
      expect(options.widget.value).toBe('restored')
      expect(axios.get).toHaveBeenCalledTimes(1)
    })

    it('follows a replacement request started by a refresh', async () => {
      let resolveOriginal: (value: unknown) => void = () => undefined
      vi.mocked(axios.get).mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOriginal = resolve
        }),
      )
      const hook = useRemoteWidget(createMockOptions())
      hook.getValue()
      const waiting = hook.waitForInventory()

      mockAxiosResponse(['replacement'])
      hook.refreshValue()
      resolveOriginal({ data: ['original'], status: 200 })
      await waiting

      expect(hook.getInventoryStatus()).toBe('ready')
      expect(hook.getCachedValue()).toEqual(['replacement'])
    })
  })
})
