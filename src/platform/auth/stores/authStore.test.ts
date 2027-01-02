import { fetchHistory } from '@comfyorg/api-client/jobs/fetchJobs'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import { useTelemetry } from '@comfyorg/telemetry'
import { fetchRequests, respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromPartial } from '@total-typescript/shoehorn'
import { FirebaseError } from 'firebase/app'
import type { Auth, User, UserCredential } from 'firebase/auth'
import * as firebaseAuth from 'firebase/auth'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'
import type { IdentityObserver } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { replayIdentityPort } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import type { DesktopHostAuthState } from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { partnerNodeTokens } from '@/platform/auth/partnerNode/partnerNodeTokens'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import {
  ACCOUNT_DELETION_REQUESTED,
  AUTH_HEADER_UNAVAILABLE,
  AuthStoreError,
  NOT_AUTHENTICATED,
  useAuthStore,
} from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import {
  capturePreservedQuery,
  clearPreservedQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import {
  isSurveyReplayRequested,
  requestOnboardingReplay,
} from '@/platform/onboarding/onboardingReplay'
import { refreshRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import {
  isStorageAvailable,
  registerWorkflowPersistence,
  releaseWorkflowStorageAuthFence,
  resetStorageAvailable,
} from '@/platform/workflow/persistence/base/storageIO'
import { getAccountStorageScope } from '@/platform/workflow/persistence/base/storageKeys'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogService } from '@/services/dialogService'

const { mockDistributionTypes } = vi.hoisted(() => ({
  mockDistributionTypes: {
    isCloud: true,
    isDesktop: false,
    DISTRIBUTION: 'cloud',
  },
}))

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

type MockUser = Omit<User, 'getIdToken' | 'delete'> & {
  getIdToken: Mock
  delete: Mock
}

/**
 * The one Auth the identity module resolves for the whole file: the package
 * entry caches it on first use, so every store instance below binds to it.
 */
const mockAuth = fromPartial<Auth>({ currentUser: null })

const CUSTOMERS_URL = /\/customers$/
const CUSTOMER_POST = { method: 'POST', url: CUSTOMERS_URL }

const customerRequestBody = (): Record<string, unknown> | undefined => {
  const body = fetchRequests(CUSTOMERS_URL)[0]?.body
  return typeof body === 'string'
    ? (JSON.parse(body) as Record<string, unknown>)
    : undefined
}

const createCustomerResponse = () => Response.json({ id: 'test-customer-id' })

vi.mock(import('firebase/auth'))

vi.mock(import('@comfyorg/telemetry'))

// Mock useDialogService
vi.mock(import('@/services/dialogService'))
vi.mock<unknown>(
  import('@/platform/distribution/types'),
  () => mockDistributionTypes,
)
vi.mock(import('@/composables/useFeatureFlags'))

beforeEach(() => {
  vi.spyOn(api, 'resetSocket').mockResolvedValue(undefined)
})

async function openJobsAuthBackoff() {
  clearJobsAuthBackoff()
  const jobsFetch = vi.fn(async () => new Response(null, { status: 401 }))
  await fetchHistory(jobsFetch)
  await fetchHistory(jobsFetch)
  expect(jobsFetch).toHaveBeenCalledOnce()
  return jobsFetch
}

describe('useAuthStore', () => {
  let store: ReturnType<typeof useAuthStore>
  let authStateCallback: (user: User | null) => void

  const mockUser: MockUser = {
    uid: 'test-user-id',
    email: 'test@example.com',
    getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
    delete: vi.fn().mockResolvedValue(undefined),
  } as Partial<User> as MockUser

  beforeEach(async () => {
    resetStorageAvailable()
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.SHARE_AUTH)

    vi.mocked(useDialogService, { partial: true }).mockReturnValue({
      showErrorDialog: vi.fn(),
    })

    vi.mocked(firebaseAuth.initializeAuth).mockReturnValue(mockAuth)

    const port = replayIdentityPort(() => mockUser)
    authStateCallback = port.emit
    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(
      (_, callback) => port.register(callback as IdentityObserver),
    )

    respondToFetch(CUSTOMERS_URL, createCustomerResponse)

    store = useAuthStore()
    await vi.waitFor(() => expect(store.isInitialized).toBe(true))

    mockUser.getIdToken.mockResolvedValue('mock-id-token')

    vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue(null)
    vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(null)
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: null,
    })
  })

  describe('token refresh events', () => {
    it('notifyTokenRefreshed increments the rotation trigger (unified rotation driver)', () => {
      store.notifyTokenRefreshed()
      expect(store.tokenRefreshTrigger).toBe(1)
    })
  })

  it('should initialize with the current user', () => {
    expect(store.currentUser).toEqual(mockUser)
    expect(store.isAuthenticated).toBe(true)
    expect(store.userEmail).toBe('test@example.com')
    expect(store.userId).toBe('test-user-id')
    expect(store.loading).toBe(false)
  })

  it('should properly clean up error state between operations', async () => {
    // First, cause an error
    const mockError = new Error('Invalid password')
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValueOnce(
      mockError,
    )

    try {
      await store.login('test@example.com', 'wrong-password')
    } catch {
      // Error expected
    }

    // Now, succeed on next attempt
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValueOnce({
      user: mockUser,
    } as Partial<UserCredential> as UserCredential)

    await store.login('test@example.com', 'correct-password')
  })

  describe('partner-node session revoke', () => {
    it.for([
      { name: 'sign-out', next: () => null, revokes: 1 },
      {
        name: 'an account switch',
        next: () => ({ ...mockUser, uid: 'account-b' }),
        revokes: 1,
      },
      { name: 'the same account again', next: () => mockUser, revokes: 0 },
    ])('revokes $revokes time(s) on $name', ({ next, revokes }) => {
      const revokeAll = vi
        .spyOn(partnerNodeTokens, 'revokeAll')
        .mockResolvedValue(undefined)

      authStateCallback(next())

      expect(revokeAll).toHaveBeenCalledTimes(revokes)
    })
  })

  describe('password update', () => {
    it('updates the signed-in user through the package identity', async () => {
      vi.spyOn(mockAuth, 'currentUser', 'get').mockReturnValue(mockUser)

      await store.updatePassword('hunter22!!')

      expect(firebaseAuth.updatePassword).toHaveBeenCalledWith(
        mockUser,
        'hunter22!!',
      )
    })

    it('refuses with the translated error when nobody is signed in', async () => {
      authStateCallback(null)

      await expect(store.updatePassword('hunter22!!')).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
      })
      expect(firebaseAuth.updatePassword).not.toHaveBeenCalled()
    })
  })

  describe('password reset', () => {
    it('reports an unknown email as sent, so the reset form cannot be used to enumerate accounts', async () => {
      vi.mocked(firebaseAuth.sendPasswordResetEmail).mockRejectedValueOnce({
        code: 'auth/user-not-found',
        message: 'Firebase: Error (auth/user-not-found).',
      })

      await expect(
        store.sendPasswordReset('ghost@example.com'),
      ).resolves.toBeUndefined()
    })

    it('still surfaces every other reset failure', async () => {
      vi.mocked(firebaseAuth.sendPasswordResetEmail).mockRejectedValueOnce({
        code: 'auth/network-request-failed',
        message: 'Firebase: Error (auth/network-request-failed).',
      })

      await expect(
        store.sendPasswordReset('user@example.com'),
      ).rejects.toMatchObject({ code: 'auth/network-request-failed' })
    })
  })

  describe('unified identity source', () => {
    it('the session client listens to the same Auth instance through the package port', async () => {
      const observedAuths = () =>
        vi
          .mocked(firebaseAuth.onAuthStateChanged)
          .mock.calls.map(([auth]) => auth)
      await useWorkspaceAuthStore().mintAtLogin()

      const registeredByFirstMint = observedAuths().length
      expect(
        registeredByFirstMint,
        'the store listener and the port both registered',
      ).toBe(2)
      expect(
        new Set(observedAuths()),
        'every observer, the port included, targets the one Auth instance; identity is not pushed from this store',
      ).toEqual(new Set([mockAuth]))

      await useWorkspaceAuthStore().mintAtLogin()

      expect(
        observedAuths(),
        'a later mint reuses the port the first one subscribed',
      ).toHaveLength(registeredByFirstMint)
    })
  })

  describe('account-scoped browser storage', () => {
    it('scopes Cloud storage to whichever account is signed in', async () => {
      expect(getAccountStorageScope()).toBe('test-user-id:personal')

      authStateCallback(null)
      await nextTick()
      expect(getAccountStorageScope()).toBe('unauthenticated:personal')

      authStateCallback({ ...mockUser, uid: 'next-user-id' })
      await nextTick()
      expect(getAccountStorageScope()).toBe('next-user-id:personal')
    })

    it('keeps two API-key accounts apart when nobody is signed in', async () => {
      authStateCallback(null)
      const keys = useApiKeyAuthStore()
      keys.currentUser = fromPartial<NonNullable<typeof keys.currentUser>>({
        id: 'key-account-a',
      })
      await nextTick()
      expect(getAccountStorageScope()).toBe('key-account-a:personal')

      keys.currentUser = fromPartial<NonNullable<typeof keys.currentUser>>({
        id: 'key-account-b',
      })
      await nextTick()
      expect(getAccountStorageScope()).toBe('key-account-b:personal')
    })
  })

  describe('customer provisioning with API-key sessions', () => {
    beforeEach(() => {
      authStateCallback(null)
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'test-api-key',
      })
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue('test-api-key')
    })

    it('rejects a customer record created before an A->B API key switch', async () => {
      let resolveCreate!: (value: Response) => void
      const createRequestStarted = new Promise<void>((requestStarted) => {
        respondToFetch(CUSTOMER_POST, () => {
          requestStarted()
          return new Promise<Response>((resolve) => {
            resolveCreate = resolve
          })
        })
      })

      const request = store.createCustomer()
      await createRequestStarted
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(
        'another-api-key',
      )
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'another-api-key',
      })
      resolveCreate(createCustomerResponse())

      await expect(request).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
      })
    })

    const accountAFailureResponse = () =>
      Response.json(
        { message: 'account A backend error' },
        { status: 500, statusText: 'Internal Server Error' },
      )

    const switchToAnotherApiKey = () => {
      vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(
        'another-api-key',
      )
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'another-api-key',
      })
    }

    it('withholds a customer-creation error that rejects after an A->B API key switch', async () => {
      let resolveCreate!: (value: Response) => void
      const createRequestStarted = new Promise<void>((requestStarted) => {
        respondToFetch(CUSTOMER_POST, () => {
          requestStarted()
          return new Promise<Response>((resolve) => {
            resolveCreate = resolve
          })
        })
      })

      const request = store.createCustomer()
      await createRequestStarted
      switchToAnotherApiKey()
      resolveCreate(accountAFailureResponse())

      await expect(request).rejects.toMatchObject({
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
      })
    })
  })

  describe('login', () => {
    it('should login with valid credentials', async () => {
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )

      const result = await store.login('test@example.com', 'password')

      expect(firebaseAuth.signInWithEmailAndPassword).toHaveBeenCalledWith(
        mockAuth,
        'test@example.com',
        'password',
      )
      expect(result).toEqual(mockUserCredential)
      expect(store.loading).toBe(false)
    })

    it('should handle login errors', async () => {
      const mockError = new Error('Invalid password')
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockRejectedValue(
        mockError,
      )

      await expect(
        store.login('test@example.com', 'wrong-password'),
      ).rejects.toThrow('Invalid password')

      expect(firebaseAuth.signInWithEmailAndPassword).toHaveBeenCalledWith(
        mockAuth,
        'test@example.com',
        'wrong-password',
      )
      expect(store.loading).toBe(false)
    })

    it('should handle concurrent login attempts correctly', async () => {
      // Set up multiple login promises
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )

      const loginPromise1 = store.login('user1@example.com', 'password1')
      const loginPromise2 = store.login('user2@example.com', 'password2')

      // Resolve both promises
      await Promise.all([loginPromise1, loginPromise2])

      // Verify the loading state is reset
      expect(store.loading).toBe(false)
    })

    it('throws instead of creating a customer when the ID token is unavailable right after sign-in', async () => {
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )
      mockUser.getIdToken.mockResolvedValueOnce(undefined)

      await expect(store.login('test@example.com', 'password')).rejects.toThrow(
        i18n.global.t('toastMessages.userNotAuthenticated'),
      )

      expect(customerRequestBody()).toBeUndefined()
    })
  })

  describe('register', () => {
    it('should register a new user', async () => {
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )

      const result = await store.register('new@example.com', 'password')

      expect(firebaseAuth.createUserWithEmailAndPassword).toHaveBeenCalledWith(
        mockAuth,
        'new@example.com',
        'password',
      )
      expect(result).toEqual(mockUserCredential)
      expect(store.loading).toBe(false)
    })

    it('should handle registration errors', async () => {
      const mockError = new Error('Email already in use')
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockRejectedValue(
        mockError,
      )

      await expect(
        store.register('existing@example.com', 'password'),
      ).rejects.toThrow('Email already in use')

      expect(firebaseAuth.createUserWithEmailAndPassword).toHaveBeenCalledWith(
        mockAuth,
        'existing@example.com',
        'password',
      )
      expect(store.loading).toBe(false)
    })

    it('forwards the turnstile token to createCustomer as turnstile_token', async () => {
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)

      await store.register('new@example.com', 'password', 'turnstile-abc')

      expect(customerRequestBody()).toEqual({
        turnstile_token: 'turnstile-abc',
        signup_source: 'cloud',
      })
    })

    it('omits turnstile_token when no turnstile token is provided', async () => {
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)

      await store.register('new@example.com', 'password')

      expect(customerRequestBody()).toEqual({ signup_source: 'cloud' })
    })

    it('provisions with the completed credential, not whatever identity became current', async () => {
      const completedUser = {
        uid: 'completed-uid',
        email: 'completed@example.com',
        getIdToken: vi.fn().mockResolvedValue('completed-token'),
        delete: vi.fn().mockResolvedValue(undefined),
      } as Partial<User> as MockUser
      const switchedInUser = {
        uid: 'switched-uid',
        getIdToken: vi.fn().mockResolvedValue('switched-token'),
      } as Partial<User> as MockUser
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: completedUser,
      } as Partial<UserCredential> as UserCredential)
      // Auth has already switched to another user by the time provisioning runs.
      authStateCallback(switchedInUser)

      await store.register('completed@example.com', 'password')

      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/customers'),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer completed-token',
          }),
        }),
      )
    })

    it('rolls back the orphaned Firebase user when customer creation fails', async () => {
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)
      // The server-side customer creation (where Turnstile is validated) fails.
      respondToFetch(CUSTOMERS_URL, () =>
        Response.json({}, { status: 403, statusText: 'Forbidden' }),
      )

      await expect(
        store.register('new@example.com', 'password', 'turnstile-bad'),
      ).rejects.toThrow()

      // The just-created user is deleted so the email is freed for retry.
      expect(mockUser.delete).toHaveBeenCalledTimes(1)
    })

    it('reports an orphaning rollback failure to telemetry', async () => {
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)
      mockUser.delete.mockRejectedValue(new Error('delete down'))
      respondToFetch(CUSTOMERS_URL, () =>
        Response.json({}, { status: 403, statusText: 'Forbidden' }),
      )

      await expect(
        store.register('new@example.com', 'password', 'turnstile-bad'),
      ).rejects.toThrow()

      expect(mockUser.delete).toHaveBeenCalledTimes(2)
      expect(
        mockReportError,
        'a silently orphaned account bricks every retry with email-already-in-use and nobody learns',
      ).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'auth',
        errorType: 'auth_signup_rollback_failed',
      })
    })

    it('does not delete the user on a successful registration', async () => {
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)

      await store.register('new@example.com', 'password')

      expect(mockUser.delete).not.toHaveBeenCalled()
    })

    it('does not delete an existing user when customer creation fails during login', async () => {
      // Regression guard: the rollback must be scoped to register only — login
      // signs in an EXISTING user, so a customer hiccup must never delete it.
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({
        user: mockUser,
      } as Partial<UserCredential> as UserCredential)
      respondToFetch(CUSTOMERS_URL, () =>
        Response.json({}, { status: 403, statusText: 'Forbidden' }),
      )

      await expect(
        store.login('test@example.com', 'password'),
      ).rejects.toThrow()
      expect(mockUser.delete).not.toHaveBeenCalled()
    })
  })

  describe('logout', () => {
    it('fences workflow storage only while sign-out is in flight', async () => {
      vi.mocked(firebaseAuth.signOut).mockResolvedValue(undefined)

      const logout = store.logout()
      expect(isStorageAvailable()).toBe(false)
      await logout

      expect(firebaseAuth.signOut).toHaveBeenCalledWith(mockAuth)
      expect(isStorageAvailable()).toBe(true)
    })

    it('should handle logout errors', async ({ onTestFinished }) => {
      const mockError = new Error('Network error')
      vi.mocked(firebaseAuth.signOut).mockRejectedValue(mockError)
      const resumeAfterAbort = vi.fn()
      onTestFinished(
        registerWorkflowPersistence({
          flush: () => {},
          cancel: () => {},
          resumeAfterAbort,
        }),
      )

      await expect(store.logout()).rejects.toThrow('Network error')

      expect(firebaseAuth.signOut).toHaveBeenCalledWith(mockAuth)
      expect(isStorageAvailable()).toBe(true)
      expect(resumeAfterAbort).toHaveBeenCalledOnce()
      expect(mockReportError).toHaveBeenCalledWith(mockError, {
        surface: 'auth',
        errorType: 'failure_logging_out_user',
        level: 'warning',
        tags: { outcome: 'degraded', persistence_resumed: true },
      })
    })

    it('keeps workflow writes fenced when logout fails after Firebase signed out', async () => {
      const mockError = new Error('Network error')
      vi.mocked(firebaseAuth.signOut).mockImplementation(async () => {
        authStateCallback(null)
        throw mockError
      })

      await expect(store.logout()).rejects.toThrow('Network error')

      expect(store.currentUser).toBeNull()
      expect(isStorageAvailable()).toBe(false)
      releaseWorkflowStorageAuthFence()
      expect(isStorageAvailable()).toBe(true)
      expect(mockReportError).toHaveBeenCalledWith(mockError, {
        surface: 'auth',
        errorType: 'failure_logging_out_user',
        level: 'warning',
        tags: { outcome: 'degraded', persistence_resumed: false },
      })
    })
  })

  describe('sendPasswordReset', () => {
    it('delegates to Firebase with the given email', async () => {
      vi.mocked(firebaseAuth.sendPasswordResetEmail).mockResolvedValue(
        undefined,
      )

      await store.sendPasswordReset('test@example.com')

      expect(firebaseAuth.sendPasswordResetEmail).toHaveBeenCalledWith(
        mockAuth,
        'test@example.com',
      )
    })

    it('propagates errors from Firebase', async () => {
      vi.mocked(firebaseAuth.sendPasswordResetEmail).mockRejectedValue(
        new Error('user not found'),
      )

      await expect(
        store.sendPasswordReset('missing@example.com'),
      ).rejects.toThrow('user not found')
    })
  })

  describe('getIdToken', () => {
    it('should return the user ID token', async () => {
      // FIX 2: Reset the mock and set a specific return value
      mockUser.getIdToken.mockReset()
      mockUser.getIdToken.mockResolvedValue('mock-id-token')

      const token = await store.getIdToken()

      expect(mockUser.getIdToken).toHaveBeenCalled()
      expect(token).toBe('mock-id-token')
    })

    it('should return null when no user is logged in', async () => {
      // Simulate logged out state
      authStateCallback(null)

      const token = await store.getIdToken()

      expect(token).toBeUndefined()
    })

    it('discards a token that resolves after the account changes', async () => {
      let resolveToken: (token: string) => void = () => {}
      mockUser.getIdToken.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveToken = resolve
        }),
      )
      const tokenPromise = store.getIdToken()
      const nextUser = {
        ...mockUser,
        uid: 'different-user-id',
        email: 'different@example.com',
        getIdToken: vi.fn().mockResolvedValue('different-user-token'),
      } as MockUser

      authStateCallback(nextUser)
      resolveToken('old-user-token')

      await expect(tokenPromise).resolves.toBeUndefined()
    })

    it('discards an error from a token request that rejects after the account changes', async () => {
      let rejectToken: (error: unknown) => void = () => {}
      mockUser.getIdToken.mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectToken = reject
        }),
      )
      const tokenPromise = store.getIdToken()
      const nextUser = {
        ...mockUser,
        uid: 'different-user-id',
        getIdToken: vi.fn().mockResolvedValue('different-user-token'),
      } as MockUser

      authStateCallback(nextUser)
      rejectToken(
        new FirebaseError(firebaseAuth.AuthErrorCodes.USER_DISABLED, 'stale'),
      )

      await expect(tokenPromise).resolves.toBeUndefined()
      const dialogService = useDialogService()
      expect(dialogService.showErrorDialog).not.toHaveBeenCalled()
    })

    it('should return null for token after login and logout sequence', async () => {
      // Setup mock for login
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )

      // Login
      await store.login('test@example.com', 'password')

      // Simulate successful auth state update after login
      authStateCallback(mockUser)

      // Verify we're logged in and can get a token
      mockUser.getIdToken.mockReset()
      mockUser.getIdToken.mockResolvedValue('mock-id-token')
      expect(await store.getIdToken()).toBe('mock-id-token')

      // Setup mock for logout
      vi.mocked(firebaseAuth.signOut).mockResolvedValue(undefined)

      // Logout
      await store.logout()

      // Simulate successful auth state update after logout
      authStateCallback(null)

      // Verify token is null after logout
      const tokenAfterLogout = await store.getIdToken()
      expect(tokenAfterLogout).toBeUndefined()
    })

    it('should handle network errors gracefully when offline (reproduces issue #4468)', async () => {
      // This test reproduces the issue where Firebase Auth makes network requests when offline
      // and fails without graceful error handling, causing toast error messages

      // Simulate a user with an expired token that requires network refresh
      mockUser.getIdToken.mockReset()

      // Mock network failure (auth/network-request-failed error from Firebase)
      const networkError = new FirebaseError(
        firebaseAuth.AuthErrorCodes.NETWORK_REQUEST_FAILED,
        'mock error',
      )

      mockUser.getIdToken.mockRejectedValue(networkError)

      const token = await store.getIdToken()
      expect(token).toBeUndefined() // Should return undefined instead of throwing
    })

    it('should show error dialog when getIdToken fails with non-network error', async () => {
      // This test verifies that non-network errors trigger the error dialog
      mockUser.getIdToken.mockReset()

      // Mock a non-network error using actual Firebase Auth error code
      const authError = new FirebaseError(
        firebaseAuth.AuthErrorCodes.USER_DISABLED,
        'User account is disabled.',
      )

      mockUser.getIdToken.mockRejectedValue(authError)

      // Should call the error dialog instead of throwing
      const token = await store.getIdToken()

      expect(useDialogService().showErrorDialog).toHaveBeenCalledWith(
        authError,
        {
          title: i18n.global.t('errorDialog.defaultTitle'),
          reportType: 'authenticationError',
        },
      )
      expect(token).toBeUndefined()
    })
  })

  describe('getFreshIdToken', () => {
    const cachedUnless =
      (mint: () => Promise<string>) => (forceRefresh?: boolean) =>
        forceRefresh ? mint() : Promise.resolve('cached-token')

    it.for([
      {
        name: 'a token minted now although a cached one exists',
        mint: async () => 'minted-token',
        token: 'minted-token',
      },
      {
        name: 'the cached token when a new one cannot be minted',
        mint: () =>
          Promise.reject(
            new FirebaseError(
              firebaseAuth.AuthErrorCodes.NETWORK_REQUEST_FAILED,
              'offline',
            ),
          ),
        token: 'cached-token',
      },
    ])('returns $name', async ({ mint, token }) => {
      mockUser.getIdToken.mockImplementation(cachedUnless(mint))

      await expect(store.getFreshIdToken()).resolves.toBe(token)
    })

    it('reports a mint that failed and fell back to the cached token', async () => {
      const offline = new FirebaseError(
        firebaseAuth.AuthErrorCodes.NETWORK_REQUEST_FAILED,
        'offline',
      )
      mockUser.getIdToken.mockImplementation(
        cachedUnless(() => Promise.reject(offline)),
      )

      await store.getFreshIdToken()

      expect(mockReportError).toHaveBeenCalledWith(offline, {
        surface: 'auth',
        errorType: 'auth_id_token_refresh_failed',
      })
    })

    it('leaves getIdToken on the cached token', async () => {
      mockUser.getIdToken.mockImplementation(
        cachedUnless(async () => 'minted-token'),
      )

      await expect(store.getIdToken()).resolves.toBe('cached-token')
    })

    it('returns no token when no user is signed in', async () => {
      authStateCallback(null)

      await expect(store.getFreshIdToken()).resolves.toBeUndefined()
    })

    it('discards a token minted for an account the tab has since left', async () => {
      let finishMint: (token: string) => void = () => {}
      mockUser.getIdToken.mockImplementation(
        cachedUnless(
          () =>
            new Promise((resolve) => {
              finishMint = resolve
            }),
        ),
      )
      const token = store.getFreshIdToken()

      authStateCallback({ ...mockUser, uid: 'different-user-id' })
      finishMint('minted-token')

      await expect(token).resolves.toBeUndefined()
    })
  })

  describe('getAuthHeader', () => {
    it('should handle network errors gracefully when getting Firebase token (reproduces issue #4468)', async () => {
      // This test reproduces the issue where getAuthHeader fails due to network errors
      // when Firebase Auth tries to refresh tokens offline

      // Setup user with network error on token refresh
      mockUser.getIdToken.mockReset()
      const networkError = new FirebaseError(
        firebaseAuth.AuthErrorCodes.NETWORK_REQUEST_FAILED,
        'mock error',
      )
      mockUser.getIdToken.mockRejectedValue(networkError)

      const authHeader = await store.getAuthHeader()
      expect(authHeader).toBeNull() // Should fallback gracefully
    })
  })

  describe('social authentication', () => {
    describe('loginWithGoogle', () => {
      it('should sign in with Google', async () => {
        const mockUserCredential = { user: mockUser }
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(
          mockUserCredential as Partial<UserCredential> as UserCredential,
        )

        const result = await store.loginWithGoogle()

        expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
          mockAuth,
          expect.any(firebaseAuth.GoogleAuthProvider),
        )
        expect(result).toEqual(mockUserCredential)
        expect(store.loading).toBe(false)
      })

      it('never sends a turnstile_token on the customer request (OAuth is exempt)', async () => {
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({
          user: mockUser,
        } as Partial<UserCredential> as UserCredential)

        await store.loginWithGoogle()

        expect(customerRequestBody()).toEqual({ signup_source: 'cloud' })
      })

      it('should handle Google sign in errors', async () => {
        const mockError = new Error('Google authentication failed')
        vi.mocked(firebaseAuth.signInWithPopup).mockRejectedValue(mockError)

        await expect(store.loginWithGoogle()).rejects.toThrow(
          'Google authentication failed',
        )

        expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
          mockAuth,
          expect.any(firebaseAuth.GoogleAuthProvider),
        )
        expect(store.loading).toBe(false)
      })
    })

    describe('finishing a closed popup’s late result', () => {
      const credential = {
        user: mockUser,
      } as Partial<UserCredential> as UserCredential

      it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
        '%s finishes the handed-over credential without opening another popup',
        async (method) => {
          const result = await store[method]({
            resumed: Promise.resolve(credential),
          })

          expect(result).toBe(credential)
          expect(firebaseAuth.signInWithPopup).not.toHaveBeenCalled()
          expect(customerRequestBody()).toEqual({ signup_source: 'cloud' })
          expect(useTelemetry()?.trackAuth).toHaveBeenCalledOnce()
        },
      )

      it.for([
        ['loginWithGoogle', 'signInWithGoogle'],
        ['loginWithGithub', 'signInWithGitHub'],
      ] as const)(
        '%s hands the popup options to the identity',
        async ([method, identityMethod]) => {
          const signIn = vi
            .spyOn(firebaseIdentity, identityMethod)
            .mockResolvedValue(credential)
          const popup = { onResumed: vi.fn(), keepLateResult: () => true }

          await store[method]({ popup })

          expect(signIn).toHaveBeenCalledWith(popup)
        },
      )
    })

    describe('loginWithGithub', () => {
      it('should sign in with Github', async () => {
        const mockUserCredential = { user: mockUser }
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(
          mockUserCredential as Partial<UserCredential> as UserCredential,
        )

        const result = await store.loginWithGithub()

        expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
          mockAuth,
          expect.any(firebaseAuth.GithubAuthProvider),
        )
        expect(result).toEqual(mockUserCredential)
        expect(store.loading).toBe(false)
      })

      it('never sends a turnstile_token on the customer request (OAuth is exempt)', async () => {
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({
          user: mockUser,
        } as Partial<UserCredential> as UserCredential)

        await store.loginWithGithub()

        expect(customerRequestBody()).toEqual({ signup_source: 'cloud' })
      })

      it('should handle Github sign in errors', async () => {
        const mockError = new Error('Github authentication failed')
        vi.mocked(firebaseAuth.signInWithPopup).mockRejectedValue(mockError)

        await expect(store.loginWithGithub()).rejects.toThrow(
          'Github authentication failed',
        )

        expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
          mockAuth,
          expect.any(firebaseAuth.GithubAuthProvider),
        )
        expect(store.loading).toBe(false)
      })
    })

    it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
      '%s aborts provisioning with the explicit gate error when no ID token can be minted',
      async (method) => {
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({
          user: mockUser,
        } as Partial<UserCredential> as UserCredential)
        mockUser.getIdToken.mockResolvedValue('')

        await expect(store[method]()).rejects.toThrow(
          i18n.global.t('toastMessages.userNotAuthenticated'),
        )
        expect(
          customerRequestBody(),
          'provisioning must be gated on a mintable ID token, not attempted and left to fail downstream',
        ).toBeUndefined()
      },
    )

    it('should handle concurrent social login attempts correctly', async () => {
      const mockUserCredential = { user: mockUser }
      vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(
        mockUserCredential as Partial<UserCredential> as UserCredential,
      )

      const googleLoginPromise = store.loginWithGoogle()
      const githubLoginPromise = store.loginWithGithub()

      await Promise.all([googleLoginPromise, githubLoginPromise])

      expect(store.loading).toBe(false)
    })

    describe('sign-up telemetry OR logic', () => {
      const mockUserCredential = {
        user: mockUser,
      } as Partial<UserCredential> as UserCredential

      beforeEach(() => {
        vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(
          mockUserCredential,
        )
      })

      it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
        '%s should track is_new_user=true when Firebase says new user',
        async (method) => {
          vi.mocked(firebaseAuth.getAdditionalUserInfo).mockReturnValue({
            isNewUser: true,
            providerId: 'google.com',
            profile: null,
          })

          await store[method]()

          expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith(
            expect.objectContaining({ is_new_user: true }),
          )
        },
      )

      it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
        '%s should track is_new_user=true when UI options say new user',
        async (method) => {
          vi.mocked(firebaseAuth.getAdditionalUserInfo).mockReturnValue({
            isNewUser: false,
            providerId: 'google.com',
            profile: null,
          })

          await store[method]({ isNewUser: true })

          expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith(
            expect.objectContaining({ is_new_user: true }),
          )
        },
      )

      it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
        '%s should track is_new_user=false when neither source says new user',
        async (method) => {
          vi.mocked(firebaseAuth.getAdditionalUserInfo).mockReturnValue({
            isNewUser: false,
            providerId: 'google.com',
            profile: null,
          })

          await store[method]()

          expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith(
            expect.objectContaining({ is_new_user: false }),
          )
        },
      )

      it.for(['loginWithGoogle', 'loginWithGithub'] as const)(
        '%s should track is_new_user=false when getAdditionalUserInfo returns null',
        async (method) => {
          vi.mocked(firebaseAuth.getAdditionalUserInfo).mockReturnValue(null)

          await store[method]()

          expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith(
            expect.objectContaining({ is_new_user: false }),
          )
        },
      )
    })
  })

  describe('share auth attribution', () => {
    const mockUserCredential = {
      user: mockUser,
      providerId: null,
      operationType: 'signIn',
    } satisfies UserCredential

    const preserveShareAuth = () => {
      capturePreservedQuery(
        PRESERVED_QUERY_NAMESPACES.SHARE_AUTH,
        { share: 'share-1' },
        ['share'],
      )
    }

    const expectShareAuthConsumed = () => {
      expect(
        sessionStorage.getItem('Comfy.PreservedQuery.share_auth'),
      ).toBeNull()
    }

    beforeEach(() => {
      vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue(
        mockUserCredential,
      )
      vi.mocked(firebaseAuth.createUserWithEmailAndPassword).mockResolvedValue(
        mockUserCredential,
      )
      vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue(
        mockUserCredential,
      )
      vi.mocked(firebaseAuth.getAdditionalUserInfo).mockReturnValue({
        isNewUser: true,
        providerId: 'google.com',
        profile: null,
      })
    })

    it('includes share_id on email signup auth completion', async () => {
      preserveShareAuth()

      await store.register('new@example.com', 'password')

      expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith({
        method: 'email',
        is_new_user: true,
        user_id: 'test-user-id',
        email: 'test@example.com',
        share_id: 'share-1',
      })
      expectShareAuthConsumed()
    })

    it('includes share_id on email login auth completion', async () => {
      preserveShareAuth()

      await store.login('test@example.com', 'password')

      expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith({
        method: 'email',
        is_new_user: false,
        user_id: 'test-user-id',
        email: 'test@example.com',
        share_id: 'share-1',
      })
      expectShareAuthConsumed()
    })

    it('includes share_id on Google auth completion', async () => {
      preserveShareAuth()

      await store.loginWithGoogle()

      expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith({
        method: 'google',
        is_new_user: true,
        user_id: 'test-user-id',
        email: 'test@example.com',
        share_id: 'share-1',
      })
      expectShareAuthConsumed()
    })

    it('includes share_id on GitHub auth completion', async () => {
      preserveShareAuth()

      await store.loginWithGithub()

      expect(useTelemetry()?.trackAuth).toHaveBeenCalledWith({
        method: 'github',
        is_new_user: true,
        user_id: 'test-user-id',
        email: 'test@example.com',
        share_id: 'share-1',
      })
      expectShareAuthConsumed()
    })
  })

  describe('getAuthHeaderOrThrow', () => {
    it('returns auth header when authenticated', async () => {
      const header = await store.getAuthHeaderOrThrow()
      expect(header).toEqual({ Authorization: 'Bearer mock-id-token' })
    })

    it('throws AuthStoreError when not authenticated', async () => {
      authStateCallback(null)
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue(null)

      await expect(store.getAuthHeaderOrThrow()).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
      })
    })
  })

  describe('getFirebaseAuthHeaderOrThrow', () => {
    it('returns Firebase auth header when authenticated', async () => {
      const header = await store.getFirebaseAuthHeaderOrThrow()
      expect(header).toEqual({ Authorization: 'Bearer mock-id-token' })
    })

    it('throws AuthStoreError when not authenticated', async () => {
      authStateCallback(null)

      await expect(store.getFirebaseAuthHeaderOrThrow()).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
        code: NOT_AUTHENTICATED,
      })
    })

    it('marks a signed-in user with no token yet as a missing header, not a sign-out', async () => {
      mockUser.getIdToken.mockResolvedValueOnce(undefined)

      const error = await store
        .getFirebaseAuthHeaderOrThrow()
        .catch((e: unknown) => e)

      expect(error).toMatchObject({
        name: 'AuthStoreError',
        code: AUTH_HEADER_UNAVAILABLE,
      })
    })
  })

  describe('createCustomer', () => {
    it('sends signup_source on every call, even with no payload', async () => {
      await store.createCustomer()

      expect(customerRequestBody()).toEqual({ signup_source: 'cloud' })
    })

    it('sends the turnstile token alongside signup_source', async () => {
      await store.createCustomer('token-xyz')

      expect(customerRequestBody()).toEqual({
        turnstile_token: 'token-xyz',
        signup_source: 'cloud',
      })
    })

    it('should use API key auth when no Firebase user is present', async () => {
      authStateCallback(null)
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'test-api-key',
      })

      const result = await store.createCustomer()

      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/customers'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'X-API-KEY': 'test-api-key',
          }),
        }),
      )
      expect(result).toEqual({ id: 'test-customer-id' })
    })

    it('should use Firebase token when Firebase user is present', async () => {
      const result = await store.createCustomer()

      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/customers'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer mock-id-token',
          }),
        }),
      )
      expect(result).toEqual({ id: 'test-customer-id' })
    })

    it('should not fall back to API key when Firebase token retrieval fails', async () => {
      mockUser.getIdToken.mockResolvedValue(undefined)
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'test-api-key',
      })

      await expect(store.createCustomer()).rejects.toThrow()
      expect(useApiKeyAuthStore().getAuthHeader).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('should throw when no auth method is available', async () => {
      authStateCallback(null)
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue(null)

      await expect(store.createCustomer()).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('carries the HTTP status on a non-ok response', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(
        new Response(null, { status: 422, statusText: 'Unprocessable Entity' }),
      )

      const error = await store.createCustomer().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AuthStoreError)
      expect((error as AuthStoreError).status).toBe(422)
    })

    it('names the SSO organization when the server requires SSO', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json(
          { code: 'sso_required', message: 'x', organization_id: 'org_1' },
          { status: 403 },
        ),
      )

      await expect(store.createCustomer()).rejects.toMatchObject({
        name: 'SsoRequiredAuthError',
        organizationId: 'org_1',
      })
    })

    it('marks a sign-in refused because the account is scheduled for deletion', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json(
          {
            error: 'account_deletion_requested',
            message: 'Account deletion has been requested for this account.',
          },
          { status: 400 },
        ),
      )

      await expect(store.createCustomer()).rejects.toMatchObject({
        name: 'AccountDeletionRequestedError',
        status: 400,
        code: ACCOUNT_DELETION_REQUESTED,
        accountId: store.userId,
      })
    })

    it('keeps another 400 refusal an ordinary failure', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json(
          { error: 'account_deleted', message: 'Account has been deleted' },
          { status: 400 },
        ),
      )

      const error = await store.createCustomer().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AuthStoreError)
      expect((error as AuthStoreError).code).toBeUndefined()
    })

    it('throws when the response is ok but carries no customer id', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({}))

      await expect(store.createCustomer()).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.failedToCreateCustomer', {
          error: 'No customer ID returned',
        }),
      })
    })
  })

  describe('jobs auth backoff', () => {
    const accountB: MockUser = {
      ...mockUser,
      uid: 'account-b-id',
      email: 'b@example.com',
    }

    it.for([
      { change: 'a token refresh', apply: () => store.notifyTokenRefreshed() },
      {
        change: 'a direct account switch',
        apply: () => authStateCallback(accountB),
      },
      { change: 'sign-out', apply: () => authStateCallback(null) },
    ])(
      'lets the next /jobs poll reach the server after $change',
      async ({ apply }) => {
        const jobsFetch = await openJobsAuthBackoff()

        apply()
        await nextTick()
        await fetchHistory(jobsFetch)

        expect(jobsFetch).toHaveBeenCalledTimes(2)
      },
    )
  })

  describe('socket credential refresh', () => {
    const tokenResponse = (token: string) =>
      Response.json({
        token,
        expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
        user_id: mockUser.uid,
        workspace: {
          id: 'workspace-personal',
          name: 'Personal',
          type: 'personal',
        },
        role: 'owner',
        permissions: ['owner:*'],
      })

    it('re-mints the unified token instead of returning the cached one', async () => {
      const minted = ['cached-token', 'reminted-token']
      respondToFetch(/\/auth\/token$/, () => tokenResponse(minted.shift()!))

      await expect(store.getAuthToken()).resolves.toBe('cached-token')
      await expect(store.getAuthToken()).resolves.toBe('cached-token')
      await expect(store.getAuthToken({ forceRefresh: true })).resolves.toBe(
        'reminted-token',
      )
    })

    it('has no token when the re-mint is refused', async () => {
      respondToFetch(/\/auth\/token$/, () => tokenResponse('cached-token'))
      await expect(store.getAuthToken()).resolves.toBe('cached-token')

      respondToFetch(
        /\/auth\/token$/,
        () => new Response(null, { status: 503 }),
      )

      await expect(
        store.getAuthToken({ forceRefresh: true }),
      ).resolves.toBeUndefined()
    })
  })

  describe('realtime socket identity lifecycle', () => {
    const accountB: MockUser = {
      ...mockUser,
      uid: 'account-b-id',
      email: 'b@example.com',
    }

    it('does not reset the socket on the initial sign-in', () => {
      expect(api.resetSocket).not.toHaveBeenCalled()
    })

    it('reconnects the socket on a direct A -> B account switch', () => {
      vi.mocked(api.resetSocket).mockClear()

      authStateCallback(accountB)

      expect(api.resetSocket).toHaveBeenCalledTimes(1)
    })

    it('clears an onboarding replay on a direct account switch', () => {
      requestOnboardingReplay(mockUser.uid)

      authStateCallback(accountB)

      expect(isSurveyReplayRequested(mockUser.uid)).toBe(false)
    })

    it('discards a remote config response from the previous account', async () => {
      let resolveAccountA: ((response: Response) => void) | undefined
      let accountASignal: AbortSignal | undefined
      vi.spyOn(api, 'fetchApi')
        .mockImplementationOnce(
          (_route, options) =>
            new Promise<Response>((resolve) => {
              accountASignal = options?.signal ?? undefined
              options?.onAuthHeader?.(true)
              resolveAccountA = resolve
            }),
        )
        .mockImplementationOnce(async (_route, options) => {
          options?.onAuthHeader?.(true)
          return new Response(
            JSON.stringify({ subscription_required: false }),
            { status: 200 },
          )
        })

      const accountARefresh = refreshRemoteConfig()
      await vi.waitFor(() => expect(api.fetchApi).toHaveBeenCalledTimes(1))

      authStateCallback(accountB)
      expect(accountASignal?.aborted).toBe(true)
      expect(useRemoteConfigStore().loadState).toBe('unloaded')

      await refreshRemoteConfig()
      resolveAccountA?.(
        new Response(JSON.stringify({ subscription_required: true }), {
          status: 200,
        }),
      )
      await accountARefresh

      expect(useRemoteConfigStore().config.subscription_required).toBe(false)
    })

    it('does not reconnect on a same-account token refresh', () => {
      vi.mocked(api.resetSocket).mockClear()

      authStateCallback(mockUser)

      expect(api.resetSocket).not.toHaveBeenCalled()
    })

    it('reconnects the socket on sign-out', () => {
      vi.mocked(api.resetSocket).mockClear()

      authStateCallback(null)

      expect(api.resetSocket).toHaveBeenCalledTimes(1)
    })

    it('does not reconnect when transitioning from signed-out to signed-in', () => {
      authStateCallback(null)
      vi.mocked(api.resetSocket).mockClear()

      authStateCallback(accountB)

      expect(api.resetSocket).not.toHaveBeenCalled()
    })
  })
})

