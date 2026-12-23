import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'

import { provideEnsureSessionCookie } from '@/platform/auth/session/sessionCookieAccess'
import type { LegacyWorkspaceTokenRailDeps } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import { createLegacyWorkspaceTokenRail } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import {
  TOKEN_REFRESH_BUFFER_MS,
  WORKSPACE_STORAGE_KEYS,
} from '@/platform/workspace/workspaceConstants'
import type { WorkspaceIdentity } from '@/platform/workspace/workspaceTypes'

const mockDistributionTypes = vi.hoisted(() => ({ isCloud: true }))

vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

vi.mock(import('@/platform/remote/ingest/ingestApiUrl'), () => ({
  ingestApiUrl: (route: string) => `https://api.example.com/api${route}`,
}))

const mockEnsureSessionCookie = vi.fn<() => Promise<void>>()
provideEnsureSessionCookie(mockEnsureSessionCookie)

const workspace: WorkspaceIdentity = {
  id: 'workspace-123',
  name: 'Test Workspace',
  type: 'team',
  role: 'owner',
}

const expiresInMs = 3600 * 1000
const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000
const longestTimerDelayMs = 2_147_483_647
const recoveryCooldownMs = 5000
const retryBackoffTotalMs = 1000 + 2000 + 4000

function tokenResponse(
  overrides: Record<string, unknown> = {},
  workspaceId = workspace.id,
) {
  return Response.json({
    token: `token-${workspaceId}`,
    expires_at: new Date(Date.now() + expiresInMs).toISOString(),
    user_id: 'uid-1',
    workspace: { id: workspaceId, name: workspace.name, type: 'team' },
    role: 'owner',
    permissions: ['owner:*'],
    ...overrides,
  })
}

function failedResponse(status: number) {
  return new Response(JSON.stringify({ message: 'nope' }), {
    status,
    statusText: `HTTP ${status}`,
  })
}

function createRail() {
  const identity = { uid: 'user-a' as string | null }
  const deps: LegacyWorkspaceTokenRailDeps = {
    currentWorkspace: shallowRef<WorkspaceIdentity | null>(null),
    isLoading: ref(false),
    error: ref<Error | null>(null),
    currentUserUid: () => identity.uid,
    isCurrentUser: (ownerUid: string) => ownerUid === identity.uid,
    getIdToken: vi.fn(async () => 'firebase-token'),
    hasSignedInUser: vi.fn(() => true),
    activeWorkspaceId: vi.fn(() => null),
    switchWorkspace: vi.fn((workspaceId: string) =>
      rail.switchLegacyWorkspace(workspaceId),
    ),
    endWorkspaceSession: vi.fn(() => {
      rail.clearLegacyContext()
      return false
    }),
    persistWorkspaceIdentity: vi.fn(),
    clearSessionStorage: vi.fn(),
    surfacePermanentAuthError: vi.fn(),
    reportTransientRecoveryFailure: vi.fn(),
    reportPermanentAuthFailure: vi.fn(),
  }
  const rail = createLegacyWorkspaceTokenRail(deps)
  return { rail, deps, identity }
}

type SessionKey = 'CURRENT_WORKSPACE' | 'TOKEN' | 'EXPIRES_AT' | 'OWNER_UID'
const sessionKeys: readonly SessionKey[] = [
  'CURRENT_WORKSPACE',
  'TOKEN',
  'EXPIRES_AT',
  'OWNER_UID',
]

function seedSession(
  overrides: Partial<Record<SessionKey, string | null>> = {},
): void {
  const entries: Record<SessionKey, string | null> = {
    CURRENT_WORKSPACE: JSON.stringify(workspace),
    TOKEN: 'token-workspace-123',
    EXPIRES_AT: String(Date.now() + expiresInMs),
    OWNER_UID: 'user-a',
    ...overrides,
  }
  for (const key of sessionKeys) {
    const value = entries[key]
    if (value !== null)
      sessionStorage.setItem(WORKSPACE_STORAGE_KEYS[key], value)
  }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
  vi.spyOn(Math, 'random').mockReturnValue(0)
  mockDistributionTypes.isCloud = true
  mockEnsureSessionCookie.mockResolvedValue(undefined)
  vi.mocked(fetch).mockImplementation((_url, init) => {
    const { workspace_id: workspaceId } = JSON.parse(String(init?.body))
    return Promise.resolve(tokenResponse({}, workspaceId))
  })
})

