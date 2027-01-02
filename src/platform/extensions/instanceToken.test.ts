import { awaitWithAbort } from '@comfyorg/api-client/abortSignal'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fetchRequests, respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { onAuthStateChanged } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  signInFirebaseUser,
  stubFirebaseAuthHarness,
} from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { createLocalWebAuthBridge } from '@/platform/auth/localWeb/localWebAuthBridge'
import { createMemoryTokenStore } from '@/platform/auth/localWeb/localWebTokenStore'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/services/dialogService'))

const INSTANCE_TOKEN_URL = 'https://cloud.example.com/api/auth/instance-token'
const NONCE = 'nonce-from-manager'
const SSO_CLAIMS = { sub: 'sso-user', workspace_id: 'ws-1' }
const SSO_ACCESS_TOKEN = `e30.${btoa(JSON.stringify(SSO_CLAIMS))}.sig`

const REPORTED_FAILURE = [
  expect.any(Error),
  {
    surface: 'auth',
    errorType: 'failure_requesting_instance_token',
    level: 'warning',
  },
]

const requestInstanceToken = () =>
  useWorkspaceStore().user.requestInstanceToken(NONCE)

function signInWithFirebase() {
  const mint = vi.fn(async () => 'minted-token')
  signInFirebaseUser(mint)
  return { mint }
}

function firebaseSettlesOn(user: User | null) {
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, observer) => {
    if (typeof observer === 'function') observer(user)
    return () => {}
  })
}

function holdFirebaseSignIn() {
  signInWithFirebase()
  const deliver = vi.mocked(onAuthStateChanged).getMockImplementation()
  let release = () => {}
  vi.mocked(onAuthStateChanged).mockImplementation((...args) => {
    release = () => void deliver?.(...args)
    return () => {}
  })
  return { reached: Promise.resolve(), release: () => release() }
}

function holdAccountToken() {
  let release = () => {}
  let markReached = () => {}
  const reached = new Promise<void>((resolve) => {
    markReached = resolve
  })
  const token = new Promise<string>((resolve) => {
    release = () => resolve('late-token')
  })
  firebaseSettlesOn(
    fromPartial<User>({
      uid: 'firebase-user',
      getIdToken: () => {
        markReached()
        return token
      },
    }),
  )
  return { reached, release: () => release() }
}

async function signInWithSso({
  expiresInMs = 3_600_000,
  fetchImpl = fetch,
}: { expiresInMs?: number; fetchImpl?: typeof fetch } = {}) {
  const tokens = createMemoryTokenStore()
  tokens.write({
    accessToken: SSO_ACCESS_TOKEN,
    refreshToken: 'refresh-1',
    expiresAt: Date.now() + expiresInMs,
    scope: '',
  })
  await startDesktopHostSession(
    createLocalWebAuthBridge({
      issuer: 'https://cloud.example.com',
      pageUrl: () => 'http://localhost:8188/',
      replaceUrl: () => {},
      tabStorage: sessionStorage,
      tokens,
      withRefreshLock: (task) => task(),
      fetchImpl,
      now: () => Date.now(),
      openPopup: () => null,
      onMessage: () => () => {},
      reportSignInFailure: () => {},
    }),
  )
}

function cloudIssuesToken() {
  respondToFetch(INSTANCE_TOKEN_URL, () =>
    Response.json({
      token: 'signed-statement',
      expires_at: '2026-12-31T00:02:00Z',
    }),
  )
}