describe('useAuthStore in local/desktop distribution', () => {
  // Every prior describe block above runs with isCloud: true (see the
  // top-level mockDistributionTypes). Sign-in itself has no isCloud branch:
  // login/loginWithGoogle/loginWithGithub call the package's identity
  // object unconditionally. This block proves that directly instead of
  // inferring it from the cloud-mode suite, and pins the one thing that
  // *should* differ: the cloud-only side effects (socket reset, workspace
  // JWT mint) must not fire when isCloud is false.
  let store: ReturnType<typeof useAuthStore>
  let authStateCallback: (user: User | null) => void

  const mockUser: MockUser = {
    uid: 'local-user-id',
    email: 'local@example.com',
    getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
    delete: vi.fn().mockResolvedValue(undefined),
  } as Partial<User> as MockUser

  beforeEach(async () => {
    resetStorageAvailable()
    mockDistributionTypes.isCloud = false
    mockDistributionTypes.isDesktop = false
    mockDistributionTypes.DISTRIBUTION = 'localhost'

    vi.mocked(firebaseAuth.initializeAuth).mockReturnValue(mockAuth)

    const port = replayIdentityPort(() => mockUser)
    authStateCallback = port.emit
    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(
      (_, callback) => port.register(callback as IdentityObserver),
    )
    vi.mocked(firebaseAuth.onIdTokenChanged).mockImplementation(() => vi.fn())

    respondToFetch(CUSTOMERS_URL, createCustomerResponse)

    store = useAuthStore()
    await vi.waitFor(() => expect(store.isInitialized).toBe(true))
    mockUser.getIdToken.mockResolvedValue('mock-id-token')
    vi.mocked(api.resetSocket).mockClear()
  })

  afterEach(() => {
    mockDistributionTypes.isCloud = true
    mockDistributionTypes.isDesktop = false
    mockDistributionTypes.DISTRIBUTION = 'cloud'
  })

  it('signs in with email through the same package identity path as cloud', async () => {
    vi.mocked(firebaseAuth.signInWithEmailAndPassword).mockResolvedValue({
      user: mockUser,
    } as Partial<UserCredential> as UserCredential)

    const result = await store.login('local@example.com', 'password')

    expect(result.user).toEqual(mockUser)
    expect(store.loading).toBe(false)
  })

  it('leaves workflow storage open during and after logout', async () => {
    vi.mocked(firebaseAuth.signOut).mockResolvedValue(undefined)

    const logout = store.logout()
    expect(isStorageAvailable()).toBe(true)
    await logout

    expect(isStorageAvailable()).toBe(true)
  })

  it('signs in with Google through the same package identity path as cloud', async () => {
    vi.mocked(firebaseAuth.signInWithPopup).mockResolvedValue({
      user: mockUser,
    } as Partial<UserCredential> as UserCredential)

    const result = await store.loginWithGoogle()

    expect(firebaseAuth.signInWithPopup).toHaveBeenCalledWith(
      mockAuth,
      expect.any(firebaseAuth.GoogleAuthProvider),
    )
    expect(result.user).toEqual(mockUser)
  })

  it('does not reset the realtime socket on identity change, unlike cloud', () => {
    const accountB: MockUser = {
      uid: 'local-user-b',
      email: 'local-b@example.com',
      getIdToken: vi.fn().mockResolvedValue('mock-id-token-b'),
      delete: vi.fn().mockResolvedValue(undefined),
    } as Partial<User> as MockUser

    authStateCallback(accountB)

    expect(
      api.resetSocket,
      'socket re-handshake is a cloud-only side effect (isCloud && identityChanged); local/desktop has no realtime socket to reset',
    ).not.toHaveBeenCalled()
  })

  it('does not attempt to mint a workspace JWT on sign-in, unlike cloud', () => {
    const workspaceAuth = useWorkspaceAuthStore()
    const mintSpy = vi.spyOn(workspaceAuth, 'mintAtLogin')

    authStateCallback(mockUser)

    expect(
      mintSpy,
      'mintAtLogin is gated on isCloud; local/desktop has no Cloud workspace JWT to mint',
    ).not.toHaveBeenCalled()
  })

  it('waits for workspace initialization when a workspace credential is required', async () => {
    const teams = useTeamWorkspaceStore()
    Object.assign(teams, { activeWorkspaceId: null, initState: 'loading' })
    let finishInitialization!: () => void
    const initialization = new Promise<void>((resolve) => {
      finishInitialization = resolve
    })
    vi.spyOn(teams, 'initialize').mockReturnValue(initialization)
    const headers = { Authorization: 'Bearer ws-token' } as const
    const ensureHeader = vi
      .spyOn(useWorkspaceAuthStore(), 'ensureWorkspaceAuthHeader')
      .mockResolvedValue(headers)

    const context = store.getWorkspaceAuthContext({ requireWorkspace: true })
    expect(teams.initialize).toHaveBeenCalledOnce()
    expect(ensureHeader).not.toHaveBeenCalled()
    Object.assign(teams, { activeWorkspaceId: 'ws-ready', initState: 'ready' })
    finishInitialization()

    await expect(context).resolves.toEqual({
      headers,
      workspaceId: 'ws-ready',
    })
    expect(ensureHeader).toHaveBeenCalledWith('ws-ready')
  })

  describe('with the Desktop host session', () => {
    const hostBridge = (state: DesktopHostAuthState) => {
      const listeners = new Set<(next: DesktopHostAuthState) => void>()
      return {
        getState: vi.fn(async () => state),
        getWorkspaceToken: vi.fn(
          async (_workspaceId: string): Promise<string | null> => 'host-token',
        ),
        requestSignIn: vi.fn(async () => state),
        signOut: vi.fn(async (): Promise<DesktopHostAuthState> => ({
          status: 'signed_out',
        })),
        onChanged: vi.fn((listener: (next: DesktopHostAuthState) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        }),
        push: (next: DesktopHostAuthState) =>
          listeners.forEach((listener) => listener(next)),
      }
    }

    beforeEach(() => {
      vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue({
        'X-API-KEY': 'stored-key',
      })
    })

    afterEach(() => stopDesktopHostSession())

    it('uses the Desktop account over the Firebase user and stored API key', async () => {
      const bridge = hostBridge({
        status: 'signed_in',
        userId: 'host-user',
        email: 'host@example.com',
        workspaceId: 'ws-host',
      })
      await startDesktopHostSession(bridge)

      expect(store.isAuthenticated).toBe(true)
      expect(store.userId).toBe('host-user')
      expect(store.userEmail).toBe('host@example.com')
      await expect(store.getWorkspaceAuthToken()).resolves.toBe('host-token')
      await expect(store.getAuthToken()).resolves.toBe('host-token')
      const hostHeader = { Authorization: 'Bearer host-token' }
      await expect(store.getAuthHeader()).resolves.toEqual(hostHeader)
      await expect(store.getUserAuthHeader()).resolves.toEqual(hostHeader)
      await expect(store.getWorkspaceAuthHeader()).resolves.toEqual(hostHeader)
      await expect(store.getWorkspaceAuthContext()).resolves.toEqual({
        headers: hostHeader,
        workspaceId: 'ws-host',
      })
      expect(bridge.getWorkspaceToken).toHaveBeenCalledWith('ws-host')
      expect(mockUser.getIdToken).not.toHaveBeenCalled()
    })

    it('answers a fresh-token request from Desktop without minting through Firebase', async () => {
      await startDesktopHostSession(
        hostBridge({
          status: 'signed_in',
          userId: 'host-user',
          workspaceId: 'ws-host',
        }),
      )

      await expect(store.getFreshIdToken()).resolves.toBe('host-token')
      expect(mockUser.getIdToken).not.toHaveBeenCalled()
    })

    it("loads the host account's workspaces when Desktop signs in", async () => {
      const initialize = vi
        .spyOn(useTeamWorkspaceStore(), 'initialize')
        .mockResolvedValue()
      const bridge = hostBridge({ status: 'signed_out' })
      await startDesktopHostSession(bridge)
      expect(initialize).not.toHaveBeenCalled()

      bridge.push({
        status: 'signed_in',
        userId: 'host-user',
        workspaceId: 'ws-host',
      })

      await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    })

    it("loads the host account's workspaces when Desktop signed in before the store started", async () => {
      store.$dispose()
      const initialize = vi
        .spyOn(useTeamWorkspaceStore(), 'initialize')
        .mockResolvedValue()
      await startDesktopHostSession(
        hostBridge({
          status: 'signed_in',
          userId: 'host-user',
          workspaceId: 'ws-host',
        }),
      )
      await nextTick()
      expect(initialize).not.toHaveBeenCalled()

      useAuthStore()

      expect(initialize).toHaveBeenCalledOnce()
    })

    it('drops workspaces loaded for the Firebase account when Desktop signs in', async () => {
      const teams = useTeamWorkspaceStore()
      teams.initState = 'ready'
      const reset = vi.spyOn(teams, 'resetForIdentityChange')
      const clearWorkspace = vi.spyOn(
        useWorkspaceAuthStore(),
        'clearWorkspaceContext',
      )
      const initialize = vi.spyOn(teams, 'initialize').mockResolvedValue()
      const bridge = hostBridge({ status: 'signed_out' })
      await startDesktopHostSession(bridge)

      bridge.push({
        status: 'signed_in',
        userId: 'host-user',
        workspaceId: 'ws-host',
      })
      await nextTick()

      expect(clearWorkspace).toHaveBeenCalled()
      expect(reset).toHaveBeenCalledOnce()
      expect(reset.mock.invocationCallOrder[0]).toBeLessThan(
        initialize.mock.invocationCallOrder[0],
      )
    })

    it('has no workspace credential when no workspace is known', async () => {
      const bridge = hostBridge({ status: 'signed_in', userId: 'host-user' })
      await startDesktopHostSession(bridge)

      await expect(store.getWorkspaceAuthToken()).resolves.toBeUndefined()
      await expect(store.getAuthToken()).resolves.toBeUndefined()
      await expect(store.getWorkspaceAuthHeader()).resolves.toBeNull()
      expect(bridge.getWorkspaceToken).not.toHaveBeenCalled()
    })

    it('keeps the existing sign-in while no Desktop account is signed in', async () => {
      const bridge = hostBridge({ status: 'signed_out' })
      await startDesktopHostSession(bridge)

      expect(store.isAuthenticated).toBe(true)
      expect(store.userId).toBe('local-user-id')
      await expect(store.getAuthToken()).resolves.toBe('mock-id-token')
      expect(bridge.getWorkspaceToken).not.toHaveBeenCalled()
    })

    it('drops a token fetched for a workspace the tab switched away from', async () => {
      const bridge = hostBridge({ status: 'signed_in', userId: 'host-user' })
      let release: (token: string) => void = () => {}
      bridge.getWorkspaceToken.mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve
        }),
      )
      await startDesktopHostSession(bridge)
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })

      const fetching = store.getWorkspaceAuthToken()
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
      release('token-for-a')

      await expect(fetching).resolves.toBeUndefined()
    })

    it.for([
      { name: 'matches', hostWorkspace: 'ws-a', expected: 'host-token' },
      { name: 'differs', hostWorkspace: 'ws-b', expected: undefined },
    ])(
      'uses the Desktop token for this tab only when its workspace $name',
      async ({ hostWorkspace, expected }) => {
        const bridge = hostBridge({ status: 'signed_in', userId: 'host-user' })
        bridge.getWorkspaceToken.mockImplementation(async (workspaceId) =>
          workspaceId === hostWorkspace ? 'host-token' : null,
        )
        await startDesktopHostSession(bridge)
        Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })

        await expect(store.getWorkspaceAuthToken()).resolves.toBe(expected)
        await expect(store.getWorkspaceAuthHeader()).resolves.toEqual(
          expected ? { Authorization: `Bearer ${expected}` } : null,
        )
        expect(bridge.getWorkspaceToken).toHaveBeenCalledWith('ws-a')
      },
    )

    it('returns the workspace token or refuses, never another credential', async () => {
      const bridge = hostBridge({ status: 'signed_in', userId: 'host-user' })
      bridge.getWorkspaceToken.mockImplementation(async (workspaceId) =>
        workspaceId === 'ws-a' ? 'host-token' : null,
      )
      await startDesktopHostSession(bridge)

      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
      await expect(store.getWorkspaceAuthTokenOrThrow()).resolves.toBe(
        'host-token',
      )

      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
      await expect(store.getWorkspaceAuthTokenOrThrow()).rejects.toMatchObject({
        name: 'AuthStoreError',
        message: i18n.global.t('toastMessages.userNotAuthenticated'),
      })
    })

    it('signs Desktop out on logout and drops an earlier stored API key', async () => {
      const apiKeyStore = useApiKeyAuthStore()
      let storedKey: string | null = 'stored-key'
      vi.mocked(apiKeyStore.getApiKey).mockImplementation(() => storedKey)
      vi.mocked(apiKeyStore.clearStoredApiKey).mockImplementation(async () => {
        storedKey = null
      })
      const bridge = hostBridge({ status: 'signed_in', userId: 'host-user' })
      await startDesktopHostSession(bridge)

      await store.logout()

      expect(bridge.signOut).toHaveBeenCalledOnce()
      expect(store.userId).not.toBe('host-user')
      expect(apiKeyStore.clearStoredApiKey).toHaveBeenCalledOnce()
      expect(apiKeyStore.getApiKey()).toBeNull()
    })

    it('keeps the stored API key on a logout that was not a Desktop host one', async () => {
      const apiKeyStore = useApiKeyAuthStore()
      vi.mocked(apiKeyStore.getApiKey).mockReturnValue('stored-key')
      await startDesktopHostSession(hostBridge({ status: 'signed_out' }))

      await store.logout()

      expect(apiKeyStore.clearStoredApiKey).not.toHaveBeenCalled()
    })

    it('reports a failed logout when Desktop keeps its session', async () => {
      const signedIn: DesktopHostAuthState = {
        status: 'signed_in',
        userId: 'host-user',
      }
      const bridge = hostBridge(signedIn)
      bridge.signOut.mockResolvedValue(signedIn)
      await startDesktopHostSession(bridge)

      await expect(store.logout()).rejects.toBeInstanceOf(AuthStoreError)
      expect(store.isAuthenticated).toBe(true)
    })

    it('keeps the Firebase user when Desktop does not share its session', async () => {
      await startDesktopHostSession(hostBridge({ status: 'disabled' }))

      expect(store.userId).toBe('local-user-id')
      await expect(store.getAuthToken()).resolves.toBe('mock-id-token')
    })
  })
})