describe('minting a workspace token', () => {
  it.for([
    {
      failure: 'no signed-in user',
      uid: null,
      idToken: 'firebase-token',
      response: tokenResponse,
      code: 'NOT_AUTHENTICATED',
    },
    {
      failure: 'no identity token',
      uid: 'user-a',
      idToken: undefined,
      response: tokenResponse,
      code: 'NOT_AUTHENTICATED',
    },
    {
      failure: 'a 401',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => failedResponse(401),
      code: 'INVALID_FIREBASE_TOKEN',
    },
    {
      failure: 'a 403',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => failedResponse(403),
      code: 'ACCESS_DENIED',
    },
    {
      failure: 'a 404',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => failedResponse(404),
      code: 'WORKSPACE_NOT_FOUND',
    },
    {
      failure: 'a 500',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => failedResponse(500),
      code: 'TOKEN_EXCHANGE_FAILED',
    },
    {
      failure: 'a body that fails the schema',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => Response.json({ token: 1 }),
      code: 'TOKEN_EXCHANGE_FAILED',
    },
    {
      failure: 'an unparsable expiry',
      uid: 'user-a',
      idToken: 'firebase-token',
      response: () => tokenResponse({ expires_at: 'never' }),
      code: 'TOKEN_EXCHANGE_FAILED',
    },
  ])(
    'fails closed with $code on $failure',
    async ({ uid, idToken, response, code }) => {
      const { rail, deps, identity } = createRail()
      identity.uid = uid
      vi.mocked(deps.getIdToken).mockResolvedValue(idToken)
      vi.mocked(fetch).mockResolvedValue(response())

      await expect(
        rail.switchLegacyWorkspace('workspace-123'),
      ).rejects.toMatchObject({ code })

      expect(rail.workspaceToken.value).toBeNull()
      expect(deps.error.value).toMatchObject({ code })
      expect(deps.persistWorkspaceIdentity).not.toHaveBeenCalled()
    },
  )

  it('discards a mint that lands after the user changes and settles loading', async () => {
    const { rail, deps, identity } = createRail()
    let deliverToken: (value: Response) => void = () => {}
    vi.mocked(fetch).mockReturnValue(
      new Promise<Response>((resolve) => {
        deliverToken = resolve
      }),
    )

    const switching = rail.switchLegacyWorkspace('workspace-123')
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledOnce()
    expect(deps.isLoading.value).toBe(true)
    identity.uid = 'user-b'
    deliverToken(tokenResponse())
    await switching

    expect(rail.workspaceToken.value).toBeNull()
    expect(deps.currentWorkspace.value).toBeNull()
    expect(deps.persistWorkspaceIdentity).not.toHaveBeenCalled()
    expect(deps.error.value).toBeNull()
    expect(deps.isLoading.value).toBe(false)
  })
})

describe('restoring a session', () => {
  it.for([
    { session: 'has no token', overrides: { TOKEN: null } },
    { session: 'belongs to another user', overrides: { OWNER_UID: 'user-b' } },
    { session: 'has expired', overrides: { EXPIRES_AT: '0' } },
    { session: 'has an unparsable expiry', overrides: { EXPIRES_AT: 'soon' } },
    {
      session: 'carries an identity that fails the schema',
      overrides: { CURRENT_WORKSPACE: JSON.stringify({ id: 'workspace-123' }) },
    },
    {
      session: 'carries corrupt identity JSON',
      overrides: { CURRENT_WORKSPACE: '{' },
    },
  ])('does not restore a session that $session', ({ overrides }) => {
    const { rail, deps } = createRail()
    seedSession(overrides)

    expect(rail.initializeFromSession()).toBe(false)

    expect(deps.clearSessionStorage).toHaveBeenCalledOnce()
    expect(deps.currentWorkspace.value).toBeNull()
    expect(rail.hasValidWorkspaceToken()).toBe(false)
  })

  it('restores a valid session and arms its refresh', async () => {
    const { rail, deps } = createRail()
    seedSession()

    expect(rail.initializeFromSession()).toBe(true)

    expect(deps.currentWorkspace.value).toEqual(workspace)
    expect(rail.getWorkspaceToken()).toBe('token-workspace-123')
    await vi.advanceTimersByTimeAsync(expiresInMs - TOKEN_REFRESH_BUFFER_MS)
    expect(deps.switchWorkspace).toHaveBeenCalledExactlyOnceWith(
      'workspace-123',
    )
  })
})

