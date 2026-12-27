import type { ApiAuthProvider } from '@comfyorg/api-client/apiAuthProvider'
import { anonymousApiAuthProvider } from '@comfyorg/api-client/apiAuthProvider'
import {
  DEFAULT_RETRY_POLICY,
  NO_RETRY_POLICY,
} from '@comfyorg/api-client/retryPolicy'
import { clearStatusRetryBudget } from '@comfyorg/api-client/statusRetryTelemetry'
import { provideWebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { installCloudApiAuth } from '@/platform/auth/cloudApiAuthProvider'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'

const { addBreadcrumb } = vi.hoisted(() => ({
  addBreadcrumb: vi.fn(),
}))

vi.mock(import('@sentry/vue'), () => ({ addBreadcrumb }))

vi.mock(import('@comfyorg/telemetry'))

// Only the unified-remint regression suite below flips this to `true`; every
// other test in this file runs the (unaffected) non-cloud path.
const mockDistribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => mockDistribution)

// authStore/workspaceAuthStore are real Pinia stores (global testing Pinia
// from vitest.setup.ts); their actions are stubbed per-test below via
// vi.mocked(store.action), not by mocking the store modules themselves.
vi.mock(import('firebase/auth'))

import { api } from '@/scripts/api'

function mockPendingFetch() {
  return vi.mocked(global.fetch).mockImplementation((_input, init) => {
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) return

      if (signal.aborted) {
        reject(signal.reason)
        return
      }

      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    })
  })
}

const fetchTimeoutRejection = {
  status: 'rejected',
  reason: { name: 'TimeoutError', message: 'Fetch timeout' },
}