describe('store construction order', () => {
  const mockAuth = fromPartial<Auth>({ currentUser: null })
  const mockUser: MockUser = {
    uid: 'construction-user-id',
    email: 'construction@example.com',
    getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
    delete: vi.fn().mockResolvedValue(undefined),
  } as Partial<User> as MockUser
  const tokenResponse = {
    token: 'construction-token',
    expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
    user_id: 'uid-1',
    workspace: { id: 'workspace-personal', name: 'Personal', type: 'personal' },
    role: 'owner',
    permissions: ['owner:*'],
  }

  beforeEach(() => {
    vi.mocked(useDialogService, { partial: true }).mockReturnValue({
      showErrorDialog: vi.fn(),
    })
    vi.mocked(firebaseAuth.initializeAuth).mockReturnValue(mockAuth)
    vi.mocked(firebaseAuth.onIdTokenChanged).mockImplementation(() => vi.fn())
    mockUser.getIdToken.mockResolvedValue('mock-id-token')
    respondToFetch(CUSTOMERS_URL, createCustomerResponse)
    respondToFetch(/\/auth\/token$/, () => Response.json(tokenResponse))
  })

  it('building the workspace store first subscribes its port and mints once Firebase delivers on its microtask', async () => {
    const port = replayIdentityPort(() => mockUser)
    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(
      (_, callback) => port.register(callback as IdentityObserver),
    )

    const workspaceAuth = useWorkspaceAuthStore()
    await vi.waitFor(() => expect(useAuthStore().isInitialized).toBe(true))

    expect(
      port.observers.size,
      'the authStore listener and the session client port',
    ).toBe(2)
    await expect(workspaceAuth.mintAtLogin()).resolves.toBe(true)
    expect(workspaceAuth.getUnifiedToken()).toBe('construction-token')
  })
})