describe('a token that expires beyond the longest timer delay', () => {
  it('is not refreshed in a loop', async () => {
    const { rail } = createRail()
    const expires_at = new Date(Date.now() + sixtyDaysMs).toISOString()
    vi.mocked(fetch).mockImplementation(async () =>
      tokenResponse({ expires_at }),
    )

    await rail.switchLegacyWorkspace('workspace-123')
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetch).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(longestTimerDelayMs)

    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps the session until expiry once refresh retries are exhausted', async () => {
    const { rail, deps } = createRail()
    const expiresAt = Date.now() + sixtyDaysMs
    vi.mocked(fetch)
      .mockImplementation(async () => failedResponse(500))
      .mockResolvedValueOnce(
        tokenResponse({ expires_at: new Date(expiresAt).toISOString() }),
      )
    await rail.switchLegacyWorkspace('workspace-123')

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(expiresAt - Date.now() - 1)
    await refreshing

    expect(deps.endWorkspaceSession).not.toHaveBeenCalled()
    expect(rail.getWorkspaceToken()).toBe('token-workspace-123')

    await vi.advanceTimersByTimeAsync(1)

    expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual([[]])
  })
})

describe('ensureWorkspaceToken', () => {
  it('serves the held token without a mint while it is valid for the target', async () => {
    const { rail } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBe(
      'token-workspace-123',
    )
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.for([
    {
      when: 'nobody is signed in',
      uid: null,
      isCloud: true,
      active: null,
      target: 'workspace-123',
      token: null,
      mints: 0,
    },
    {
      when: 'there is no target workspace',
      uid: 'user-a',
      isCloud: true,
      active: null,
      target: undefined,
      token: null,
      mints: 0,
    },
    {
      when: 'the local active workspace differs',
      uid: 'user-a',
      isCloud: false,
      active: 'workspace-other',
      target: 'workspace-123',
      token: null,
      mints: 0,
    },
    {
      when: 'the local active workspace matches',
      uid: 'user-a',
      isCloud: false,
      active: 'workspace-123',
      target: 'workspace-123',
      token: 'token-workspace-123',
      mints: 1,
    },
    {
      when: 'cloud ignores the local selection',
      uid: 'user-a',
      isCloud: true,
      active: 'workspace-other',
      target: 'workspace-123',
      token: 'token-workspace-123',
      mints: 1,
    },
  ])(
    'resolves $token with $mints mint(s) when $when',
    async ({ uid, isCloud, active, target, token, mints }) => {
      mockDistributionTypes.isCloud = isCloud
      const { rail, deps, identity } = createRail()
      identity.uid = uid
      vi.mocked(deps.activeWorkspaceId).mockReturnValue(active)

      await expect(rail.ensureWorkspaceToken(target)).resolves.toBe(token)
      expect(fetch).toHaveBeenCalledTimes(mints)
    },
  )

  it.for([
    { retry: 'immediately', after: 0, mints: 1 },
    {
      retry: 'just inside the cooldown',
      after: recoveryCooldownMs - 1,
      mints: 1,
    },
    { retry: 'once the cooldown lapses', after: recoveryCooldownMs, mints: 2 },
  ])(
    'backs off a failed recovery: retrying $retry makes $mints mint(s)',
    async ({ after, mints }) => {
      const { rail } = createRail()
      vi.mocked(fetch).mockImplementation(async () => failedResponse(500))

      await expect(
        rail.ensureWorkspaceToken('workspace-123'),
      ).resolves.toBeNull()
      vi.advanceTimersByTime(after)
      await expect(
        rail.ensureWorkspaceToken('workspace-123'),
      ).resolves.toBeNull()

      expect(fetch).toHaveBeenCalledTimes(mints)
    },
  )

  it('retries at once after a revoked selection has been forgotten', async () => {
    const { rail, deps } = createRail()
    vi.mocked(deps.endWorkspaceSession).mockImplementation(() => {
      rail.clearLegacyContext()
      return true
    })
    vi.mocked(fetch).mockResolvedValueOnce(failedResponse(403))

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBe(
      'token-workspace-123',
    )

    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('fails closed and backs off when the mint lands on a different workspace', async () => {
    const { rail } = createRail()
    vi.mocked(fetch).mockResolvedValue(tokenResponse({}, 'workspace-123'))

    await expect(rail.ensureWorkspaceToken('workspace-456')).resolves.toBeNull()
    await expect(rail.ensureWorkspaceToken('workspace-456')).resolves.toBeNull()

    expect(fetch).toHaveBeenCalledOnce()
  })

  it.for([
    {
      failure: 'a 403',
      idToken: 'firebase-token',
      signedIn: true,
      response: () => failedResponse(403),
      ended: [['workspace-999', 'ACCESS_DENIED']],
      surfaced: 1,
      reported: 0,
    },
    {
      failure: 'a 404',
      idToken: 'firebase-token',
      signedIn: true,
      response: () => failedResponse(404),
      ended: [['workspace-999', 'WORKSPACE_NOT_FOUND']],
      surfaced: 1,
      reported: 0,
    },
    {
      failure: 'a 401',
      idToken: 'firebase-token',
      signedIn: true,
      response: () => failedResponse(401),
      ended: [[undefined, 'INVALID_FIREBASE_TOKEN']],
      surfaced: 1,
      reported: 0,
    },
    {
      failure: 'a 500',
      idToken: 'firebase-token',
      signedIn: true,
      response: () => failedResponse(500),
      ended: [],
      surfaced: 0,
      reported: 1,
    },
    {
      failure: 'a missing identity token while signed in',
      idToken: undefined,
      signedIn: true,
      response: tokenResponse,
      ended: [],
      surfaced: 0,
      reported: 1,
    },
    {
      failure: 'a missing identity token after sign-out',
      idToken: undefined,
      signedIn: false,
      response: tokenResponse,
      ended: [[undefined, 'NOT_AUTHENTICATED']],
      surfaced: 1,
      reported: 0,
    },
  ])(
    'classifies $failure during recovery',
    async ({ idToken, signedIn, response, ended, surfaced, reported }) => {
      const { rail, deps } = createRail()
      await rail.switchLegacyWorkspace('workspace-123')
      vi.mocked(deps.getIdToken).mockResolvedValue(idToken)
      vi.mocked(deps.hasSignedInUser).mockReturnValue(signedIn)
      vi.mocked(fetch).mockResolvedValue(response())

      await expect(
        rail.ensureWorkspaceToken('workspace-999'),
      ).resolves.toBeNull()

      expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual(ended)
      expect(deps.surfacePermanentAuthError).toHaveBeenCalledTimes(surfaced)
      expect(deps.reportTransientRecoveryFailure).toHaveBeenCalledTimes(
        reported,
      )
    },
  )

  it('reports a run of transient recovery failures once, with the mint error', async () => {
    const { rail, deps } = createRail()
    vi.mocked(fetch).mockImplementation(async () => failedResponse(500))

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    vi.advanceTimersByTime(recoveryCooldownMs)
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    vi.advanceTimersByTime(recoveryCooldownMs)
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(deps.reportTransientRecoveryFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'TOKEN_EXCHANGE_FAILED' }),
    )
  })

  it('reports again once a recovered token ends the failure run', async () => {
    const { rail, deps } = createRail()
    vi.mocked(fetch)
      .mockResolvedValueOnce(failedResponse(500))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(failedResponse(500))

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    vi.advanceTimersByTime(recoveryCooldownMs)
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBe(
      'token-workspace-123',
    )
    await expect(rail.ensureWorkspaceToken('workspace-999')).resolves.toBeNull()

    expect(deps.reportTransientRecoveryFailure).toHaveBeenCalledTimes(2)
  })

  it('keeps the failure run open when the recovery switch resolves without a legacy token', async () => {
    const { rail, deps } = createRail()
    const firstFailure = new Error('network down')
    vi.mocked(deps.switchWorkspace)
      .mockRejectedValueOnce(firstFailure)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('network down again'))

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    vi.advanceTimersByTime(recoveryCooldownMs)
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    vi.advanceTimersByTime(recoveryCooldownMs)
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()

    expect(deps.switchWorkspace).toHaveBeenCalledTimes(3)
    expect(deps.reportTransientRecoveryFailure).toHaveBeenCalledOnce()
    expect(
      vi.mocked(deps.reportTransientRecoveryFailure).mock.calls[0][0],
    ).toBe(firstFailure)
  })

  it('reports again after the legacy context is cleared', async () => {
    const { rail, deps } = createRail()
    const failureBeforeClear = new Error('network down')
    const failureAfterClear = new Error('network down again')
    vi.mocked(deps.switchWorkspace)
      .mockRejectedValueOnce(failureBeforeClear)
      .mockRejectedValueOnce(failureAfterClear)

    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()
    rail.clearLegacyContext()
    await expect(rail.ensureWorkspaceToken('workspace-123')).resolves.toBeNull()

    const reported = vi.mocked(deps.reportTransientRecoveryFailure).mock.calls
    expect(reported).toHaveLength(2)
    expect(reported[0][0]).toBe(failureBeforeClear)
    expect(reported[1][0]).toBe(failureAfterClear)
  })

  it('collapses concurrent callers onto the in-flight mint', async () => {
    const { rail } = createRail()
    let deliverToken: (value: Response) => void = () => {}
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        deliverToken = resolve
      }),
    )

    const switching = rail.switchLegacyWorkspace('workspace-123')
    const waiters = Promise.all([
      rail.ensureWorkspaceToken('workspace-123'),
      rail.ensureWorkspaceToken('workspace-123'),
    ])
    deliverToken(tokenResponse())
    await switching

    await expect(waiters).resolves.toEqual([
      'token-workspace-123',
      'token-workspace-123',
    ])
    expect(fetch).toHaveBeenCalledOnce()
  })

  it.for([
    {
      distribution: 'cloud',
      isCloud: true,
      token: 'token-workspace-123',
      current: 'workspace-123',
      mints: 2,
    },
    {
      distribution: 'local',
      isCloud: false,
      token: null,
      current: 'workspace-other',
      mints: 1,
    },
  ])(
    'after joining a switch to another workspace on $distribution, resolves $token',
    async ({ isCloud, token, current, mints }) => {
      mockDistributionTypes.isCloud = isCloud
      const { rail, deps } = createRail()
      vi.mocked(deps.activeWorkspaceId).mockReturnValue('workspace-123')

      const switching = rail.switchLegacyWorkspace('workspace-other')
      const recovered = rail.ensureWorkspaceToken('workspace-123')
      await switching

      await expect(recovered).resolves.toBe(token)
      expect(deps.currentWorkspace.value?.id).toBe(current)
      expect(fetch).toHaveBeenCalledTimes(mints)
    },
  )
})