describe('extensionManager.user.requestInstanceToken', () => {
  beforeEach(() => {
    stubFirebaseAuthHarness()
    useRemoteConfigStore().acceptConfig(
      { comfy_cloud_base_url: 'https://cloud.example.com' },
      false,
    )
    vi.mocked(useTeamWorkspaceStore().initialize).mockResolvedValue()
  })

  afterEach(() => {
    stopDesktopHostSession()
    sessionStorage.clear()
  })

  it.for([
    {
      name: 'a Firebase session',
      signIn: signInWithFirebase,
      authorization: 'Bearer cached-token',
    },
    {
      name: 'a browser SSO session',
      signIn: () => {
        firebaseSettlesOn(null)
        return signInWithSso()
      },
      authorization: `Bearer ${SSO_ACCESS_TOKEN}`,
    },
    {
      name: 'a browser SSO session while Firebase is still loading',
      signIn: signInWithSso,
      authorization: `Bearer ${SSO_ACCESS_TOKEN}`,
    },
  ])(
    'exchanges $name for a signed statement',
    async ({ signIn, authorization }) => {
      await signIn()
      cloudIssuesToken()

      await expect(requestInstanceToken()).resolves.toEqual({
        status: 'ok',
        token: 'signed-statement',
      })

      const [request, ...others] = fetchRequests(INSTANCE_TOKEN_URL)
      expect(others).toEqual([])
      expect(request.method).toBe('POST')
      expect(request.headers.get('Authorization')).toBe(authorization)
      expect(request.headers.get('Content-Type')).toBe('application/json')
      expect(JSON.parse(String(request.body))).toEqual({ nonce: NONCE })
      expect(fetch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ credentials: 'omit' }),
      )
    },
  )

  it('leaves the existing sign-in untouched', async () => {
    const { mint } = signInWithFirebase()
    cloudIssuesToken()
    const { onTokenRefreshed } = useCurrentUser()
    const signInEvent = vi.fn()
    firebaseIdentity.onUserChanged(() => signInEvent('user changed'))
    firebaseIdentity.onTokenChanged(() => signInEvent('token changed'))
    onTokenRefreshed(() => signInEvent('token refreshed'))
    const { currentUser } = useAuthStore()
    signInEvent.mockClear()

    await expect(requestInstanceToken()).resolves.toMatchObject({
      status: 'ok',
    })

    expect(mint).not.toHaveBeenCalled()
    expect(signInEvent).not.toHaveBeenCalled()
    expect(useAuthStore().currentUser).toBe(currentUser)
  })

  it('asks for a sign-in without calling the Cloud when signed out', async () => {
    firebaseSettlesOn(null)

    await expect(requestInstanceToken()).resolves.toEqual({
      status: 'sign_in_required',
    })

    expect(fetch).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('asks for a sign-in and sends nothing when only an API key is stored', async () => {
    firebaseSettlesOn(null)
    respondToFetch(/\/customers$/, () => Response.json({ id: 'key-owner' }))
    const apiKeyStore = useApiKeyAuthStore()
    await apiKeyStore.storeApiKey('stored-api-key')
    await apiKeyStore.whenValidated()
    expect(useWorkspaceStore().user.isLoggedIn).toBe(true)
    vi.mocked(fetch).mockClear()

    await expect(requestInstanceToken()).resolves.toEqual({
      status: 'sign_in_required',
    })

    expect(fetch).not.toHaveBeenCalled()
  })

  it('asks for a sign-in when the Cloud has ended the SSO session', async () => {
    firebaseSettlesOn(null)
    await signInWithSso({
      expiresInMs: 0,
      fetchImpl: async () =>
        Response.json({ error: 'invalid_grant' }, { status: 400 }),
    })

    await expect(requestInstanceToken()).resolves.toEqual({
      status: 'sign_in_required',
    })

    expect(fetchRequests(INSTANCE_TOKEN_URL)).toEqual([])
  })

  it.for([
    {
      name: 'a malformed nonce',
      httpStatus: 400,
      body: { code: 'invalid_nonce', message: 'no' },
      code: 'invalid_nonce',
    },
    {
      name: 'a revoked sign-in',
      httpStatus: 401,
      body: { code: 'TOKEN_REVOKED', message: 'no' },
      code: 'TOKEN_REVOKED',
    },
    {
      name: 'a credential type the route does not take',
      httpStatus: 403,
      body: {
        error: { type: 'auth_type_not_allowed', message: 'no' },
        accepted: ['bearer_jwt'],
      },
      code: 'auth_type_not_allowed',
    },
    {
      name: 'too many requests',
      httpStatus: 429,
      body: { code: 'rate_limited', message: 'no' },
      code: 'rate_limited',
    },
    {
      name: 'a failed account lookup',
      httpStatus: 503,
      body: { code: 'SERVICE_UNAVAILABLE', message: 'no' },
      code: 'SERVICE_UNAVAILABLE',
    },
    {
      name: 'a refusal without a code',
      httpStatus: 502,
      body: 'Bad gateway',
      code: undefined,
    },
  ])(
    'carries the status and code of $name',
    async ({ httpStatus, body, code }) => {
      signInWithFirebase()
      respondToFetch(INSTANCE_TOKEN_URL, () =>
        Response.json(body, { status: httpStatus }),
      )

      await expect(requestInstanceToken()).resolves.toEqual({
        status: 'refused',
        httpStatus,
        code,
      })
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it.for([
    {
      name: 'the network fails',
      answer: () => Promise.reject(new TypeError('Failed to fetch')),
    },
    {
      name: 'a 200 carries no token',
      answer: () => Response.json({ expires_at: '2026-12-31T00:02:00Z' }),
    },
    {
      name: 'a 200 is not JSON',
      answer: () => new Response('<html></html>'),
    },
  ])('is unavailable, and reported once, when $name', async ({ answer }) => {
    signInWithFirebase()
    respondToFetch(INSTANCE_TOKEN_URL, answer)

    await expect(requestInstanceToken()).resolves.toEqual({
      status: 'unavailable',
    })

    expect(vi.mocked(reportError).mock.calls).toEqual([REPORTED_FAILURE])
  })

  it('is unavailable, and reported once, when the signed-in account has no readable token', async () => {
    firebaseSettlesOn(null)
    await signInWithSso({
      expiresInMs: 0,
      fetchImpl: async () => new Response(null, { status: 503 }),
    })

    await expect(requestInstanceToken()).resolves.toEqual({
      status: 'unavailable',
    })

    expect(vi.mocked(reportError).mock.calls).toEqual([REPORTED_FAILURE])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('is unavailable, and reported once, when the deadline passes during the request', async () => {
    const deadline = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal)
    signInWithFirebase()
    respondToFetch(INSTANCE_TOKEN_URL, (_input, init) =>
      awaitWithAbort(new Promise<never>(() => {}), init?.signal ?? undefined),
    )

    const result = requestInstanceToken()
    await vi.waitFor(() =>
      expect(fetchRequests(INSTANCE_TOKEN_URL)).toHaveLength(1),
    )
    deadline.abort(new DOMException('Timed out', 'TimeoutError'))

    await expect(result).resolves.toEqual({ status: 'unavailable' })
    expect(vi.mocked(reportError).mock.calls).toEqual([REPORTED_FAILURE])
  })

  it('waits for the stored sign-in to load before deciding', async () => {
    const { release: finishLoading } = holdFirebaseSignIn()
    cloudIssuesToken()
    const decided = vi.fn()

    const result = requestInstanceToken()
    void result.then(decided)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(decided).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    finishLoading()

    await expect(result).resolves.toEqual({
      status: 'ok',
      token: 'signed-statement',
    })
  })

  describe.for([
    { name: 'the stored sign-in loads', hold: holdFirebaseSignIn },
    { name: 'the account token is read', hold: holdAccountToken },
  ])('when the deadline passes before $name', ({ hold }) => {
    async function requestPastDeadline() {
      const deadline = new AbortController()
      vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal)
      const { reached, release } = hold()
      const result = requestInstanceToken()
      await reached
      deadline.abort(new DOMException('Timed out', 'TimeoutError'))
      return { result, release }
    }

    it('is unavailable, and reported once', async () => {
      const { result } = await requestPastDeadline()

      await expect(result).resolves.toEqual({ status: 'unavailable' })
      expect(AbortSignal.timeout).toHaveBeenCalledWith(15_000)
      expect(vi.mocked(reportError).mock.calls).toEqual([REPORTED_FAILURE])
    })

    it('starts no request and reports nothing more afterwards', async () => {
      const { result, release } = await requestPastDeadline()
      await result
      vi.mocked(reportError).mockClear()

      release()
      await vi.advanceTimersByTimeAsync(0)

      expect(fetch).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    })
  })
})