describe('api.fetchApi', () => {
  beforeEach(() => {
    mockDistribution.isCloud = false
    installCloudApiAuth()
    // Reset api state
    api.user = 'test-user'
  })

  describe('header handling', () => {
    it('reports that no auth header was attached off-cloud', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthHeader = vi.fn()

      await api.fetchApi('/test', { onAuthHeader })

      expect(onAuthHeader).toHaveBeenCalledExactlyOnceWith(false)
      expect(vi.mocked(global.fetch).mock.calls[0][1]).not.toHaveProperty(
        'onAuthHeader',
      )
    })

    it('reports when a cloud auth header was attached', async () => {
      mockDistribution.isCloud = true
      vi.spyOn(firebaseIdentity, 'onUserChanged').mockReturnValue(() => {})
      vi.spyOn(firebaseIdentity, 'onTokenChanged').mockReturnValue(() => {})
      useAuthStore().isInitialized = true
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
        Authorization: 'Bearer tokenA',
      })
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthHeader = vi.fn()

      await api.fetchApi('/test', { onAuthHeader })

      expect(onAuthHeader).toHaveBeenCalledExactlyOnceWith(true)
    })

    it('should add Comfy-User header with plain object headers', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test', {
        headers: {},
      })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/test'),
        expect.objectContaining({
          headers: {
            'Comfy-User': 'test-user',
          },
        }),
      )
    })

    it('should add Comfy-User header with Headers instance', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const headers = new Headers()

      await api.fetchApi('/test', { headers })

      expect(global.fetch).toHaveBeenCalled()
      const callHeaders = vi.mocked(global.fetch).mock.calls[0][1]?.headers
      expect(new Headers(callHeaders).get('Comfy-User')).toBe('test-user')
    })

    it('should add Comfy-User header with array headers', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const headers: [string, string][] = []

      await api.fetchApi('/test', { headers })

      expect(global.fetch).toHaveBeenCalled()
      const callHeaders = vi.mocked(global.fetch).mock.calls[0][1]?.headers
      expect(callHeaders).toContainEqual(['Comfy-User', 'test-user'])
    })

    it('should preserve existing headers when adding Comfy-User', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test', {
        headers: {
          'Content-Type': 'application/json',
          'X-Custom': 'value',
        },
      })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/test'),
        expect.objectContaining({
          headers: {
            'Content-Type': 'application/json',
            'X-Custom': 'value',
            'Comfy-User': 'test-user',
          },
        }),
      )
    })

    it('should not allow developer-specified headers to be overridden by options', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test', {
        headers: {
          'Comfy-User': 'fennec-girl',
        },
      })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/test'),
        expect.objectContaining({
          headers: {
            'Comfy-User': 'test-user',
          },
        }),
      )
    })
  })

  // PM-1802: the auth-rejection diagnostic is only worth anything if the
  // scheme it names is the scheme the request actually used. These are
  // integration tests on purpose - the agentRestClient tests invoke
  // `onAuthScheme` by hand, so they cannot falsify what fetchApi reports.
  describe('onAuthScheme (PM-1802)', () => {
    function signInOnCloud() {
      mockDistribution.isCloud = true
      vi.spyOn(firebaseIdentity, 'onUserChanged').mockReturnValue(() => {})
      vi.spyOn(firebaseIdentity, 'onTokenChanged').mockReturnValue(() => {})
      useAuthStore().isInitialized = true
    }

    afterEach(() => {
      mockDistribution.isCloud = false
    })

    it('reports none off-cloud, where no auth scheme is used at all', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthScheme = vi.fn()

      await api.fetchApi('/test', { onAuthScheme })

      expect(onAuthScheme).toHaveBeenCalledExactlyOnceWith('none')
    })

    it('reports web-session when the request goes out on the session', async () => {
      signInOnCloud()
      const send = vi.fn().mockResolvedValue(new Response())
      const release = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({
          scope: async () => ({ session: fromPartial({}), epoch: 1 }),
          send,
        }),
      )
      const onAuthScheme = vi.fn()

      try {
        await api.fetchApi('/test', { onAuthScheme })
      } finally {
        release()
      }

      expect(onAuthScheme).toHaveBeenCalledExactlyOnceWith('web-session')
      expect(send).toHaveBeenCalledOnce()
    })

    describe('on the session with a retryable failure', () => {
      function provideSessionSending(...answers: Response[]) {
        const send = vi.fn<WebSessionRequests['send']>(async () => {
          const answer = answers.shift()
          if (!answer) throw new Error('send called more times than scripted')
          return answer
        })
        onTestFinished(
          provideWebSessionRequests(
            fromPartial<WebSessionRequests>({
              scope: async () => ({ session: fromPartial({}), epoch: 1 }),
              send,
            }),
          ),
        )
        return send
      }

      const unavailable = () => new Response(null, { status: 503 })

      beforeEach(() => {
        signInOnCloud()
        vi.useFakeTimers()
      })

      it('recovers from a 503 with exactly two sends', async () => {
        const send = provideSessionSending(
          unavailable(),
          new Response('ok', { status: 200 }),
        )

        const pending = api.fetchApi('/test')
        await vi.advanceTimersByTimeAsync(10_000)

        expect((await pending).status).toBe(200)
        expect(send).toHaveBeenCalledTimes(2)
      })

      it('stops at the policy attempt count on a persistent 503', async () => {
        const send = provideSessionSending(
          unavailable(),
          unavailable(),
          unavailable(),
        )

        const pending = api.fetchApi('/test')
        await vi.advanceTimersByTimeAsync(10_000)

        expect((await pending).status).toBe(503)
        expect(send).toHaveBeenCalledTimes(DEFAULT_RETRY_POLICY.maxAttempts)
      })

      it('rejects with the timeout, not the last 503, when it fires mid-backoff', async () => {
        const send = provideSessionSending(
          new Response(null, { status: 503, headers: { 'Retry-After': '5' } }),
        )

        const settled = api
          .fetchApi('/test', { timeoutMs: 1_000 })
          .catch((reason: unknown) => reason)
        await vi.advanceTimersByTimeAsync(1_000)

        expect(await settled).toMatchObject(fetchTimeoutRejection.reason)
        expect(send).toHaveBeenCalledOnce()
      })

      it('rejects with the caller reason when it cancels mid-backoff', async () => {
        const controller = new AbortController()
        const send = provideSessionSending(
          new Response(null, { status: 503, headers: { 'Retry-After': '5' } }),
        )

        const settled = api
          .fetchApi('/test', { signal: controller.signal })
          .catch((reason: unknown) => reason)
        await vi.advanceTimersByTimeAsync(500)
        controller.abort('dialog closed')

        expect(await settled).toBe('dialog closed')
        expect(send).toHaveBeenCalledOnce()
      })

      it('sends once on a 503 when skipStatusRetry is set', async () => {
        const send = provideSessionSending(unavailable())

        const response = await api.fetchApi('/test', { skipStatusRetry: true })

        expect(response.status).toBe(503)
        expect(send).toHaveBeenCalledOnce()
      })

      it('does not retry a POST', async () => {
        const send = provideSessionSending(unavailable())

        const response = await api.fetchApi('/test', { method: 'POST' })

        expect(response.status).toBe(503)
        expect(send).toHaveBeenCalledOnce()
      })

      describe('on a write the sign-in check refused', () => {
        const trackedRetries = () =>
          vi.mocked(useTelemetry()!.trackFetchStatusRetry)

        function signInRefusal(
          message = 'authentication service unavailable',
          headers: Record<string, string> = { 'Retry-After': '5' },
        ) {
          return new Response(
            JSON.stringify({ code: 'unavailable', message }),
            { status: 503, headers },
          )
        }

        beforeEach(() => clearStatusRetryBudget())

        it('sends a Run once more 5 to 5.25 seconds later and returns its answer', async () => {
          const send = provideSessionSending(
            signInRefusal(),
            new Response('{}', { status: 200 }),
          )

          const pending = api.fetchApi('/prompt', {
            method: 'POST',
            body: '{}',
          })
          await vi.advanceTimersByTimeAsync(4_999)
          expect(send).toHaveBeenCalledOnce()
          await vi.advanceTimersByTimeAsync(251)

          expect((await pending).status).toBe(200)
          expect(send).toHaveBeenCalledTimes(2)
          expect(trackedRetries()).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              method: 'POST',
              route: '/prompt',
              attempts: 2,
              final_status: 200,
              outcome: 'recovered',
            }),
          )
        })

        it('returns the second refusal when the stall outlasts the resend', async () => {
          const send = provideSessionSending(signInRefusal(), signInRefusal())

          const pending = api.fetchApi('/queue', {
            method: 'POST',
            body: '{}',
          })
          await vi.advanceTimersByTimeAsync(5_250)

          expect((await pending).status).toBe(503)
          expect(send).toHaveBeenCalledTimes(2)
          expect(trackedRetries()).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              route: '/queue',
              attempts: 2,
              final_status: 503,
              outcome: 'failed',
            }),
          )
        })

        it.for([
          {
            name: 'a 503 with another message',
            answer: () => signInRefusal('down'),
          },
          {
            name: 'a 503 without Retry-After',
            answer: () => signInRefusal(undefined, {}),
          },
          {
            name: 'a 500 with the sign-in message',
            answer: () =>
              new Response(
                JSON.stringify({
                  message: 'authentication service unavailable',
                }),
                { status: 500, headers: { 'Retry-After': '5' } },
              ),
          },
        ])('sends a Run once on $name', async ({ answer }) => {
          const send = provideSessionSending(answer())

          const pending = api.fetchApi('/prompt', {
            method: 'POST',
            body: '{}',
          })
          await vi.advanceTimersByTimeAsync(10_000)

          expect(send).toHaveBeenCalledOnce()
          expect(trackedRetries()).not.toHaveBeenCalled()
          await pending
        })

        it('sends once when skipStatusRetry is set', async () => {
          const send = provideSessionSending(signInRefusal())

          const response = await api.fetchApi('/prompt', {
            method: 'POST',
            body: '{}',
            skipStatusRetry: true,
          })

          expect(response.status).toBe(503)
          expect(send).toHaveBeenCalledOnce()
        })

        it('sends nothing more when the caller aborts during the wait', async () => {
          const controller = new AbortController()
          const send = provideSessionSending(signInRefusal())

          const settled = api
            .fetchApi('/prompt', {
              method: 'POST',
              body: '{}',
              signal: controller.signal,
            })
            .catch((reason: unknown) => reason)
          await vi.advanceTimersByTimeAsync(1_000)
          controller.abort('run cancelled')
          await vi.advanceTimersByTimeAsync(10_000)

          expect(await settled).toBe('run cancelled')
          expect(send).toHaveBeenCalledOnce()
        })
      })
    })

    it('reports cloud-auth-header when a header was attached', async () => {
      signInOnCloud()
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
        Authorization: 'Bearer tokenA',
      })
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthScheme = vi.fn()

      await api.fetchApi('/test', { onAuthScheme })

      expect(onAuthScheme).toHaveBeenCalledExactlyOnceWith('cloud-auth-header')
      expect(vi.mocked(global.fetch).mock.calls[0][1]?.headers).toMatchObject({
        Authorization: 'Bearer tokenA',
      })
    })

    // The case the alert is about, and the one the first implementation got
    // wrong: `addCloudAuthHeader` attaches nothing when auth is unavailable,
    // so announcing `cloud-auth-header` for taking this branch misidentified
    // an unauthenticated request as an authenticated one.
    it('reports none when the cloud auth header was unavailable', async () => {
      signInOnCloud()
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue(null)
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthScheme = vi.fn()
      const onAuthHeader = vi.fn()

      await api.fetchApi('/test', { onAuthScheme, onAuthHeader })

      expect(onAuthScheme).toHaveBeenCalledExactlyOnceWith('none')
      // Agrees with the existing boolean rather than contradicting it.
      expect(onAuthHeader).toHaveBeenCalledExactlyOnceWith(false)
      expect(
        vi.mocked(global.fetch).mock.calls[0][1]?.headers,
      ).not.toHaveProperty('Authorization')
    })

    it('reports none when getting the cloud auth header throws', async () => {
      signInOnCloud()
      vi.mocked(useAuthStore().getAuthHeader).mockRejectedValue(
        new Error('auth store unavailable'),
      )
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const onAuthScheme = vi.fn()

      await api.fetchApi('/test', { onAuthScheme })

      expect(onAuthScheme).toHaveBeenCalledExactlyOnceWith('none')
    })

    it('is not broken by a throwing onAuthCredential callback', async () => {
      signInOnCloud()
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
        Authorization: 'Bearer tokenA',
      })
      vi.mocked(global.fetch).mockResolvedValue(new Response('ok'))

      const response = await api.fetchApi('/test', {
        onAuthCredential: () => {
          throw new Error('callback bug')
        },
      })

      expect(await response.text()).toBe('ok')
      expect(vi.mocked(global.fetch).mock.calls[0][1]?.headers).toMatchObject({
        Authorization: 'Bearer tokenA',
      })
    })

    it('reports the credential kind each auth path sent', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())
      const offCloud = vi.fn()
      await api.fetchApi('/test', { onAuthCredential: offCloud })

      signInOnCloud()
      const getAuthHeader = vi.mocked(useAuthStore().getAuthHeader)
      const bearer = vi.fn()
      getAuthHeader.mockResolvedValueOnce({ Authorization: 'Bearer tokenA' })
      await api.fetchApi('/test', { onAuthCredential: bearer })
      const apiKey = vi.fn()
      getAuthHeader.mockResolvedValueOnce({ 'X-API-KEY': 'key' })
      await api.fetchApi('/test', { onAuthCredential: apiKey })
      const missing = vi.fn()
      getAuthHeader.mockResolvedValueOnce(null)
      await api.fetchApi('/test', { onAuthCredential: missing })
      const session = vi.fn()
      const release = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({
          scope: async () => ({ session: fromPartial({}), epoch: 1 }),
          send: vi.fn().mockResolvedValue(new Response()),
        }),
      )
      try {
        await api.fetchApi('/test', { onAuthCredential: session })
      } finally {
        release()
      }

      expect(
        [offCloud, bearer, apiKey, missing, session].map(
          (callback) => callback.mock.calls,
        ),
      ).toEqual([
        [['none']],
        [['bearer']],
        [['api-key']],
        [['none']],
        [['session-cookie']],
      ])
    })

    it('is not forwarded to fetch as a request option', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test', { onAuthScheme: vi.fn() })

      expect(vi.mocked(global.fetch).mock.calls[0][1]).not.toHaveProperty(
        'onAuthScheme',
      )
    })
  })

  describe('auth provider', () => {
    it.for([
      {
        name: 'anonymous request skips the 401 retry decision',
        authHeader: null,
        expectedAuthorization: null,
        expectedRetryOn401: false,
        expectedRetryDecisions: 0,
      },
      {
        name: 'authenticated request applies the header and retry decision',
        authHeader: { Authorization: 'Bearer token' },
        expectedAuthorization: 'Bearer token',
        expectedRetryOn401: true,
        expectedRetryDecisions: 1,
      },
    ])('$name', async (row) => {
      mockDistribution.isCloud = true
      const provider: ApiAuthProvider = {
        ...anonymousApiAuthProvider,
        getAuthHeader: vi.fn().mockResolvedValue(row.authHeader),
        shouldRetryOn401: vi.fn().mockResolvedValue(true),
        fetch: vi.fn().mockResolvedValue(new Response()),
      }
      api.setAuthProvider(provider)

      await api.fetchApi('/test')

      const [, init, retryOn401] = vi.mocked(provider.fetch).mock.calls[0]
      expect(new Headers(init.headers).get('Authorization')).toBe(
        row.expectedAuthorization,
      )
      expect(retryOn401).toBe(row.expectedRetryOn401)
      expect(provider.shouldRetryOn401).toHaveBeenCalledTimes(
        row.expectedRetryDecisions,
      )
      expect(global.fetch).not.toHaveBeenCalled()
    })

    it.for([
      { skipStatusRetry: true, expected: NO_RETRY_POLICY },
      { skipStatusRetry: undefined, expected: undefined },
    ])(
      'passes retry policy $expected when skipStatusRetry is $skipStatusRetry',
      async ({ skipStatusRetry, expected }) => {
        mockDistribution.isCloud = true
        const provider: ApiAuthProvider = {
          ...anonymousApiAuthProvider,
          fetch: vi.fn().mockResolvedValue(new Response()),
        }
        api.setAuthProvider(provider)

        await api.fetchApi('/test', { skipStatusRetry })

        const [, init, , , retryPolicy] = vi.mocked(provider.fetch).mock
          .calls[0]
        expect(retryPolicy).toBe(expected)
        expect(init).not.toHaveProperty('skipStatusRetry')
      },
    )
  })

  describe('request auth headers for extensions', () => {
    function installTokenProvider(
      authHeader: Awaited<ReturnType<ApiAuthProvider['getAuthHeader']>>,
    ) {
      mockDistribution.isCloud = true
      const provider: ApiAuthProvider = {
        ...anonymousApiAuthProvider,
        getAuthHeader: vi
          .fn<ApiAuthProvider['getAuthHeader']>()
          .mockResolvedValue(authHeader),
        getAuthToken: vi.fn().mockResolvedValue('token'),
        fetch: vi.fn().mockResolvedValue(new Response()),
      }
      api.setAuthProvider(provider)
      return provider
    }

    it('returns the token header fetchApi attaches', async () => {
      const provider = installTokenProvider({ Authorization: 'Bearer token' })

      await api.fetchApi('/upload/image', { method: 'POST' })
      const [, init] = vi.mocked(provider.fetch).mock.calls[0]

      expect(new Headers(init.headers).get('Authorization')).toBe(
        'Bearer token',
      )
      expect(await api.getRequestAuthHeaders({ method: 'POST' })).toEqual({
        Authorization: 'Bearer token',
      })
    })

    it('returns no headers off-cloud or signed out', async () => {
      expect(await api.getRequestAuthHeaders()).toEqual({})
      installTokenProvider(null)
      expect(await api.getRequestAuthHeaders()).toEqual({})
    })

    describe('deprecated getAuthStore', () => {
      it('resolves undefined off-cloud, as before', async () => {
        expect(await api.getAuthStore()).toBeUndefined()
      })

      it('gives the upload header as the old auth store did', async () => {
        installTokenProvider({ Authorization: 'Bearer token' })

        const authStore = await api.getAuthStore()

        expect(await authStore?.getAuthHeader()).toEqual({
          Authorization: 'Bearer token',
        })
        expect(await authStore?.getAuthToken()).toBe('token')
      })

      it('gives a null header when signed out, as before', async () => {
        installTokenProvider(null)

        const authStore = await api.getAuthStore()

        expect(await authStore?.getAuthHeader()).toBeNull()
      })
    })
  })

  describe('socketAuthParams', () => {
    it.for([
      {
        name: 'a web session takes its workspace and no token',
        scope: { session: fromPartial({}), epoch: 1, workspaceId: 'ws-1' },
        token: 'cloud-token',
        expected: 'workspace_id=ws-1',
      },
      {
        name: 'a web session with no one signed in opens nothing',
        scope: undefined,
        token: undefined,
        expected: null,
      },
    ])('$name', async ({ scope, token, expected }) => {
      api.setAuthProvider({
        ...anonymousApiAuthProvider,
        getAuthToken: vi.fn().mockResolvedValue(token),
      })
      const release = provideWebSessionRequests(
        fromPartial<WebSessionRequests>({ scope: async () => scope }),
      )

      try {
        const params = await api.socketAuthParams()
        expect(params === null ? null : params.toString()).toBe(expected)
      } finally {
        release()
      }
    })

    it('takes the cloud token without a web session', async () => {
      api.setAuthProvider({
        ...anonymousApiAuthProvider,
        getAuthToken: vi.fn().mockResolvedValue('cloud-token'),
      })

      expect((await api.socketAuthParams())?.get('token')).toBe('cloud-token')
    })
  })

  describe('default options', () => {
    it('should set cache to no-cache by default', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test')

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          cache: 'no-cache',
        }),
      )
    })

    it('should include required headers even when no headers option is provided', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test')

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          headers: expect.objectContaining({
            'Comfy-User': 'test-user',
          }),
        }),
      )
    })

    it('should not override existing cache option', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test', { cache: 'force-cache' })

      expect(global.fetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          cache: 'force-cache',
        }),
      )
    })

    it('forwards the redirect policy to fetch', async () => {
      const mockFetch = vi
        .mocked(global.fetch)
        .mockResolvedValue(new Response())

      await api.fetchApi('/test', { redirect: 'error' })

      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ redirect: 'error' }),
      )
    })
  })

  describe('URL construction', () => {
    it('should use apiURL for route construction', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test/route')

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/test/route'),
        expect.any(Object),
      )
    })
  })

  describe('response header timeout', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('aborts with a TimeoutError and forwards normalized diagnostics', async () => {
      mockPendingFetch()

      const request = api.fetchApi(
        '/userdata/private%20workflow.json?directory=secret',
        { method: 'post' },
      )
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(60_000)

      expect(await settled).toMatchObject([fetchTimeoutRejection])
      expect(useTelemetry()?.trackFetchTimeout).toHaveBeenCalledExactlyOnceWith(
        {
          route: '/userdata/:resource',
          method: 'POST',
          timeout_ms: 60_000,
        },
      )
      expect(addBreadcrumb).toHaveBeenCalledExactlyOnceWith({
        category: 'fetch',
        message: 'Timeout on POST /userdata/:resource',
        level: 'warning',
        data: { timeout_ms: 60_000 },
      })
    })

    it('uses a bounded fallback for unknown routes', async () => {
      mockPendingFetch()

      const request = api.fetchApi('/private-name/secret-id')
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(60_000)

      expect(await settled).toMatchObject([fetchTimeoutRejection])
      expect(useTelemetry()?.trackFetchTimeout).toHaveBeenCalledExactlyOnceWith(
        {
          route: '/other',
          method: 'GET',
          timeout_ms: 60_000,
        },
      )
    })

    it('normalizes the video metadata endpoint', async () => {
      mockPendingFetch()

      const request = api.fetchApi('/video_metadata?filename=private.mp4')
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(60_000)

      expect(await settled).toMatchObject([fetchTimeoutRejection])
      expect(useTelemetry()?.trackFetchTimeout).toHaveBeenCalledExactlyOnceWith(
        {
          route: '/video_metadata',
          method: 'GET',
          timeout_ms: 60_000,
        },
      )
    })

    it('uses a caller-owned 120 second timeout', async () => {
      mockPendingFetch()

      const request = api.fetchApi('/upload/image', {
        timeoutMs: 120_000,
      })
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(60_000)

      expect(useTelemetry()?.trackFetchTimeout).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(60_000)
      expect(await settled).toMatchObject([fetchTimeoutRejection])
      expect(useTelemetry()?.trackFetchTimeout).toHaveBeenCalledExactlyOnceWith(
        {
          route: '/upload/:resource',
          method: 'GET',
          timeout_ms: 120_000,
        },
      )
    })

    it('applies the default timeout alongside caller cancellation', async () => {
      mockPendingFetch()
      const controller = new AbortController()

      const request = api.fetchApi('/assets', { signal: controller.signal })
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(60_000)

      expect(await settled).toMatchObject([fetchTimeoutRejection])
      expect(useTelemetry()?.trackFetchTimeout).toHaveBeenCalledExactlyOnceWith(
        {
          route: '/assets',
          method: 'GET',
          timeout_ms: 60_000,
        },
      )
    })

    it('preserves caller cancellation without timeout telemetry', async () => {
      mockPendingFetch()
      const controller = new AbortController()

      const request = api.fetchApi('/assets', { signal: controller.signal })
      controller.abort()

      await expect(request).rejects.toMatchObject({ name: 'AbortError' })
      expect(useTelemetry()?.trackFetchTimeout).not.toHaveBeenCalled()
      expect(addBreadcrumb).not.toHaveBeenCalled()
    })

    it('clears the timeout when fetch resolves', async () => {
      vi.mocked(global.fetch).mockResolvedValue(new Response())

      await api.fetchApi('/test')

      expect(vi.getTimerCount()).toBe(0)
    })

    it('clears the timeout when fetch rejects', async () => {
      vi.mocked(global.fetch).mockRejectedValue(new Error('Network error'))

      await expect(api.fetchApi('/test')).rejects.toThrow('Network error')

      expect(vi.getTimerCount()).toBe(0)
    })
  })

  // Regression coverage for the unified-remint retry inheriting a shrunk
  // deadline (Sentry CLOUD-FRONTEND-STAGING-4MF): the post-401 retry used to
  // reuse the original 60s AbortSignal, so a slow re-mint round trip could
  // leave it only a few seconds before the retry itself finished. Before the
  // fix, this test's retry would be aborted with a TimeoutError at t=60s;
  // after the fix it gets a fresh 60s budget starting when the retry begins.
  describe('post-401 retry timeout budget', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      mockDistribution.isCloud = true
      // Real Pinia stores (global testing Pinia from vitest.setup.ts): the
      // identity port is stubbed so constructing them never reaches real
      // Firebase, and their actions stay real functions we override below.
      vi.spyOn(firebaseIdentity, 'onUserChanged').mockReturnValue(() => {})
      vi.spyOn(firebaseIdentity, 'onTokenChanged').mockReturnValue(() => {})
      useAuthStore().isInitialized = true
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
        Authorization: 'Bearer tokenA',
      })
    })

    afterEach(() => {
      mockDistribution.isCloud = false
    })

    it('ends the initial timeout before re-minting and gives the retry a fresh window', async () => {
      vi.mocked(useWorkspaceAuthStore().remintUnifiedOnce).mockImplementation(
        () =>
          new Promise((resolve) => setTimeout(() => resolve('tokenB'), 30_000)),
      )

      let fetchCall = 0
      vi.mocked(global.fetch).mockImplementation((_input, init) => {
        fetchCall++
        if (fetchCall === 1) {
          return new Promise((resolve) =>
            setTimeout(() => resolve({ status: 401 } as Response), 40_000),
          )
        }
        const signal = init?.signal
        return new Promise<Response>((resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason)
            return
          }
          const onAbort = () => reject(signal?.reason)
          signal?.addEventListener('abort', onAbort, { once: true })
          setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve({ status: 200 } as Response)
          }, 30_000)
        })
      })

      const request = api.fetchApi('/test')
      const settled = Promise.allSettled([request])
      await vi.advanceTimersByTimeAsync(100_000)

      expect(await settled).toMatchObject([
        { status: 'fulfilled', value: { status: 200 } },
      ])
      expect(fetchCall).toBe(2)
      expect(useTelemetry()?.trackFetchTimeout).not.toHaveBeenCalled()
      expect(addBreadcrumb).not.toHaveBeenCalled()
    })
  })
})