describe('refreshToken', () => {
  it('is a no-op without a workspace context', async () => {
    const { rail } = createRail()

    await rail.refreshToken()

    expect(fetch).not.toHaveBeenCalled()
  })

  it.for([
    {
      failure: 'a 403',
      response: () => failedResponse(403),
      fetches: 2,
      ended: [['workspace-123', 'ACCESS_DENIED']],
      token: undefined,
    },
    {
      failure: 'a 404',
      response: () => failedResponse(404),
      fetches: 2,
      ended: [['workspace-123', 'WORKSPACE_NOT_FOUND']],
      token: undefined,
    },
    {
      failure: 'a 401',
      response: () => failedResponse(401),
      fetches: 2,
      ended: [[undefined, 'INVALID_FIREBASE_TOKEN']],
      token: undefined,
    },
  ])(
    'settles $failure after $fetches exchange(s)',
    async ({ response, fetches, ended, token }) => {
      const { rail, deps } = createRail()
      await rail.switchLegacyWorkspace('workspace-123')
      vi.mocked(fetch).mockResolvedValue(response())

      const refreshing = rail.refreshToken()
      await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
      await refreshing

      expect(fetch).toHaveBeenCalledTimes(fetches)
      expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual(ended)
      expect(rail.getWorkspaceToken()).toBe(token)
    },
  )

  it('retries repeated 500s on a doubling backoff, then keeps the held token', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockImplementation(async () => failedResponse(500))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1999)
    expect(fetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(3999)
    expect(fetch).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetch).toHaveBeenCalledTimes(5)
    await refreshing

    expect(deps.endWorkspaceSession).not.toHaveBeenCalled()
    expect(rail.getWorkspaceToken()).toBe('token-workspace-123')
  })

  it('ends the session without retrying when the mint fails before the exchange', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    mockEnsureSessionCookie.mockRejectedValue(new Error('offline'))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
    await refreshing

    expect(fetch).toHaveBeenCalledOnce()
    expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual([[]])
  })

  it.for([
    { held: 'has expired', clockAdvanceMs: expiresInMs + 1, uid: 'user-a' },
    { held: 'belongs to another user', clockAdvanceMs: 0, uid: 'user-b' },
  ])(
    'ends the session once retries are exhausted and the held token $held',
    async ({ clockAdvanceMs, uid }) => {
      const { rail, deps, identity } = createRail()
      await rail.switchLegacyWorkspace('workspace-123')
      vi.mocked(fetch).mockImplementation(async () => failedResponse(500))
      vi.setSystemTime(Date.now() + clockAdvanceMs)
      identity.uid = uid

      const refreshing = rail.refreshToken()
      await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
      await refreshing

      expect(fetch).toHaveBeenCalledTimes(5)
      expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual([[]])
    },
  )

  it('abandons the retry chain once the workspace context has moved on', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockResolvedValueOnce(failedResponse(500))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(999)
    rail.clearLegacyContext()
    await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
    await refreshing

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(deps.currentWorkspace.value).toBeNull()
    expect(deps.endWorkspaceSession).not.toHaveBeenCalled()
  })

  it('caps scheduled refresh retries and ends the session at expiry', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockImplementation(async () => failedResponse(500))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(60_000)
    await refreshing

    expect(fetch).toHaveBeenCalledTimes(17)
    expect(rail.getWorkspaceToken()).toBe('token-workspace-123')
    expect(deps.error.value).toBeNull()
    expect(deps.endWorkspaceSession).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(expiresInMs - 60_000)

    expect(fetch).toHaveBeenCalledTimes(17)
    expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual([[]])
  })

  // Permanent refresh failures ended the session with nothing but a
  // console.error, so the most actionable auth failure there is produced no
  // telemetry at all. The transient path reports; these did not.
  it('reports a permanent refresh failure with the code that caused it', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockResolvedValue(failedResponse(403))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
    await refreshing

    expect(deps.reportPermanentAuthFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'ACCESS_DENIED' }),
      'legacy_refresh_permanent',
    )
  })

  // The error here is not a transient one, so it skips the retry chain and
  // settles terminally on the first attempt. That is a different route into the
  // same reporting branch than exhausting the retries, and both need covering.
  it('reports a non-transient refresh error that settles without retrying', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    const failure = new Error('network down')
    vi.mocked(deps.switchWorkspace).mockRejectedValue(failure)

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
    await refreshing

    expect(deps.switchWorkspace).toHaveBeenCalledOnce()
    expect(deps.reportPermanentAuthFailure).toHaveBeenCalledExactlyOnceWith(
      failure,
      'legacy_refresh_exhausted',
    )
    expect(deps.endWorkspaceSession).toHaveBeenCalled()
  })

  // The case the stage is named for: transient failures all the way through the
  // retry chain, with nothing left to keep at the end. A held token that is
  // still valid takes the preserve branch instead and must not report.
  it('reports retries exhausted with no token left to keep', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockImplementation(async () => failedResponse(500))
    vi.setSystemTime(Date.now() + expiresInMs + 1)

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(retryBackoffTotalMs)
    await refreshing

    expect(fetch).toHaveBeenCalledTimes(5)
    expect(deps.reportPermanentAuthFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'TOKEN_EXCHANGE_FAILED' }),
      'legacy_refresh_exhausted',
    )
    expect(vi.mocked(deps.endWorkspaceSession).mock.calls).toEqual([[]])
  })

  it('does not call a transient exhaustion that kept its token permanent', async () => {
    const { rail, deps } = createRail()
    await rail.switchLegacyWorkspace('workspace-123')
    vi.mocked(fetch).mockImplementation(async () => failedResponse(500))

    const refreshing = rail.refreshToken()
    await vi.advanceTimersByTimeAsync(60_000)
    await refreshing

    expect(rail.getWorkspaceToken()).toBe('token-workspace-123')
    expect(deps.reportPermanentAuthFailure).not.toHaveBeenCalled()
  })
})