describe('a stored API key while Firebase restores the saved sign-in', () => {
  const EARLIER_KEY = { 'X-API-KEY': 'earlier-account-key' }
  const firebaseObservers: IdentityObserver[] = []
  const firebaseReports = (user: User | null) =>
    firebaseObservers.forEach((observer) => observer(user))
  const storeHoldingAnEarlierKey = () => {
    const store = useAuthStore()
    vi.mocked(useApiKeyAuthStore().getAuthHeader).mockReturnValue(EARLIER_KEY)
    return store
  }

  beforeEach(() => {
    firebaseObservers.length = 0
    vi.mocked(useDialogService, { partial: true }).mockReturnValue({
      showErrorDialog: vi.fn(),
    })
    vi.mocked(firebaseAuth.initializeAuth).mockReturnValue(
      fromPartial<Auth>({ currentUser: null }),
    )
    vi.mocked(firebaseAuth.onIdTokenChanged).mockImplementation(() => vi.fn())
    vi.mocked(firebaseAuth.onAuthStateChanged).mockImplementation(
      (_, callback) => {
        firebaseObservers.push(callback as IdentityObserver)
        return vi.fn()
      },
    )
  })

  it('sends no credential before Firebase has answered', async () => {
    const store = storeHoldingAnEarlierKey()

    await expect(store.getAuthHeader()).resolves.toBeNull()
    await expect(store.getWorkspaceAuthHeader()).resolves.toBeNull()
  })

  it('sends the stored key once Firebase confirms that nobody is signed in', async () => {
    const store = storeHoldingAnEarlierKey()

    firebaseReports(null)

    await expect(store.getAuthHeader()).resolves.toEqual(EARLIER_KEY)
    await expect(store.getWorkspaceAuthHeader()).resolves.toEqual(EARLIER_KEY)
  })

  it('keeps the stored key when the first Firebase answer is that nobody is signed in', () => {
    storeHoldingAnEarlierKey()
    vi.mocked(useApiKeyAuthStore().getApiKey).mockReturnValue(
      'earlier-account-key',
    )

    firebaseReports(null)

    expect(useApiKeyAuthStore().clearStoredApiKey).not.toHaveBeenCalled()
  })
})
