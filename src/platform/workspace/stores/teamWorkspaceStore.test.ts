import { ssoFlowStore } from '@comfyorg/account-core/telemetry'
import type {
  ListInvitesResponse,
  ListMembersResponse,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { computed, nextTick } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { stubAccountIdentityPort } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import type {
  DesktopHostAuthBridge,
  DesktopHostAuthState,
} from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { provideEnsureSessionCookie } from '@/platform/auth/session/sessionCookieAccess'
import { SessionRevokedError } from '@/platform/auth/session/sessionRevokedError'
import { trackSsoSignInCompleted } from '@/platform/auth/sso/ssoTelemetry'
import { AuthStoreError } from '@/platform/auth/stores/authStore'
import { WorkspaceAuthError } from '@/platform/auth/workspace/workspaceAuthError'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import {
  captureSafeExtensionBoot,
  isSafeExtensionBootActive,
} from '@/platform/customNodes/safeExtensionBoot'
import {
  NoWorkspaceAccessError,
  WorkspaceApiError as mockWorkspaceApiError,
} from '@/platform/remote/ingest/ingestApiError'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { OpenCloudSsoChoiceRequired } from '@/platform/workspace/openCloudLaunch'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

import { sortWorkspaces, useTeamWorkspaceStore } from './teamWorkspaceStore'

vi.mock(import('@/composables/useFeatureFlags'))

const mockDistributionTypes = vi.hoisted(() => ({ isCloud: true }))

vi.mock(import('@/platform/distribution/types'), () => mockDistributionTypes)

vi.mock(import('firebase/auth'))

const mockClearWorkflowRestoreState = vi.hoisted(() => vi.fn())
const mockPrepareWorkflowWorkspaceTransition = vi.hoisted(() => vi.fn())

vi.mock(import('@/platform/workflow/persistence/base/storageIO'), () => ({
  clearWorkflowRestoreState: mockClearWorkflowRestoreState,
  prepareWorkflowWorkspaceTransition: mockPrepareWorkflowWorkspaceTransition,
}))

const mockEnsureSessionCookie = vi.fn<() => Promise<void>>()
provideEnsureSessionCookie(mockEnsureSessionCookie)

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

// Mock workspaceApi
const mockWorkspaceApi = vi.hoisted(() => ({
  list: vi.fn(),
  getCurrentWorkspace: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  leave: vi.fn(),
  listMembers: vi.fn(),
  removeMember: vi.fn(),
  updateMemberRole: vi.fn(),
  listInvites: vi.fn(),
  createInvite: vi.fn(),
  revokeInvite: vi.fn(),
  resendInvite: vi.fn(),
  acceptInvite: vi.fn(),
  accessBillingPortal: vi.fn(),
}))

vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock<unknown>(import('@/platform/workspace/api/workspaceApi'), () => ({
  workspaceApi: mockWorkspaceApi,
}))

// Mock localStorage
const mockLocalStorage = vi.hoisted(() => {
  const store: Record<string, string> = {}
  return {
    getItem: vi.fn((_key: string): string | null => store[_key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      Object.keys(store).forEach((key) => delete store[key])
    }),
  }
})

// Mock window.location.reload
const mockReload = vi.fn()
const mockLocation = {
  reload: mockReload,
  origin: 'http://localhost',
  href: 'http://localhost/',
}
Object.defineProperty(window, 'location', {
  value: mockLocation,
  writable: true,
})

// Test data
const mockPersonalWorkspace = {
  id: 'ws-personal-123',
  name: 'Personal',
  type: 'personal' as const,
  role: 'owner' as const,
  created_at: '2026-01-01T00:00:00Z',
  joined_at: '2026-01-01T00:00:00Z',
}

const mockTeamWorkspace = {
  id: 'ws-team-456',
  name: 'Team Alpha',
  type: 'team' as const,
  role: 'owner' as const,
  created_at: '2026-02-01T00:00:00Z',
  joined_at: '2026-02-01T00:00:00Z',
}

const mockMemberWorkspace = {
  id: 'ws-team-789',
  name: 'Team Beta',
  type: 'team' as const,
  role: 'member' as const,
  created_at: '2026-03-01T00:00:00Z',
  joined_at: '2026-03-01T00:00:00Z',
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function expectCleanupBeforeContextAndReload(): void {
  expect(mockPrepareWorkflowWorkspaceTransition).toHaveBeenCalledOnce()
  expect(
    mockPrepareWorkflowWorkspaceTransition.mock.invocationCallOrder[0],
  ).toBeLessThan(
    vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mock
      .invocationCallOrder[0],
  )
  expect(
    vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mock
      .invocationCallOrder[0],
  ).toBeLessThan(mockReload.mock.invocationCallOrder[0])
}

beforeEach(() => {
  stubAccountIdentityPort()
  useCurrentUser().userEmail = computed(() => null)

  Object.assign(useWorkspaceAuthStore(), {
    bootTabWorkspaceId: null,
    currentWorkspace: null,
    workspaceToken: null,
    isLoading: false,
    error: null,
    isAuthenticated: false,
  })
  vi.mocked(useWorkspaceAuthStore().init).mockImplementation(() => {})
  vi.mocked(useWorkspaceAuthStore().destroy).mockImplementation(() => {})
  vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
    false,
  )
  vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockResolvedValue(
    undefined,
  )
  vi.mocked(useWorkspaceAuthStore().refreshToken).mockResolvedValue(undefined)
  vi.mocked(useWorkspaceAuthStore().getWorkspaceAuthHeader).mockReturnValue(
    null,
  )
  vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mockImplementation(
    () => {},
  )
})

describe('useTeamWorkspaceStore', () => {
  beforeEach(() => {
    mockDistributionTypes.isCloud = true
    vi.stubGlobal('localStorage', mockLocalStorage)
    sessionStorage.clear()

    vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
      false,
    )
    vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockResolvedValue(
      undefined,
    )
    mockEnsureSessionCookie.mockResolvedValue(undefined)

    // Default mock responses
    mockWorkspaceApi.list.mockResolvedValue({
      workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
    })
    mockLocalStorage.getItem.mockReturnValue(null)
  })

  describe('initial state', () => {
    it('has correct initial state values', () => {
      const store = useTeamWorkspaceStore()

      expect(store.initState).toBe('uninitialized')
      expect(store.workspaces).toEqual([])
      expect(store.activeWorkspaceId).toBeNull()
      expect(store.error).toBeNull()
      expect(store.isCreating).toBe(false)
      expect(store.isDeleting).toBe(false)
      expect(store.isSwitching).toBe(false)
      expect(store.isFetchingWorkspaces).toBe(false)
    })

    it('computed properties return correct defaults', () => {
      const store = useTeamWorkspaceStore()

      expect(store.activeWorkspace).toBeNull()
      expect(store.personalWorkspace).toBeNull()
      expect(store.isInPersonalWorkspace).toBe(false)
      expect(store.sharedWorkspaces).toEqual([])
      expect(store.canCreateWorkspace).toBe(true)
      expect(store.members).toEqual([])
      expect(store.pendingInvites).toEqual([])
    })
  })

  describe('initialize', () => {
    it('fetches workspaces and sets active workspace to personal by default', async () => {
      const store = useTeamWorkspaceStore()

      await store.initialize()

      expect(mockWorkspaceApi.list).toHaveBeenCalledExactlyOnceWith({
        skipStatusRetry: true,
      })
      expect(store.initState).toBe('ready')
      expect(store.workspaces).toHaveLength(2)
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenCalledWith(
        mockPersonalWorkspace.id,
      )
    })

    it('restores workspace from session if valid', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      expect(useWorkspaceAuthStore().switchWorkspace).not.toHaveBeenCalled()
    })

    it('clears transient restore state before falling back from a missing session workspace', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: {
          ...mockTeamWorkspace,
          id: 'missing-workspace',
        },
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(mockClearWorkflowRestoreState).toHaveBeenCalledExactlyOnceWith()
      expect(
        mockClearWorkflowRestoreState.mock.invocationCallOrder[0],
      ).toBeLessThan(
        vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mock
          .invocationCallOrder[0],
      )
      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenCalledWith(
        mockPersonalWorkspace.id,
      )
    })

    it('falls back to localStorage if no session', async () => {
      mockLocalStorage.getItem.mockReturnValue(mockTeamWorkspace.id)

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it.for([
      {
        name: "opens the server's default over the last-used workspace",
        defaultId: mockTeamWorkspace.id,
        lastUsed: mockPersonalWorkspace.id,
        expected: mockTeamWorkspace.id,
      },
      {
        name: 'keeps the last-used workspace without a default',
        defaultId: undefined,
        lastUsed: mockTeamWorkspace.id,
        expected: mockTeamWorkspace.id,
      },
      {
        name: "keeps a switch's target over the server's default",
        defaultId: mockTeamWorkspace.id,
        lastUsed: mockPersonalWorkspace.id,
        switchTarget: mockPersonalWorkspace.id,
        expected: mockPersonalWorkspace.id,
      },
      {
        name: 'ignores a default that is not in the list',
        defaultId: 'ws-not-listed',
        lastUsed: null,
        expected: mockPersonalWorkspace.id,
      },
      {
        name: "keeps this tab's workspace over another tab's last switch",
        defaultId: undefined,
        lastUsed: mockPersonalWorkspace.id,
        tabWorkspace: mockTeamWorkspace,
        expected: mockTeamWorkspace.id,
      },
      {
        name: "keeps this tab's workspace over the server's default",
        defaultId: mockPersonalWorkspace.id,
        lastUsed: null,
        tabWorkspace: mockTeamWorkspace,
        expected: mockTeamWorkspace.id,
      },
      {
        name: "keeps a switch's target over this tab's workspace",
        defaultId: undefined,
        lastUsed: null,
        switchTarget: mockPersonalWorkspace.id,
        tabWorkspace: mockTeamWorkspace,
        expected: mockPersonalWorkspace.id,
      },
      {
        name: "ignores this tab's workspace when it is no longer listed",
        defaultId: undefined,
        lastUsed: mockTeamWorkspace.id,
        tabWorkspace: { ...mockTeamWorkspace, id: 'ws-left' },
        expected: mockTeamWorkspace.id,
      },
    ])(
      '$name',
      async ({ defaultId, lastUsed, switchTarget, tabWorkspace, expected }) => {
        mockLocalStorage.getItem.mockReturnValue(lastUsed)
        if (switchTarget) {
          sessionStorage.setItem(
            WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
            switchTarget,
          )
        }
        Object.assign(useWorkspaceAuthStore(), {
          bootTabWorkspaceId: tabWorkspace?.id ?? null,
        })
        mockWorkspaceApi.list.mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
          ...(defaultId && { default_workspace_id: defaultId }),
        })

        const store = useTeamWorkspaceStore()
        await store.initialize()

        expect(store.activeWorkspaceId).toBe(expected)
      },
    )

    it("keeps this tab's workspace when a transient failure retries initialization", async () => {
      mockLocalStorage.getItem.mockReturnValue(mockPersonalWorkspace.id)
      Object.assign(useWorkspaceAuthStore(), {
        bootTabWorkspaceId: mockTeamWorkspace.id,
      })
      mockWorkspaceApi.list
        .mockRejectedValueOnce(new Error('Network error'))
        .mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        })

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize()
      await vi.advanceTimersByTimeAsync(1000)
      await initialized

      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(2)
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('ignores a switch target it cannot clear', async () => {
      mockLocalStorage.getItem.mockReturnValue(mockTeamWorkspace.id)
      sessionStorage.setItem(
        WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
        mockPersonalWorkspace.id,
      )
      vi.spyOn(sessionStorage, 'removeItem').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError')
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('keeps the requested switch target when the first switch fails transiently', async () => {
      mockLocalStorage.getItem.mockReturnValue(mockPersonalWorkspace.id)
      sessionStorage.setItem(
        WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
        mockTeamWorkspace.id,
      )
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
      })
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockRejectedValueOnce(
        new Error('Network error'),
      )

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize()
      await vi.advanceTimersByTimeAsync(1000)
      await initialized

      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenLastCalledWith(
        mockTeamWorkspace.id,
      )
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it.for([
      {
        name: 'falls back when Open Cloud is refused',
        query: `?workspace_open=switching&workspace_open_target=${mockTeamWorkspace.id}`,
        expectedWorkspaceId: mockPersonalWorkspace.id,
      },
      {
        name: 'retries the refused target for an ordinary switch',
        query: '',
        expectedWorkspaceId: mockTeamWorkspace.id,
      },
    ])('$name', async ({ query, expectedWorkspaceId }) => {
      const originalUrl = mockLocation.href
      mockLocation.href = `http://localhost/${query}`
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      mockLocalStorage.getItem.mockReturnValue(mockTeamWorkspace.id)
      sessionStorage.setItem(
        WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
        mockTeamWorkspace.id,
      )
      Object.assign(useWorkspaceAuthStore(), {
        bootTabWorkspaceId: mockTeamWorkspace.id,
      })
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        default_workspace_id: mockTeamWorkspace.id,
      })
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      switchWorkspace.mockRejectedValueOnce(
        new WorkspaceAuthError('Workspace is unavailable', 'ACCESS_DENIED'),
      )

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize()
      await vi.runAllTimersAsync()
      await initialized

      expect(switchWorkspace.mock.calls.map(([id]) => id)).toEqual([
        mockTeamWorkspace.id,
        expectedWorkspaceId,
      ])
      expect(store.activeWorkspaceId).toBe(expectedWorkspaceId)
      expect(store.initState).toBe('ready')
    })

    it('tries another workspace when the Open Cloud target disappears and the default is refused', async () => {
      const originalUrl = mockLocation.href
      mockLocation.href = `http://localhost/?workspace_open=switching&workspace_open_target=${mockTeamWorkspace.id}`
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      sessionStorage.setItem(
        WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
        mockTeamWorkspace.id,
      )
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockMemberWorkspace],
        default_workspace_id: mockPersonalWorkspace.id,
      })
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      switchWorkspace.mockImplementation(async (id) => {
        if (id === mockPersonalWorkspace.id) {
          throw new WorkspaceAuthError(
            'Workspace is unavailable',
            'ACCESS_DENIED',
          )
        }
      })

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize().catch((error) => error)
      await vi.runAllTimersAsync()
      expect(await initialized).toBeUndefined()
      expect(switchWorkspace.mock.calls.map(([id]) => id)).toEqual([
        mockPersonalWorkspace.id,
        mockMemberWorkspace.id,
      ])
      expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
      expect(store.initState).toBe('ready')
    })

    it.for([
      {
        name: 'fresh link with a missing target',
        query: 'workspace=missing&workspace_open=1',
        sessionWorkspace: null,
        expectedCalls: [mockPersonalWorkspace.id, mockMemberWorkspace.id],
      },
      {
        name: 'fresh link with a missing cached workspace',
        query: 'workspace=missing&workspace_open=1',
        sessionWorkspace: mockTeamWorkspace,
        expectedCalls: [mockPersonalWorkspace.id, mockMemberWorkspace.id],
      },
      {
        name: 'fresh link with an accessible target',
        query: `workspace=${mockMemberWorkspace.id}&workspace_open=1`,
        sessionWorkspace: null,
        expectedCalls: [mockMemberWorkspace.id],
      },
      {
        name: 'copied picker link',
        query: `workspace=missing&workspace_open=switching&workspace_open_target=${mockMemberWorkspace.id}`,
        sessionWorkspace: null,
        expectedCalls: [mockMemberWorkspace.id],
      },
    ])(
      'recovers without a stored switch target for $name',
      async ({ query, expectedCalls, sessionWorkspace }) => {
        const workspaceAuthStore = useWorkspaceAuthStore()
        vi.mocked(workspaceAuthStore.initializeFromSession).mockReturnValue(
          Boolean(sessionWorkspace),
        )
        Object.assign(workspaceAuthStore, {
          currentWorkspace: sessionWorkspace,
        })
        const originalUrl = mockLocation.href
        mockLocation.href = `http://localhost/?${query}`
        onTestFinished(() => {
          mockLocation.href = originalUrl
        })
        mockWorkspaceApi.list.mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockMemberWorkspace],
          default_workspace_id: mockPersonalWorkspace.id,
        })
        const switchWorkspace = vi.mocked(
          useWorkspaceAuthStore().switchWorkspace,
        )
        const refusals = new Map([
          [
            mockPersonalWorkspace.id,
            vi
              .fn<() => Promise<void>>()
              .mockRejectedValue(
                new WorkspaceAuthError(
                  'Workspace is unavailable',
                  'ACCESS_DENIED',
                ),
              ),
          ],
        ])
        switchWorkspace.mockImplementation(async (id) => refusals.get(id)?.())

        const store = useTeamWorkspaceStore()
        const initialized = store.initialize().catch((error) => error)
        await vi.runAllTimersAsync()
        expect(await initialized).toBeUndefined()

        expect(switchWorkspace.mock.calls.map(([id]) => id)).toEqual(
          expectedCalls,
        )
        expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
      },
    )

    it('stops Open Cloud recovery when the requested workspace needs SSO', async () => {
      const originalUrl = mockLocation.href
      mockLocation.href = `http://localhost/?workspace=${mockTeamWorkspace.id}&workspace_open=1`
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      Object.assign(useFeatureFlags().flags, { ssoEnabled: true })
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      const ssoRequired = new WorkspaceAuthError('Use SSO', 'SSO_REQUIRED')
      switchWorkspace.mockRejectedValueOnce(ssoRequired)

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize().catch((error) => error)
      await vi.runAllTimersAsync()

      expect(await initialized).toBe(ssoRequired)
      expect(switchWorkspace.mock.calls).toEqual([[mockTeamWorkspace.id]])
      expect(store.initState).toBe('error')
    })

    it('skips an SSO-gated fallback when the Open Cloud target is missing', async () => {
      const originalUrl = mockLocation.href
      mockLocation.href = 'http://localhost/?workspace=missing&workspace_open=1'
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      Object.assign(useFeatureFlags().flags, { ssoEnabled: true })
      mockLocalStorage.getItem.mockReturnValue(mockTeamWorkspace.id)
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      switchWorkspace.mockRejectedValueOnce(
        new WorkspaceAuthError('Use SSO', 'SSO_REQUIRED'),
      )

      const store = useTeamWorkspaceStore()
      const initialized = store.initialize().catch((error) => error)
      await vi.runAllTimersAsync()

      expect(await initialized).toBeUndefined()
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(switchWorkspace.mock.calls).toEqual([
        [mockTeamWorkspace.id, { suppressSsoPrompt: true }],
        [mockPersonalWorkspace.id, { suppressSsoPrompt: true }],
      ])
    })

    it('requests an explicit workspace choice when every fallback requires SSO', async ({
      onTestFinished,
    }) => {
      const originalUrl = mockLocation.href
      mockLocation.href = 'http://localhost/?workspace=missing&workspace_open=1'
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      Object.assign(useFeatureFlags().flags, { ssoEnabled: true })
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      switchWorkspace.mockRejectedValue(
        new WorkspaceAuthError('Use SSO', 'SSO_REQUIRED'),
      )

      const store = useTeamWorkspaceStore()
      await expect(store.initialize()).rejects.toBeInstanceOf(
        OpenCloudSsoChoiceRequired,
      )
      expect(store.initState).toBe('error')
      expect(store.error).toBeInstanceOf(OpenCloudSsoChoiceRequired)
      expect(store.activeWorkspaceId).toBeNull()
      expect(store.workspaces.map(({ id }) => id)).toEqual([
        mockPersonalWorkspace.id,
        mockTeamWorkspace.id,
      ])
      expect(switchWorkspace.mock.calls).toEqual([
        [mockPersonalWorkspace.id, { suppressSsoPrompt: true }],
        [mockTeamWorkspace.id, { suppressSsoPrompt: true }],
      ])
    })

    it('resumes Open Cloud recovery when the user retries initialization', async () => {
      const originalUrl = mockLocation.href
      mockLocation.href = `http://localhost/?workspace_open=switching&workspace_open_target=${mockTeamWorkspace.id}`
      onTestFinished(() => {
        mockLocation.href = originalUrl
      })
      sessionStorage.setItem(
        WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
        mockTeamWorkspace.id,
      )
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        default_workspace_id: mockTeamWorkspace.id,
      })
      const switchWorkspace = vi.mocked(useWorkspaceAuthStore().switchWorkspace)
      const networkError = new Error('Network error')
      switchWorkspace.mockImplementation(async (id) => {
        if (id === mockTeamWorkspace.id) {
          throw new WorkspaceAuthError(
            'Workspace is unavailable',
            'ACCESS_DENIED',
          )
        }
        throw networkError
      })

      const store = useTeamWorkspaceStore()
      const firstAttempt = store.initialize().catch((error) => error)
      await vi.runAllTimersAsync()
      expect(await firstAttempt).toBe(networkError)
      expect(store.initState).toBe('error')

      switchWorkspace.mockClear()
      switchWorkspace.mockImplementation(async (id) => {
        if (id === mockTeamWorkspace.id) {
          throw new WorkspaceAuthError(
            'Workspace is unavailable',
            'ACCESS_DENIED',
          )
        }
      })
      const retry = store.initialize()
      await vi.runAllTimersAsync()
      await retry

      expect(switchWorkspace.mock.calls.map(([id]) => id)).toEqual([
        mockPersonalWorkspace.id,
      ])
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(store.initState).toBe('ready')
    })

    it.for([
      {
        name: 'lands in the default workspace the server names',
        defaultId: mockTeamWorkspace.id,
        landed: true,
      },
      {
        name: 'lands elsewhere without a default',
        defaultId: undefined,
        landed: false,
      },
    ])(
      'after an SSO sign-in, reports it $name',
      async ({ defaultId, landed }) => {
        const attempt = ssoFlowStore.markContinued('cloud_login')
        trackSsoSignInCompleted()
        mockWorkspaceApi.list.mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
          ...(defaultId && { default_workspace_id: defaultId }),
        })

        await useTeamWorkspaceStore().initialize()

        expect(useTelemetry()?.trackSsoEvent).toHaveBeenLastCalledWith({
          name: 'app:sso_workspace_landed',
          properties: {
            surface: 'cloud_login',
            flow_id: attempt.flowId,
            landed_in_default_workspace: landed,
          },
        })
      },
    )

    it('after an SSO sign-in into a restored workspace session, reports its landing', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })
      const attempt = ssoFlowStore.markContinued('cloud_app')
      trackSsoSignInCompleted()
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        default_workspace_id: mockTeamWorkspace.id,
      })

      await useTeamWorkspaceStore().initialize()

      expect(useTelemetry()?.trackSsoEvent).toHaveBeenLastCalledWith({
        name: 'app:sso_workspace_landed',
        properties: {
          surface: 'cloud_app',
          flow_id: attempt.flowId,
          landed_in_default_workspace: true,
        },
      })
    })

    it('reports no landing for a sign-in that was not SSO', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        default_workspace_id: mockTeamWorkspace.id,
      })

      await useTeamWorkspaceStore().initialize()

      expect(useTelemetry()?.trackSsoEvent).not.toHaveBeenCalled()
    })

    it('falls back to personal if stored workspace not in list', async () => {
      mockLocalStorage.getItem.mockReturnValue('non-existent-workspace')

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
    })

    it('sets error state when workspaces fetch fails after retries', async () => {
      mockWorkspaceApi.list.mockRejectedValue(new Error('Network error'))

      const store = useTeamWorkspaceStore()

      // Start initialization and catch rejections to prevent unhandled promise warning
      let initError: unknown = null
      const initPromise = store.initialize().catch((e: unknown) => {
        initError = e
      })

      // Fast-forward through all retry delays (1s, 2s, 4s)
      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(2000)
      await vi.advanceTimersByTimeAsync(4000)

      await initPromise

      expect(initError).toBeInstanceOf(Error)
      expect((initError as Error).message).toBe('Network error')
      expect(store.initState).toBe('error')
      expect(store.error).toBeInstanceOf(Error)
      // Should have been called 4 times (initial + 3 retries)
      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(4)
    })

    it.for([
      { page: 'a Cloud page', isCloud: true },
      { page: 'a local page with no Desktop host session', isCloud: false },
    ])(
      '$page makes no call after its quick tries through a two-hour 503 outage',
      async ({ isCloud }) => {
        mockDistributionTypes.isCloud = isCloud
        mockWorkspaceApi.list.mockRejectedValue(
          new mockWorkspaceApiError('Service Unavailable', 503),
        )
        const store = useTeamWorkspaceStore()
        void store.initialize().catch(() => undefined)
        await vi.advanceTimersByTimeAsync(7000)
        expect(store.initState).toBe('error')
        mockWorkspaceApi.list.mockClear()

        await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)

        expect(mockWorkspaceApi.list).not.toHaveBeenCalled()
      },
    )

    it('gives up at once when the account is scheduled for deletion', async () => {
      const refusal = new mockWorkspaceApiError(
        'Account has been scheduled for deletion',
        403,
        'FORBIDDEN',
      )
      mockWorkspaceApi.list.mockRejectedValue(refusal)

      const store = useTeamWorkspaceStore()
      const initialization = store.initialize().catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(7000)

      expect(await initialization).toBe(refusal)
      expect(mockWorkspaceApi.list).toHaveBeenCalledOnce()
      expect(store.initState).toBe('error')
    })

    it.for([
      { code: 'SESSION_REVOKED' as const, attempts: 2 },
      { code: 'TOKEN_REVOKED' as const, attempts: 1 },
    ])(
      'tries a $code refusal $attempts time(s) before giving up',
      async ({ code, attempts }) => {
        const refusal = new SessionRevokedError('revoked', code)
        mockEnsureSessionCookie.mockRejectedValue(refusal)

        const store = useTeamWorkspaceStore()
        const initialization = store.initialize().catch((e: unknown) => e)
        await vi.advanceTimersByTimeAsync(7000)

        expect(await initialization).toBe(refusal)
        expect(mockEnsureSessionCookie).toHaveBeenCalledTimes(attempts)
        expect(store.initState).toBe('error')
      },
    )

    it('still retries a SESSION_REVOKED refusal after one second when an ordinary failure came first', async () => {
      mockEnsureSessionCookie
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(
          new SessionRevokedError('revoked', 'SESSION_REVOKED'),
        )

      const store = useTeamWorkspaceStore()
      const initialization = store.initialize()
      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(1000)
      await initialization

      expect(mockEnsureSessionCookie).toHaveBeenCalledTimes(3)
      expect(store.initState).toBe('ready')
    })

    it('does not reinitialize if already initialized', async () => {
      const store = useTeamWorkspaceStore()

      await store.initialize()
      await store.initialize()

      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(1)
    })

    it('shares an in-flight initialization with concurrent callers', async () => {
      let resolveList: (value: unknown) => void = () => {}
      mockWorkspaceApi.list.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveList = resolve
        }),
      )
      const store = useTeamWorkspaceStore()

      const firstInitialization = store.initialize()
      const secondInitialization = store.initialize()
      await vi.waitFor(() =>
        expect(mockWorkspaceApi.list).toHaveBeenCalledOnce(),
      )
      resolveList({ workspaces: [mockPersonalWorkspace] })

      await Promise.all([firstInitialization, secondInitialization])
      expect(mockWorkspaceApi.list).toHaveBeenCalledOnce()
      expect(store.initState).toBe('ready')
    })

    it('can retry after initialization fails', async () => {
      mockWorkspaceApi.list.mockResolvedValueOnce({ workspaces: [] })
      const store = useTeamWorkspaceStore()

      await expect(store.initialize()).rejects.toThrow(
        'No workspaces available',
      )
      await store.initialize()

      expect(store.initState).toBe('ready')
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(2)
    })

    it('can initialize the next user after identity state is reset', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      store.resetForIdentityChange()

      expect(store.initState).toBe('uninitialized')
      expect(store.workspaces).toEqual([])
      expect(store.activeWorkspaceId).toBeNull()
      expect(store.error).toBeNull()
      expect(store.isFetchingWorkspaces).toBe(false)

      mockWorkspaceApi.list.mockResolvedValueOnce({
        workspaces: [mockMemberWorkspace],
      })
      await store.initialize()

      expect(store.initState).toBe('ready')
      expect(store.workspaces).toEqual([
        expect.objectContaining({ id: mockMemberWorkspace.id }),
      ])
      expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
    })

    it('clears cached billing summaries when identity state is reset', async () => {
      const store = useTeamWorkspaceStore()
      const billing = useWorkspaceBillingStateStore()
      await store.initialize()
      billing.updateSummary(mockPersonalWorkspace.id, {
        subscriptionPlan: 'monthly',
      })
      expect(billing.activeSummary?.subscriptionPlan).toBe('monthly')
      expect(store.identityGeneration).toBe(0)

      store.resetForIdentityChange()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(billing.activeSummary?.subscriptionPlan).toBeNull()
      expect(store.identityGeneration).toBe(1)
    })

    it('does not let a previous user initialization overwrite the next user', async () => {
      let resolveFirstList: (value: unknown) => void = () => {}
      mockWorkspaceApi.list
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveFirstList = resolve
          }),
        )
        .mockResolvedValueOnce({ workspaces: [mockMemberWorkspace] })

      const store = useTeamWorkspaceStore()
      const firstInitialization = store.initialize()
      await vi.waitFor(() =>
        expect(mockWorkspaceApi.list).toHaveBeenCalledOnce(),
      )
      store.resetForIdentityChange()
      const secondInitialization = store.initialize()

      await secondInitialization
      resolveFirstList({ workspaces: [mockPersonalWorkspace] })
      await firstInitialization

      expect(store.initState).toBe('ready')
      expect(store.workspaces).toEqual([
        expect.objectContaining({ id: mockMemberWorkspace.id }),
      ])
      expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenCalledOnce()
      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenCalledWith(
        mockMemberWorkspace.id,
      )
    })

    it('throws when no workspaces available', async () => {
      mockWorkspaceApi.list.mockResolvedValue({ workspaces: [] })

      const store = useTeamWorkspaceStore()

      await expect(store.initialize()).rejects.toThrow(NoWorkspaceAccessError)
      expect(mockWorkspaceApi.list).toHaveBeenCalledOnce()
      expect(store.initState).toBe('error')
    })

    it.for([
      { sso: true, listCalls: 1 },
      { sso: false, listCalls: 4 },
    ])(
      'with sso_enabled $sso, a 403 no_workspace_access lists $listCalls time(s)',
      async ({ sso, listCalls }) => {
        vi.mocked(useFeatureFlags().flags).ssoEnabled = sso
        mockWorkspaceApi.list.mockRejectedValue(
          new NoWorkspaceAccessError('No workspace left', 403),
        )
        const store = useTeamWorkspaceStore()

        const init = store.initialize().catch((e: unknown) => e)
        await vi.advanceTimersByTimeAsync(7000)

        expect(await init).toBeInstanceOf(NoWorkspaceAccessError)
        expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(listCalls)
        expect(store.initState).toBe('error')
      },
    )

    it('does not activate a workspace when token exchange fails', async () => {
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockRejectedValue(
        new Error('Token exchange failed'),
      )

      const store = useTeamWorkspaceStore()
      const initialization = store.initialize()

      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(2000)
      await vi.advanceTimersByTimeAsync(4000)
      await expect(initialization).rejects.toThrow('Token exchange failed')

      expect(store.initState).toBe('error')
      expect(store.activeWorkspaceId).toBeNull()
      expect(store.error).toEqual(new Error('Token exchange failed'))
    })
  })

  describe('initialize with an API-key session', () => {
    beforeEach(() => {
      useCurrentUser().isApiKeyLogin = computed(() => true)
      mockWorkspaceApi.getCurrentWorkspace.mockResolvedValue({
        id: 'ws-api-key',
        name: 'Key Workspace',
        type: 'team',
        role: 'owner',
        auth_method: 'cloud_api_key',
      })
    })

    it('seeds the credential-bound workspace without discovery or token exchange', async () => {
      const store = useTeamWorkspaceStore()

      await store.initialize()

      expect(store.initState).toBe('ready')
      expect(store.workspaces).toEqual([
        expect.objectContaining({
          id: 'ws-api-key',
          name: 'Key Workspace',
          type: 'team',
          role: 'owner',
        }),
      ])
      expect(store.activeWorkspaceId).toBe('ws-api-key')
      expect(mockWorkspaceApi.list).not.toHaveBeenCalled()
      expect(useWorkspaceAuthStore().switchWorkspace).not.toHaveBeenCalled()
      expect(mockEnsureSessionCookie).not.toHaveBeenCalled()
    })

    it('defaults an omitted role to member so owner-only actions stay hidden', async () => {
      mockWorkspaceApi.getCurrentWorkspace.mockResolvedValue({
        id: 'ws-api-key',
        name: 'Key Workspace',
        type: 'personal',
        auth_method: 'comfy_api_key',
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspace?.role).toBe('member')
    })

    it('fails immediately when the credential resolves no workspace', async () => {
      mockWorkspaceApi.getCurrentWorkspace.mockRejectedValue(
        new mockWorkspaceApiError('No workspace is bound', 404, 'NOT_FOUND'),
      )

      const store = useTeamWorkspaceStore()

      await expect(store.initialize()).rejects.toThrow('No workspace is bound')

      expect(mockWorkspaceApi.getCurrentWorkspace).toHaveBeenCalledOnce()
      expect(store.initState).toBe('error')
      expect(store.activeWorkspaceId).toBeNull()
    })

    it('retries transient failures before seeding the workspace', async () => {
      mockWorkspaceApi.getCurrentWorkspace
        .mockRejectedValueOnce(
          new mockWorkspaceApiError('bad gateway', 502, 'BAD_GATEWAY'),
        )
        .mockResolvedValueOnce({
          id: 'ws-api-key',
          name: 'Key Workspace',
          type: 'team',
          role: 'owner',
          auth_method: 'cloud_api_key',
        })

      const store = useTeamWorkspaceStore()
      const initialization = store.initialize()

      await vi.advanceTimersByTimeAsync(1000)
      await initialization

      expect(mockWorkspaceApi.getCurrentWorkspace).toHaveBeenCalledTimes(2)
      expect(store.initState).toBe('ready')
      expect(store.activeWorkspaceId).toBe('ws-api-key')
    })
  })

  describe('switchWorkspace', () => {
    it('does nothing if switching to current workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const currentId = store.activeWorkspaceId
      await store.switchWorkspace(currentId!)

      expect(mockReload).not.toHaveBeenCalled()
      expect(store.workspaceTransitionGeneration).toBe(0)
    })

    it('clears workflow restore state before switching workspaces', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.switchWorkspace(mockTeamWorkspace.id)

      expect(mockPrepareWorkflowWorkspaceTransition).toHaveBeenCalledOnce()
      expect(useWorkspaceAuthStore().clearWorkspaceContext).toHaveBeenCalled()
      expect(mockReload).toHaveBeenCalled()
      expect(
        mockPrepareWorkflowWorkspaceTransition.mock.invocationCallOrder[0],
      ).toBeLessThan(
        vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mock
          .invocationCallOrder[0],
      )
      expect(
        vi.mocked(useWorkspaceAuthStore().clearWorkspaceContext).mock
          .invocationCallOrder[0],
      ).toBeLessThan(mockReload.mock.invocationCallOrder[0])
    })

    it('keeps custom extensions disabled after the Cloud workspace reload', async ({
      onTestFinished,
    }) => {
      vi.spyOn(window.history, 'replaceState').mockImplementation(
        (_state, _unused, url) => {
          if (url) mockLocation.href = new URL(url, mockLocation.href).href
        },
      )
      onTestFinished(() => {
        mockLocation.href = 'http://localhost/'
        captureSafeExtensionBoot()
      })
      mockLocation.href = 'http://localhost/?safe#graph'
      captureSafeExtensionBoot()
      const store = useTeamWorkspaceStore()
      await store.initialize()
      mockLocation.href =
        'http://localhost/?workspace_open=switching&workspace=ws-team-456#graph'
      mockReload.mockImplementationOnce(captureSafeExtensionBoot)

      await store.switchWorkspace(mockTeamWorkspace.id)

      expect(mockReload).toHaveBeenCalledOnce()
      expect(isSafeExtensionBootActive()).toBe(true)
      expect(mockLocation.href).toBe(
        'http://localhost/?workspace_open=switching&workspace=ws-team-456#graph',
      )
    })

    it('switches local billing context without touching workflow state', async () => {
      mockDistributionTypes.isCloud = false
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockImplementation(
        async (workspaceId: string) => {
          const workspace = [mockPersonalWorkspace, mockTeamWorkspace].find(
            ({ id }) => id === workspaceId,
          )
          Object.assign(useWorkspaceAuthStore(), {
            currentWorkspace: workspace ?? null,
          })
        },
      )
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.switchWorkspace(mockTeamWorkspace.id)

      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenLastCalledWith(
        mockTeamWorkspace.id,
      )
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      expect(mockPrepareWorkflowWorkspaceTransition).not.toHaveBeenCalled()
      expect(
        useWorkspaceAuthStore().clearWorkspaceContext,
      ).not.toHaveBeenCalled()
      expect(mockReload).not.toHaveBeenCalled()
      expect(store.isSwitching).toBe(false)
      expect(store.workspaceTransitionGeneration).toBe(1)
      expect(store.identityGeneration).toBe(0)
    })

    it('ignores an overlapping local switch', async () => {
      mockDistributionTypes.isCloud = false
      const store = useTeamWorkspaceStore()
      await store.initialize()

      let finishSwitch: () => void = () => {}
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = () => {
              Object.assign(useWorkspaceAuthStore(), {
                currentWorkspace: mockTeamWorkspace,
              })
              resolve()
            }
          }),
      )

      const firstSwitch = store.switchWorkspace(mockTeamWorkspace.id)
      const refused = await store.switchWorkspace(mockMemberWorkspace.id)
      const refusedActive = await store.switchWorkspace(
        mockPersonalWorkspace.id,
      )
      finishSwitch()

      expect(refused).toBe(false)
      expect(refusedActive).toBe(false)
      expect(await firstSwitch).toBe(true)
      expect(console.error).toHaveBeenCalledWith(
        'Workspace switch already in progress',
      )
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('waits for an in-progress local workspace switch', async () => {
      mockDistributionTypes.isCloud = false
      const store = useTeamWorkspaceStore()
      await store.initialize()

      let finishSwitch: () => void = () => {}
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = () => {
              Object.assign(useWorkspaceAuthStore(), {
                currentWorkspace: mockTeamWorkspace,
              })
              resolve()
            }
          }),
      )

      const workspaceSwitch = store.switchWorkspace(mockTeamWorkspace.id)
      const switchBarrier = store.waitForWorkspaceSwitch()
      let barrierResolved = false
      void switchBarrier.then(() => {
        barrierResolved = true
      })

      await Promise.resolve()
      expect(barrierResolved).toBe(false)
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)

      finishSwitch()
      await switchBarrier

      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      await workspaceSwitch
    })

    it('does not wait for a previous identity workspace switch', async () => {
      mockDistributionTypes.isCloud = false
      const store = useTeamWorkspaceStore()
      await store.initialize()

      let finishSwitch: () => void = () => {}
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = resolve
          }),
      )

      const previousIdentitySwitch = store.switchWorkspace(mockTeamWorkspace.id)
      store.resetForIdentityChange()

      await expect(store.waitForWorkspaceSwitch()).resolves.toBeUndefined()

      finishSwitch()
      await previousIdentitySwitch
    })

    it('reports a workspace switch cancelled by an identity change as failed', async () => {
      mockDistributionTypes.isCloud = false
      const store = useTeamWorkspaceStore()
      await store.initialize()

      let finishSwitch: () => void = () => {}
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishSwitch = resolve
          }),
      )

      const canceledSwitch = store.switchWorkspace(mockTeamWorkspace.id)
      store.resetForIdentityChange()
      finishSwitch()

      expect(await canceledSwitch).toBe(false)
    })

    it('propagates a failed local workspace switch to waiters', async () => {
      mockDistributionTypes.isCloud = false
      const store = useTeamWorkspaceStore()
      await store.initialize()
      vi.mocked(useWorkspaceAuthStore().switchWorkspace).mockRejectedValueOnce(
        new Error('Token exchange failed'),
      )

      const workspaceSwitch = store.switchWorkspace(mockTeamWorkspace.id)

      await Promise.all([
        expect(workspaceSwitch).rejects.toThrow('Token exchange failed'),
        expect(store.waitForWorkspaceSwitch()).rejects.toThrow(
          'Token exchange failed',
        ),
      ])
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
    })

    it('sets isSwitching flag during operation', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.isSwitching).toBe(false)

      const switchPromise = store.switchWorkspace(mockTeamWorkspace.id)
      expect(store.isSwitching).toBe(true)

      await switchPromise
    })

    it('refreshes workspace list if target not found', async () => {
      const newWorkspace = {
        id: 'ws-new-999',
        name: 'New Workspace',
        type: 'team' as const,
        role: 'member' as const,
        created_at: '2026-04-01T00:00:00Z',
        joined_at: '2026-04-01T00:00:00Z',
      }

      mockWorkspaceApi.list
        .mockResolvedValueOnce({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        })
        .mockResolvedValueOnce({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace, newWorkspace],
        })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.switchWorkspace(newWorkspace.id)

      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(2)
      expect(mockReload).toHaveBeenCalled()
    })

    it.for([
      {
        outcome: 'omits the target',
        finish: () => ({ workspaces: [mockPersonalWorkspace] }),
      },
      {
        outcome: 'fails',
        finish: () => Promise.reject(new Error('Workspace refresh failed')),
      },
    ])(
      'lets a waiting Run proceed after a superseded workspace refresh $outcome',
      async ({ finish }) => {
        const store = useTeamWorkspaceStore()
        await store.initialize()
        const refresh = deferred<void>()
        mockWorkspaceApi.list.mockImplementationOnce(() =>
          refresh.promise.then(finish),
        )
        let isCurrent = true
        const switching = store.switchWorkspace(
          'missing-workspace',
          () => isCurrent,
        )
        const waiting = store.waitForWorkspaceSwitch()
        isCurrent = false
        refresh.resolve()

        await Promise.all([
          expect(switching).resolves.toBe(false),
          expect(waiting).resolves.toBeUndefined(),
        ])

        expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
        expect(store.isSwitching).toBe(false)
        expect(mockReload).not.toHaveBeenCalled()
      },
    )

    it('throws if workspace not found after refresh', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(
        store.switchWorkspace('non-existent-workspace'),
      ).rejects.toThrow('Workspace not found or access denied')

      expect(store.isSwitching).toBe(false)
    })
  })

  describe('refreshWorkspaces', () => {
    it('does not let a previous user refresh overwrite the next user', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      let resolveRefresh: (value: unknown) => void = () => {}
      mockWorkspaceApi.list.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
      )
      const previousRefresh = store.refreshWorkspaces()

      store.resetForIdentityChange()
      mockWorkspaceApi.list.mockResolvedValueOnce({
        workspaces: [mockMemberWorkspace],
      })
      await store.initialize()

      resolveRefresh({ workspaces: [mockTeamWorkspace] })
      await previousRefresh

      expect(store.initState).toBe('ready')
      expect(store.workspaces).toEqual([
        expect.objectContaining({
          id: mockMemberWorkspace.id,
          role: mockMemberWorkspace.role,
        }),
      ])
      expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
      expect(store.isFetchingWorkspaces).toBe(false)
    })
  })

  describe('forgetRevokedActiveWorkspace', () => {
    it.for([
      { type: 'team', workspace: mockTeamWorkspace, reloads: 1 },
      { type: 'personal', workspace: mockPersonalWorkspace, reloads: 0 },
    ])(
      'reloads $reloads time(s) when the active $type workspace is revoked',
      async ({ workspace, reloads }) => {
        vi.mocked(
          useWorkspaceAuthStore().initializeFromSession,
        ).mockReturnValue(true)
        Object.assign(useWorkspaceAuthStore(), { currentWorkspace: workspace })
        const store = useTeamWorkspaceStore()
        await store.initialize()

        const handled = store.forgetRevokedActiveWorkspace(workspace.id)

        expect(handled).toBe(true)
        expect(mockLocalStorage.removeItem).toHaveBeenCalledTimes(reloads)
        expect(mockPrepareWorkflowWorkspaceTransition).toHaveBeenCalledTimes(
          reloads,
        )
        expect(mockReload).toHaveBeenCalledTimes(reloads)
        if (reloads === 1) {
          expect(
            mockPrepareWorkflowWorkspaceTransition.mock.invocationCallOrder[0],
          ).toBeLessThan(mockReload.mock.invocationCallOrder[0])
        }
      },
    )

    it('is a no-op when the workspace is not the active one', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const handled = store.forgetRevokedActiveWorkspace('some-other-workspace')

      expect(handled).toBe(false)
      expect(mockReload).not.toHaveBeenCalled()
    })

    it('falls back locally without clearing workflow state or reloading', async () => {
      mockDistributionTypes.isCloud = false
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.forgetRevokedActiveWorkspace(mockTeamWorkspace.id)).toBe(
        true,
      )
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(store.workspaces.map(({ id }) => id)).not.toContain(
        mockTeamWorkspace.id,
      )
      expect(mockPrepareWorkflowWorkspaceTransition).not.toHaveBeenCalled()
      expect(mockReload).not.toHaveBeenCalled()
    })
  })

  describe('an account with no personal workspace', () => {
    beforeEach(() => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockMemberWorkspace, mockTeamWorkspace],
      })
    })

    const startIn = async (workspace: typeof mockTeamWorkspace) => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), { currentWorkspace: workspace })
      const store = useTeamWorkspaceStore()
      await store.initialize()
      return store
    }

    it('initializes into the earliest team workspace', async () => {
      const store = useTeamWorkspaceStore()

      await store.initialize()

      expect(store.initState).toBe('ready')
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      expect(useWorkspaceAuthStore().switchWorkspace).toHaveBeenCalledWith(
        mockTeamWorkspace.id,
      )
    })

    it('falls back to a team workspace when the session workspace is gone', async () => {
      const store = await startIn({ ...mockTeamWorkspace, id: 'ws-deleted' })

      expect(store.initState).toBe('ready')
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('deleting the active workspace lands in the remaining team workspace', async () => {
      const store = await startIn(mockTeamWorkspace)

      await store.deleteWorkspace()

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
        mockMemberWorkspace.id,
      )
      expect(mockReload).toHaveBeenCalledOnce()
    })

    it('deleting the only workspace forgets the last one', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockTeamWorkspace],
      })
      const store = await startIn(mockTeamWorkspace)

      await store.deleteWorkspace()

      expect(mockLocalStorage.setItem).not.toHaveBeenCalledWith(
        WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
        expect.anything(),
      )
      expect(mockLocalStorage.removeItem).toHaveBeenCalledWith(
        WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
      )
      expect(mockReload).toHaveBeenCalledOnce()
    })

    it('revoking the only workspace reloads into no workspace at all', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockTeamWorkspace],
      })
      const store = await startIn(mockTeamWorkspace)

      expect(store.forgetRevokedActiveWorkspace(mockTeamWorkspace.id)).toBe(
        true,
      )
      expect(mockReload).toHaveBeenCalledOnce()

      store.resetForIdentityChange()
      mockWorkspaceApi.list.mockResolvedValue({ workspaces: [] })
      await expect(store.initialize()).rejects.toThrow(NoWorkspaceAccessError)
    })
  })

  describe('createWorkspace', () => {
    it('creates workspace and triggers reload', async () => {
      const newWorkspace = {
        id: 'ws-new-created',
        name: 'Created Workspace',
        type: 'team' as const,
        role: 'owner' as const,
        created_at: '2026-05-01T00:00:00Z',
        joined_at: '2026-05-01T00:00:00Z',
      }
      mockWorkspaceApi.create.mockResolvedValue(newWorkspace)

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.createWorkspace('Created Workspace')

      expect(mockWorkspaceApi.create).toHaveBeenCalledWith({
        name: 'Created Workspace',
      })
      expect(result.id).toBe(newWorkspace.id)
      expect(store.workspaces).toContainEqual(
        expect.objectContaining({ id: newWorkspace.id }),
      )
      expect(useWorkspaceAuthStore().clearWorkspaceContext).toHaveBeenCalled()
      expect(mockReload).toHaveBeenCalled()
      expectCleanupBeforeContextAndReload()
    })

    it('sets isCreating flag during operation', async () => {
      let resolveCreate: (value: unknown) => void
      const createPromise = new Promise((resolve) => {
        resolveCreate = resolve
      })
      mockWorkspaceApi.create.mockReturnValue(createPromise)

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.isCreating).toBe(false)

      const resultPromise = store.createWorkspace('New Workspace')
      expect(store.isCreating).toBe(true)

      resolveCreate!({
        id: 'ws-new',
        name: 'New Workspace',
        type: 'team',
        role: 'owner',
        created_at: '2026-06-01T00:00:00Z',
        joined_at: '2026-06-01T00:00:00Z',
      })
      await resultPromise
    })

    it('resets isCreating on error', async () => {
      mockWorkspaceApi.create.mockRejectedValue(new Error('Creation failed'))

      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(store.createWorkspace('New Workspace')).rejects.toThrow(
        'Creation failed',
      )
      expect(store.isCreating).toBe(false)
    })
  })

  describe('deleteWorkspace', () => {
    it('deletes non-active workspace without reload', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)

      await store.deleteWorkspace(mockTeamWorkspace.id)

      expect(mockWorkspaceApi.delete).toHaveBeenCalledWith(mockTeamWorkspace.id)
      expect(store.workspaces).not.toContainEqual(
        expect.objectContaining({ id: mockTeamWorkspace.id }),
      )
      expect(mockReload).not.toHaveBeenCalled()
    })

    it('deletes active workspace and reloads to personal', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)

      await store.deleteWorkspace()

      expect(mockWorkspaceApi.delete).toHaveBeenCalledWith(mockTeamWorkspace.id)
      expect(useWorkspaceAuthStore().clearWorkspaceContext).toHaveBeenCalled()
      expect(mockReload).toHaveBeenCalled()
      expectCleanupBeforeContextAndReload()
    })

    it('throws when trying to delete personal workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(
        store.deleteWorkspace(mockPersonalWorkspace.id),
      ).rejects.toThrow('Cannot delete personal workspace')
    })

    it('throws when workspace not found', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(store.deleteWorkspace('non-existent')).rejects.toThrow(
        'Workspace not found',
      )
    })
  })

  describe('renameWorkspace', () => {
    it('updates workspace name locally', async () => {
      mockWorkspaceApi.update.mockResolvedValue({
        ...mockTeamWorkspace,
        name: 'Renamed Workspace',
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.renameWorkspace(mockTeamWorkspace.id, 'Renamed Workspace')

      expect(mockWorkspaceApi.update).toHaveBeenCalledWith(
        mockTeamWorkspace.id,
        { name: 'Renamed Workspace' },
      )

      const updated = store.workspaces.find(
        (w) => w.id === mockTeamWorkspace.id,
      )
      expect(updated?.name).toBe('Renamed Workspace')
    })
  })

  describe('leaveWorkspace', () => {
    it('leaves workspace and reloads to personal', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockMemberWorkspace,
      })
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockMemberWorkspace],
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      vi.clearAllMocks()

      await store.leaveWorkspace()

      expect(mockWorkspaceApi.leave).toHaveBeenCalled()
      expect(useWorkspaceAuthStore().clearWorkspaceContext).toHaveBeenCalled()
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
        mockPersonalWorkspace.id,
      )
      expect(mockReload).toHaveBeenCalled()
      expectCleanupBeforeContextAndReload()
    })

    it('forwards personal workspace leave and clears its persisted ID', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()
      vi.clearAllMocks()

      await store.leaveWorkspace()

      expect(mockWorkspaceApi.leave).toHaveBeenCalled()
      expect(useWorkspaceAuthStore().clearWorkspaceContext).toHaveBeenCalled()
      expect(mockLocalStorage.setItem).not.toHaveBeenCalled()
      expect(mockLocalStorage.removeItem).toHaveBeenCalledWith(
        WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
      )
      expect(mockReload).toHaveBeenCalled()
    })

    it('throws when there is no active workspace', async () => {
      const store = useTeamWorkspaceStore()

      await expect(store.leaveWorkspace()).rejects.toThrow(
        'No active workspace',
      )

      expect(mockWorkspaceApi.leave).not.toHaveBeenCalled()
    })
  })

  describe('computed properties', () => {
    it('activeWorkspace returns correct workspace', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.activeWorkspace?.id).toBe(mockTeamWorkspace.id)
      expect(store.activeWorkspace?.name).toBe(mockTeamWorkspace.name)
    })

    it('personalWorkspace returns personal workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.personalWorkspace?.id).toBe(mockPersonalWorkspace.id)
      expect(store.personalWorkspace?.type).toBe('personal')
    })

    it('isInPersonalWorkspace returns true when in personal', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.isInPersonalWorkspace).toBe(true)
    })

    it('isInPersonalWorkspace returns false when in team', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.isInPersonalWorkspace).toBe(false)
    })

    it('sharedWorkspaces excludes personal workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.sharedWorkspaces).toHaveLength(1)
      expect(store.sharedWorkspaces[0].id).toBe(mockTeamWorkspace.id)
    })

    it.for([
      { canCreate: false, expected: false },
      { canCreate: true, expected: true },
      { canCreate: undefined, expected: true },
    ])(
      'canCreateWorkspace follows the server (can_create_workspace: $canCreate)',
      async ({ canCreate, expected }) => {
        mockWorkspaceApi.list.mockResolvedValue({
          workspaces: [mockPersonalWorkspace],
          ...(canCreate !== undefined && { can_create_workspace: canCreate }),
        })

        const store = useTeamWorkspaceStore()
        await store.initialize()

        expect(store.canCreateWorkspace).toBe(expected)
      },
    )

    function ownedTeams(count: number) {
      return Array.from({ length: count }, (_, i) => ({
        ...mockTeamWorkspace,
        id: `ws-owned-${i}`,
        name: `Owned ${i}`,
      }))
    }

    it.for([
      {
        reason: 'organization_managed',
        response: {
          workspaces: [mockTeamWorkspace],
          can_create_workspace: false,
          max_owned_workspaces: 10,
          denied_reasons: { can_create_workspace: 'organization_managed' },
        },
      },
      {
        reason: 'owned_workspace_limit',
        response: {
          workspaces: [mockPersonalWorkspace],
          can_create_workspace: false,
          max_owned_workspaces: 25,
          denied_reasons: { can_create_workspace: 'owned_workspace_limit' },
        },
      },
      {
        reason: 'unknown',
        response: {
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
          default_workspace_id: mockTeamWorkspace.id,
          can_create_workspace: false,
          max_owned_workspaces: 10,
        },
      },
      {
        reason: 'unknown',
        response: {
          workspaces: [mockPersonalWorkspace],
          can_create_workspace: false,
          max_owned_workspaces: 10,
          denied_reasons: {
            can_create_workspace: 'a_reason_this_build_predates',
          },
        },
      },
    ] as const)(
      'names the served $reason refusal for denied reason $response.denied_reasons.can_create_workspace',
      async ({ reason, response }) => {
        mockWorkspaceApi.list.mockResolvedValue(response)

        const store = useTeamWorkspaceStore()
        await store.initialize()

        expect(store.canCreateWorkspace).toBe(false)
        expect(store.createWorkspaceRefusal).toBe(reason)
        expect(store.maxOwnedWorkspaces).toBe(response.max_owned_workspaces)
      },
    )

    it.for([
      {
        name: 'a denial reason beside can_create_workspace true',
        response: {
          workspaces: [mockPersonalWorkspace],
          can_create_workspace: true,
          max_owned_workspaces: 10,
          denied_reasons: { can_create_workspace: 'owned_workspace_limit' },
        },
      },
      {
        name: 'an owned count past the served limit',
        response: {
          workspaces: [mockPersonalWorkspace, ...ownedTeams(11)],
          can_create_workspace: true,
          max_owned_workspaces: 10,
        },
      },
    ] as const)(
      'offers creation when the server allows it despite $name',
      async ({ response }) => {
        mockWorkspaceApi.list.mockResolvedValue(response)

        const store = useTeamWorkspaceStore()
        await store.initialize()

        expect(store.canCreateWorkspace).toBe(true)
        expect(store.createWorkspaceRefusal).toBeNull()
      },
    )
  })

  describe('overlapping member and invite reads', () => {
    const memberResponse: ListMembersResponse = {
      members: [
        {
          id: 'new-member',
          name: 'New Member',
          email: 'new-member@test.com',
          joined_at: '2026-01-01T00:00:00Z',
          role: 'member',
          is_original_owner: false,
        },
      ],
      pagination: { offset: 0, limit: 100, total: 7, has_more: false },
    }
    const inviteResponse: ListInvitesResponse = {
      invites: [
        {
          id: 'new-invite',
          email: 'new-invite@test.com',
          token: 'new-token',
          invited_at: '2026-01-01T00:00:00Z',
          expires_at: '2026-01-08T00:00:00Z',
        },
      ],
    }

    it('retains newest member rows and pagination when the older response arrives last', async () => {
      const firstResponse = deferred<ListMembersResponse>()
      mockWorkspaceApi.listMembers.mockReturnValueOnce(firstResponse.promise)
      mockWorkspaceApi.listMembers.mockResolvedValueOnce(memberResponse)
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const first = store.fetchMembers()
      await store.fetchMembers()
      firstResponse.resolve({
        members: [],
        pagination: { offset: 0, limit: 100, total: 0, has_more: false },
      })
      await expect(first).resolves.toEqual([])

      expect(store.members).toEqual([
        expect.objectContaining({ id: 'new-member' }),
      ])
      expect(store.activeWorkspace?.totalMembers).toBe(7)
      expect(store.membersLoaded).toBe(true)
    })

    it('retains newest pending invites when the older response arrives last', async () => {
      const firstResponse = deferred<ListInvitesResponse>()
      mockWorkspaceApi.listInvites.mockReturnValueOnce(firstResponse.promise)
      mockWorkspaceApi.listInvites.mockResolvedValueOnce(inviteResponse)
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const first = store.fetchPendingInvites()
      await store.fetchPendingInvites()
      firstResponse.resolve({ invites: [] })
      await expect(first).resolves.toEqual([])

      expect(store.pendingInvites).toEqual([
        expect.objectContaining({ id: 'new-invite' }),
      ])
      expect(store.pendingInvitesLoaded).toBe(true)
    })

    it('allows overlapping member and invite reads to update their own resource independently', async () => {
      const membersResponse = deferred<ListMembersResponse>()
      const invitesResponse = deferred<ListInvitesResponse>()
      mockWorkspaceApi.listMembers.mockReturnValueOnce(membersResponse.promise)
      mockWorkspaceApi.listInvites.mockReturnValueOnce(invitesResponse.promise)
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const members = store.fetchMembers()
      const invites = store.fetchPendingInvites()
      invitesResponse.resolve(inviteResponse)
      await invites
      membersResponse.resolve(memberResponse)
      await members

      expect(store.members).toEqual([
        expect.objectContaining({ id: 'new-member' }),
      ])
      expect(store.activeWorkspace?.totalMembers).toBe(7)
      expect(store.pendingInvites).toEqual([
        expect.objectContaining({ id: 'new-invite' }),
      ])
    })

    it('retries ensureMembersLoaded after its read was superseded by a failed direct fetch', async () => {
      const firstResponse = deferred<ListMembersResponse>()
      mockWorkspaceApi.listMembers.mockReturnValueOnce(firstResponse.promise)
      mockWorkspaceApi.listMembers.mockRejectedValueOnce(
        new Error('newest read failed'),
      )
      mockWorkspaceApi.listMembers.mockResolvedValueOnce(memberResponse)
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const initial = store.ensureMembersLoaded()
      await expect(store.fetchMembers()).rejects.toThrow('newest read failed')
      firstResponse.resolve(memberResponse)
      await initial
      expect(store.membersLoaded).toBe(false)

      await store.ensureMembersLoaded()

      expect(store.members).toEqual([
        expect.objectContaining({ id: 'new-member' }),
      ])
      expect(store.activeWorkspace?.totalMembers).toBe(7)
      expect(store.membersLoaded).toBe(true)
      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(3)
    })

    it('ignores reads from a previous identity even when the active workspace ID is reused', async () => {
      const membersResponse = deferred<ListMembersResponse>()
      const invitesResponse = deferred<ListInvitesResponse>()
      mockWorkspaceApi.listMembers.mockReturnValueOnce(membersResponse.promise)
      mockWorkspaceApi.listInvites.mockReturnValueOnce(invitesResponse.promise)
      const store = useTeamWorkspaceStore()
      await store.initialize()
      const workspaceId = store.activeWorkspaceId

      const members = store.fetchMembers()
      const invites = store.fetchPendingInvites()
      store.resetForIdentityChange()
      await store.initialize()
      expect(store.activeWorkspaceId).toBe(workspaceId)
      membersResponse.resolve(memberResponse)
      invitesResponse.resolve(inviteResponse)
      await Promise.all([members, invites])

      expect(store.members).toEqual([])
      expect(store.activeWorkspace?.totalMembers).toBeUndefined()
      expect(store.pendingInvites).toEqual([])
    })
  })

  describe('member actions', () => {
    it('fetchMembers updates active workspace members', async () => {
      const mockMembers = [
        {
          id: 'user-1',
          name: 'User One',
          email: 'one@test.com',
          joined_at: '2024-01-01T00:00:00Z',
          role: 'member' as const,
          credits_used_this_month: 0,
          monthly_credit_limit: null,
        },
        {
          id: 'user-2',
          name: 'User Two',
          email: 'two@test.com',
          joined_at: '2024-01-02T00:00:00Z',
          role: 'member' as const,
        },
      ]
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: mockMembers,
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.fetchMembers()

      expect(result).toHaveLength(2)
      expect(store.members).toHaveLength(2)
      expect(store.members[0].name).toBe('User One')
      expect(store.members[0].creditsUsedThisMonth).toBe(0)
      expect(store.members[0].monthlyCreditLimit).toBeNull()
      expect(store.members[1].creditsUsedThisMonth).toBeUndefined()
      expect(store.members[1].monthlyCreditLimit).toBeUndefined()
      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledWith({ limit: 100 })
    })

    it('fetchMembers applies the default limit to partial parameters', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [],
        pagination: { offset: 20, limit: 100, total: 0 },
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.fetchMembers({ offset: 20 })
      expect(mockWorkspaceApi.listMembers).toHaveBeenLastCalledWith({
        limit: 100,
        offset: 20,
      })

      await store.fetchMembers({ offset: 20, limit: undefined })
      expect(mockWorkspaceApi.listMembers).toHaveBeenLastCalledWith({
        limit: 100,
        offset: 20,
      })

      await store.fetchMembers({ offset: 20, limit: 25 })
      expect(mockWorkspaceApi.listMembers).toHaveBeenLastCalledWith({
        limit: 25,
        offset: 20,
      })
    })

    it('fetchMembers supports a personal workspace with Team entitlement', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [],
        pagination: { offset: 0, limit: 50, total: 0 },
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.fetchMembers()

      expect(result).toEqual([])
      expect(mockWorkspaceApi.listMembers).toHaveBeenCalled()
    })

    it('removeMember removes from local list', async () => {
      const mockMembers = [
        {
          id: 'user-1',
          name: 'User One',
          email: 'one@test.com',
          joined_at: '2024-01-01T00:00:00Z',
        },
        {
          id: 'user-2',
          name: 'User Two',
          email: 'two@test.com',
          joined_at: '2024-01-02T00:00:00Z',
        },
      ]
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: mockMembers,
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      expect(store.members).toHaveLength(2)
      expect(store.activeWorkspace?.totalMembers).toBe(2)

      await store.removeMember('user-1')

      expect(mockWorkspaceApi.removeMember).toHaveBeenCalledWith('user-1')
      expect(store.members).toHaveLength(1)
      expect(store.members[0].id).toBe('user-2')
      expect(store.activeWorkspace?.totalMembers).toBe(1)
    })

    it('changeMemberRole flips the role locally without trusting the response body', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'user-1',
            name: 'User One',
            email: 'one@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'owner',
            is_original_owner: true,
          },
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'member',
            is_original_owner: false,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      // A divergent body (renamed, re-flagged) the store must NOT apply: only
      // the role is merged onto the existing row.
      mockWorkspaceApi.updateMemberRole.mockResolvedValue({
        id: 'user-2',
        name: 'Renamed By Server',
        email: 'two@test.com',
        joined_at: '2099-01-02T00:00:00Z',
        role: 'owner',
        is_original_owner: true,
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await store.changeMemberRole('user-2', 'owner')

      expect(mockWorkspaceApi.updateMemberRole).toHaveBeenCalledWith(
        'user-2',
        'owner',
      )
      const updated = store.members.find((m) => m.id === 'user-2')
      expect(updated?.role).toBe('owner')
      expect(updated?.name).toBe('User Two')
      expect(updated?.isOriginalOwner).toBe(false)
    })

    it('setMemberWorkspaceAdmin merges the returned member into the row', async () => {
      const listed = {
        id: 'user-2',
        name: 'User Two',
        email: 'two@test.com',
        joined_at: '2024-01-02T00:00:00Z',
        role: 'member' as const,
        is_original_owner: false,
        capabilities: {
          can_change_role: true,
          can_remove: true,
          can_set_credit_limit: false,
          can_grant_workspace_admin: true,
        },
      }
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [listed],
        pagination: { offset: 0, limit: 50, total: 1 },
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()
      expect(store.members[0].workspaceAdmin).toBe(false)
      expect(store.members[0].canGrantWorkspaceAdmin).toBe(true)
      expect(store.members[0]).toMatchObject({
        canChangeRole: true,
        canRemove: true,
      })

      vi.mocked(projectsApi.grantWorkspaceAdmin).mockResolvedValueOnce({
        ...listed,
        workspace_admin: true,
      })
      const granted = await store.setMemberWorkspaceAdmin('user-2', true)
      expect(projectsApi.grantWorkspaceAdmin).toHaveBeenCalledWith('user-2')
      expect(granted).toMatchObject({ ok: true })
      expect(store.members[0].workspaceAdmin).toBe(true)
      expect(store.members[0].canGrantWorkspaceAdmin).toBe(true)

      vi.mocked(projectsApi.revokeWorkspaceAdmin).mockResolvedValueOnce({
        ...listed,
        workspace_admin: false,
        capabilities: {
          ...listed.capabilities,
          can_grant_workspace_admin: false,
          can_remove: false,
        },
      })
      await store.setMemberWorkspaceAdmin('user-2', false)
      expect(projectsApi.revokeWorkspaceAdmin).toHaveBeenCalledWith('user-2')
      expect(store.members[0].workspaceAdmin).toBe(false)
      expect(store.members[0].canGrantWorkspaceAdmin).toBe(false)
      expect(store.members[0]).toMatchObject({
        canChangeRole: true,
        canRemove: false,
      })

      const { capabilities: _omitted, ...withoutCapabilities } = listed
      vi.mocked(projectsApi.grantWorkspaceAdmin).mockResolvedValueOnce({
        ...withoutCapabilities,
        workspace_admin: true,
      })
      await store.setMemberWorkspaceAdmin('user-2', true)
      expect(store.members[0]).toMatchObject({
        workspaceAdmin: true,
        canGrantWorkspaceAdmin: false,
        canChangeRole: true,
        canRemove: false,
      })
    })

    it('setMemberWorkspaceAdmin returns a failure when the API rejects', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'member',
            is_original_owner: false,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 1 },
      })
      vi.mocked(projectsApi.grantWorkspaceAdmin).mockRejectedValueOnce(
        new Error('boom'),
      )
      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await expect(
        store.setMemberWorkspaceAdmin('user-2', true),
      ).resolves.toEqual({
        ok: false,
        failure: 'request-failed',
      })
      expect(store.members[0].workspaceAdmin).toBe(false)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'failure_updating_workspace_admin',
        }),
      )
    })

    it('setMemberWorkspaceAdmin fails without an active workspace', async () => {
      const store = useTeamWorkspaceStore()
      await expect(
        store.setMemberWorkspaceAdmin('user-2', true),
      ).resolves.toEqual({
        ok: false,
        failure: 'no-workspace',
      })
      expect(projectsApi.grantWorkspaceAdmin).not.toHaveBeenCalled()
    })

    it('changeMemberRole hides the grant fact until the next load', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'member',
            is_original_owner: false,
            capabilities: {
              can_change_role: true,
              can_remove: true,
              can_set_credit_limit: false,
              can_grant_workspace_admin: true,
            },
          },
        ],
        pagination: { offset: 0, limit: 50, total: 1 },
      })
      mockWorkspaceApi.updateMemberRole.mockResolvedValue({})
      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await store.changeMemberRole('user-2', 'owner')

      expect(store.members[0].role).toBe('owner')
      expect(store.members[0].canGrantWorkspaceAdmin).toBeUndefined()
    })

    it('changeMemberRole leaves the list untouched when the API rejects', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'member',
            is_original_owner: false,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 1 },
      })
      mockWorkspaceApi.updateMemberRole.mockRejectedValue(new Error('boom'))
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await expect(store.changeMemberRole('user-2', 'owner')).rejects.toThrow()
      expect(store.members[0].role).toBe('member')
    })

    it('changeMemberRole refuses to change a personal workspace creator', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'member',
            is_original_owner: false,
          },
          {
            id: 'creator',
            name: 'Creator',
            email: 'creator@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'owner',
            is_original_owner: true,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await expect(store.changeMemberRole('creator', 'member')).rejects.toThrow(
        "Cannot change the workspace creator's role",
      )
      expect(mockWorkspaceApi.updateMemberRole).not.toHaveBeenCalled()
      expect(store.members.find((m) => m.id === 'creator')?.role).toBe('owner')
    })

    it('changeMemberRole allows changing an additional workspace creator', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'creator',
            name: 'Creator',
            email: 'creator@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'owner',
            is_original_owner: true,
          },
          {
            id: 'user-2',
            name: 'User Two',
            email: 'two@test.com',
            joined_at: '2024-01-02T00:00:00Z',
            role: 'owner',
            is_original_owner: false,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      mockWorkspaceApi.updateMemberRole.mockResolvedValue({
        id: 'creator',
        name: 'Creator',
        email: 'creator@test.com',
        joined_at: '2024-01-01T00:00:00Z',
        role: 'member',
        is_original_owner: true,
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      await store.changeMemberRole('creator', 'member')

      expect(mockWorkspaceApi.updateMemberRole).toHaveBeenCalledWith(
        'creator',
        'member',
      )
      expect(store.members.find((m) => m.id === 'creator')?.role).toBe('member')
    })

    it('originalOwnerId is the member flagged is_original_owner, even when not earliest-joined', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'early-joiner',
            name: 'Early Joiner',
            email: 'early@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'owner',
            is_original_owner: false,
          },
          {
            id: 'creator',
            name: 'Creator',
            email: 'creator@test.com',
            joined_at: '2024-02-01T00:00:00Z',
            role: 'owner',
            is_original_owner: true,
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      expect(store.originalOwnerId).toBeNull()

      await store.fetchMembers()

      expect(store.originalOwnerId).toBe('creator')
    })

    it('allows changing the fallback creator in an additional workspace', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'later-joiner',
            name: 'Later Joiner',
            email: 'later@test.com',
            joined_at: '2024-03-01T00:00:00Z',
            role: 'owner',
          },
          {
            id: 'founder',
            name: 'Founder',
            email: 'founder@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'owner',
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      mockWorkspaceApi.updateMemberRole.mockResolvedValue({
        id: 'founder',
        name: 'Founder',
        email: 'founder@test.com',
        joined_at: '2024-01-01T00:00:00Z',
        role: 'member',
        is_original_owner: false,
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      expect(store.originalOwnerId).toBe('founder')

      await store.changeMemberRole('founder', 'member')
      expect(mockWorkspaceApi.updateMemberRole).toHaveBeenCalledWith(
        'founder',
        'member',
      )
    })

    it('originalOwnerId fallback skips a non-owner earliest joiner, keeping them changeable', async () => {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [
          {
            id: 'early-member',
            name: 'Early Member',
            email: 'early@test.com',
            joined_at: '2024-01-01T00:00:00Z',
            role: 'member',
          },
          {
            id: 'late-owner',
            name: 'Late Owner',
            email: 'late@test.com',
            joined_at: '2024-02-01T00:00:00Z',
            role: 'owner',
          },
        ],
        pagination: { offset: 0, limit: 50, total: 2 },
      })
      mockWorkspaceApi.updateMemberRole.mockResolvedValue({
        id: 'early-member',
        name: 'Early Member',
        email: 'early@test.com',
        joined_at: '2024-01-01T00:00:00Z',
        role: 'owner',
        is_original_owner: false,
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchMembers()

      // The earliest joiner is a plain member, so the creator falls back to the
      // earliest owner instead of mis-pinning the member.
      expect(store.originalOwnerId).toBe('late-owner')

      await store.changeMemberRole('early-member', 'owner')
      expect(mockWorkspaceApi.updateMemberRole).toHaveBeenCalledWith(
        'early-member',
        'owner',
      )
    })
  })

  describe('ensureMembersLoaded', () => {
    const memberRow = {
      id: 'user-1',
      name: 'Owner',
      email: 'owner@test.com',
      joined_at: '2024-01-01T00:00:00Z',
    }

    function mockMembersResponse() {
      mockWorkspaceApi.listMembers.mockResolvedValue({
        members: [memberRow],
        pagination: { offset: 0, limit: 50, total: 1 },
      })
    }

    async function activateTeamWorkspace() {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()
      return store
    }

    it('loads members for a team workspace that is not yet loaded', async () => {
      mockMembersResponse()
      const store = await activateTeamWorkspace()

      await store.ensureMembersLoaded()

      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(1)
      expect(store.members).toHaveLength(1)
    })

    it('does not load members again once loaded', async () => {
      mockMembersResponse()
      const store = await activateTeamWorkspace()

      await store.ensureMembersLoaded()
      await store.ensureMembersLoaded()

      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(1)
    })

    it('dedupes concurrent calls into a single request', async () => {
      mockMembersResponse()
      const store = await activateTeamWorkspace()

      await Promise.all([
        store.ensureMembersLoaded(),
        store.ensureMembersLoaded(),
      ])

      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(1)
    })

    it('loads members for an entitled personal workspace', async () => {
      mockMembersResponse()
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.ensureMembersLoaded()

      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(1)
      expect(store.members).toHaveLength(1)
    })

    it('logs a failed request and retries on the next call', async () => {
      mockWorkspaceApi.listMembers.mockRejectedValueOnce(new Error('boom'))
      const store = await activateTeamWorkspace()

      await store.ensureMembersLoaded()

      expect(console.error).toHaveBeenCalled()
      expect(store.members).toHaveLength(0)

      mockMembersResponse()
      await store.ensureMembersLoaded()

      expect(mockWorkspaceApi.listMembers).toHaveBeenCalledTimes(2)
      expect(store.members).toHaveLength(1)
    })
  })

  describe('invite actions', () => {
    it('fetchPendingInvites supports a personal workspace with Team entitlement', async () => {
      mockWorkspaceApi.listInvites.mockResolvedValue({ invites: [] })
      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.fetchPendingInvites()

      expect(result).toEqual([])
      expect(mockWorkspaceApi.listInvites).toHaveBeenCalled()
    })

    it('fetchPendingInvites updates active workspace invites', async () => {
      const mockInvites = [
        {
          id: 'inv-1',
          email: 'invite@test.com',
          token: 'token-abc',
          invited_at: '2024-01-01T00:00:00Z',
          expires_at: '2024-01-08T00:00:00Z',
        },
      ]
      mockWorkspaceApi.listInvites.mockResolvedValue({ invites: mockInvites })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.fetchPendingInvites()

      expect(result).toHaveLength(1)
      expect(store.pendingInvites).toHaveLength(1)
      expect(store.pendingInvites[0].email).toBe('invite@test.com')
      expect(store.pendingInvites[0].token).toBe('token-abc')
    })

    it('createInvite adds to local list', async () => {
      const newInvite = {
        id: 'inv-new',
        email: 'new@test.com',
        token: 'token-new',
        invited_at: '2024-01-01T00:00:00Z',
        expires_at: '2024-01-08T00:00:00Z',
      }
      mockWorkspaceApi.createInvite.mockResolvedValue(newInvite)
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.createInvite('new@test.com')

      expect(mockWorkspaceApi.createInvite).toHaveBeenCalledWith({
        email: 'new@test.com',
      })
      expect(result.email).toBe('new@test.com')
      expect(store.pendingInvites).toContainEqual(
        expect.objectContaining({ email: 'new@test.com' }),
      )
    })

    it('createInvite keeps the token from the create response', async () => {
      // The invite link the confirmation step offers is built from this token,
      // so the mapper must carry it through whenever the API returns one.
      mockWorkspaceApi.createInvite.mockResolvedValue({
        id: 'inv-new',
        email: 'new@test.com',
        token: 'token-new',
        invited_at: '2024-01-01T00:00:00Z',
        expires_at: '2024-01-08T00:00:00Z',
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.createInvite('new@test.com')

      expect(result.token).toBe('token-new')
      expect(store.pendingInvites).toContainEqual(
        expect.objectContaining({ email: 'new@test.com', token: 'token-new' }),
      )
    })

    it('revokeInvite removes from local list', async () => {
      const mockInvites = [
        {
          id: 'inv-1',
          email: 'one@test.com',
          token: 'token-1',
          invited_at: '2024-01-01T00:00:00Z',
          expires_at: '2024-01-08T00:00:00Z',
        },
        {
          id: 'inv-2',
          email: 'two@test.com',
          token: 'token-2',
          invited_at: '2024-01-01T00:00:00Z',
          expires_at: '2024-01-08T00:00:00Z',
        },
      ]
      mockWorkspaceApi.listInvites.mockResolvedValue({ invites: mockInvites })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchPendingInvites()

      await store.revokeInvite('inv-1')

      expect(mockWorkspaceApi.revokeInvite).toHaveBeenCalledWith('inv-1')
      expect(store.pendingInvites).toHaveLength(1)
      expect(store.pendingInvites[0].id).toBe('inv-2')
    })

    it('resendInvite replaces the stored invite with the refreshed response', async () => {
      mockWorkspaceApi.listInvites.mockResolvedValue({
        invites: [
          {
            id: 'inv-1',
            email: 'one@test.com',
            token: 'token-1',
            invited_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-08T00:00:00Z',
          },
        ],
      })
      mockWorkspaceApi.resendInvite.mockResolvedValue({
        id: 'inv-1',
        email: 'one@test.com',
        invited_at: '2024-02-01T00:00:00Z',
        expires_at: '2024-02-08T00:00:00Z',
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchPendingInvites()

      const result = await store.resendInvite('inv-1')

      expect(mockWorkspaceApi.resendInvite).toHaveBeenCalledWith('inv-1')
      expect(mockWorkspaceApi.createInvite).not.toHaveBeenCalled()
      expect(mockWorkspaceApi.revokeInvite).not.toHaveBeenCalled()
      expect(result.id).toBe('inv-1')
      expect(store.pendingInvites).toHaveLength(1)
      expect(store.pendingInvites[0].expiryDate).toEqual(
        new Date('2024-02-08T00:00:00Z'),
      )
    })

    it('resendInvite keeps the token from the resend response', async () => {
      // A resend issues a fresh token, so the pending row's copy-link action
      // has to follow the refreshed value rather than the seeded one.
      mockWorkspaceApi.listInvites.mockResolvedValue({
        invites: [
          {
            id: 'inv-1',
            email: 'one@test.com',
            token: 'token-1',
            invited_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-08T00:00:00Z',
          },
        ],
      })
      mockWorkspaceApi.resendInvite.mockResolvedValue({
        id: 'inv-1',
        email: 'one@test.com',
        token: 'token-2',
        invited_at: '2024-02-01T00:00:00Z',
        expires_at: '2024-02-08T00:00:00Z',
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchPendingInvites()

      const result = await store.resendInvite('inv-1')

      expect(result.token).toBe('token-2')
      expect(store.pendingInvites[0].token).toBe('token-2')
    })

    it('resendInvite propagates a 404 and leaves the original invite unchanged', async () => {
      const error = new mockWorkspaceApiError('Not Found', 404)
      mockWorkspaceApi.listInvites.mockResolvedValue({
        invites: [
          {
            id: 'inv-1',
            email: 'one@test.com',
            token: 'token-1',
            invited_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-08T00:00:00Z',
          },
        ],
      })
      mockWorkspaceApi.resendInvite.mockRejectedValue(error)
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchPendingInvites()

      await expect(store.resendInvite('inv-1')).rejects.toBe(error)

      expect(store.pendingInvites).toHaveLength(1)
      expect(store.pendingInvites[0].expiryDate).toEqual(
        new Date('2024-01-08T00:00:00Z'),
      )
    })

    it('resendInvite ignores a concurrent resend for the same invite', async () => {
      const inviteOne = {
        id: 'inv-1',
        email: 'one@test.com',
        token: 'token-1',
        invited_at: '2024-01-01T00:00:00Z',
        expires_at: '2024-01-08T00:00:00Z',
      }
      mockWorkspaceApi.listInvites.mockResolvedValue({ invites: [inviteOne] })
      mockWorkspaceApi.resendInvite.mockResolvedValue({
        ...inviteOne,
        invited_at: '2024-02-01T00:00:00Z',
        expires_at: '2024-02-08T00:00:00Z',
      })
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      await store.fetchPendingInvites()

      const first = store.resendInvite('inv-1')
      const duplicateResult = await store.resendInvite('inv-1')
      expect(console.error).toHaveBeenCalledWith(
        'Invite resend already in progress',
      )
      await first

      expect(duplicateResult.id).toBe('inv-1')
      expect(mockWorkspaceApi.resendInvite).toHaveBeenCalledTimes(1)
    })

    it('resendInvite throws for an unknown invite id', async () => {
      vi.mocked(useWorkspaceAuthStore().initializeFromSession).mockReturnValue(
        true,
      )
      Object.assign(useWorkspaceAuthStore(), {
        currentWorkspace: mockTeamWorkspace,
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(store.resendInvite('missing')).rejects.toThrow(
        'Invite not found',
      )
      expect(mockWorkspaceApi.resendInvite).not.toHaveBeenCalled()
    })

    it('acceptInvite refreshes workspace list', async () => {
      mockWorkspaceApi.acceptInvite.mockResolvedValue({
        workspace_id: 'ws-joined',
        workspace_name: 'Joined Workspace',
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()

      const result = await store.acceptInvite('invite-token')

      expect(mockWorkspaceApi.acceptInvite).toHaveBeenCalledWith('invite-token')
      expect(result.workspaceId).toBe('ws-joined')
      expect(result.workspaceName).toBe('Joined Workspace')
      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(2)
    })

    it('acceptInvite still resolves when the workspace refresh fails', async () => {
      mockWorkspaceApi.acceptInvite.mockResolvedValue({
        workspace_id: 'ws-joined',
        workspace_name: 'Joined Workspace',
      })

      const store = useTeamWorkspaceStore()
      await store.initialize()
      vi.mocked(reportError).mockImplementation(() => undefined)
      mockWorkspaceApi.list.mockClear()
      mockWorkspaceApi.list.mockRejectedValueOnce(
        new mockWorkspaceApiError('Service unavailable', 503),
      )

      const result = await store.acceptInvite('invite-token')

      expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({ status: 503 }),
        expect.objectContaining({
          errorType: 'error_refreshing_workspaces_after_invite_accept',
        }),
      )
      expect(result.workspaceId).toBe('ws-joined')
    })
  })

  describe('with a Desktop host session', () => {
    const hostOn = (workspaceId: string): DesktopHostAuthState => ({
      status: 'signed_in',
      userId: 'host-user',
      workspaceId,
    })
    let pushHostState: (state: DesktopHostAuthState) => void
    let hostSwitch: ReturnType<
      typeof vi.fn<(workspaceId: string) => Promise<DesktopHostAuthState>>
    >

    beforeEach(async () => {
      mockDistributionTypes.isCloud = false
      const listeners = new Set<(state: DesktopHostAuthState) => void>()
      pushHostState = (state) =>
        listeners.forEach((listener) => listener(state))
      hostSwitch = vi.fn(async (workspaceId: string) => hostOn(workspaceId))
      const bridge: DesktopHostAuthBridge = {
        getState: async () => hostOn(mockTeamWorkspace.id),
        getWorkspaceToken: async () => 'host-token',
        requestSignIn: async () => hostOn(mockTeamWorkspace.id),
        signOut: async () => ({ status: 'signed_out' }),
        switchWorkspace: hostSwitch,
        onChanged: (callback) => {
          listeners.add(callback)
          return () => listeners.delete(callback)
        },
      }
      await startDesktopHostSession(bridge)
    })

    afterEach(() => stopDesktopHostSession())

    it('lists workspaces and takes the one Desktop is scoped to', async () => {
      const store = useTeamWorkspaceStore()

      await store.initialize()

      expect(store.initState).toBe('ready')
      expect(store.workspaces).toHaveLength(2)
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      expect(useWorkspaceAuthStore().switchWorkspace).not.toHaveBeenCalled()
      expect(mockEnsureSessionCookie).not.toHaveBeenCalled()
    })

    it('fails to initialize when Desktop is scoped to a workspace the account cannot list', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace],
      })
      const store = useTeamWorkspaceStore()

      await expect(store.initialize()).rejects.toThrow()
      expect(store.initState).toBe('error')
    })

    it('initializes again when the host session is announced after a failed start', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace],
      })
      const store = useTeamWorkspaceStore()
      await expect(store.initialize()).rejects.toThrow()
      expect(store.initState).toBe('error')
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
      })

      pushHostState(hostOn(mockTeamWorkspace.id))

      await vi.waitFor(() => expect(store.initState).toBe('ready'))
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('initializes again when the host session is announced while a start that then fails is loading', async () => {
      let resolveList: (value: unknown) => void = () => {}
      mockWorkspaceApi.list
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveList = resolve
          }),
        )
        .mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        })
      const store = useTeamWorkspaceStore()
      const starting = store.initialize().catch((e: unknown) => e)
      await vi.waitFor(() => expect(mockWorkspaceApi.list).toHaveBeenCalled())

      pushHostState(hostOn(mockTeamWorkspace.id))
      resolveList({ workspaces: [mockPersonalWorkspace] })

      expect(await starting).toBeInstanceOf(Error)
      await vi.waitFor(() => expect(store.initState).toBe('ready'))
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('keeps the host change for a restarted start when the start it replaced settles first', async () => {
      const pending = () => {
        let resolve: (value: unknown) => void = () => {}
        const promise = new Promise((r) => {
          resolve = r
        })
        return { promise, resolve }
      }
      const replaced = pending()
      const restarted = pending()
      mockWorkspaceApi.list
        .mockReturnValueOnce(replaced.promise)
        .mockReturnValueOnce(restarted.promise)
        .mockResolvedValue({
          workspaces: [mockPersonalWorkspace, mockTeamWorkspace],
        })
      const store = useTeamWorkspaceStore()
      void store.initialize().catch(() => undefined)
      await vi.waitFor(() =>
        expect(mockWorkspaceApi.list).toHaveBeenCalledOnce(),
      )
      store.resetForIdentityChange()
      const restarting = store.initialize().catch((e: unknown) => e)
      await vi.waitFor(() =>
        expect(mockWorkspaceApi.list).toHaveBeenCalledTimes(2),
      )

      pushHostState(hostOn(mockTeamWorkspace.id))
      replaced.resolve({ workspaces: [mockPersonalWorkspace] })
      await Promise.resolve()
      restarted.resolve({ workspaces: [mockPersonalWorkspace] })

      expect(await restarting).toBeInstanceOf(Error)
      await vi.waitFor(() => expect(store.initState).toBe('ready'))
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
    })

    it('reports an automatic retry that fails again', async () => {
      vi.mocked(reportError).mockImplementation(() => undefined)
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [mockPersonalWorkspace],
      })
      const store = useTeamWorkspaceStore()
      await expect(store.initialize()).rejects.toThrow()

      pushHostState(hostOn(mockTeamWorkspace.id))

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(
          expect.any(NoWorkspaceAccessError),
          expect.objectContaining({
            errorType: 'error_reinitializing_workspaces_for_desktop_host',
          }),
        ),
      )
      expect(store.initState).toBe('error')
    })

    describe('when the workspace list is unreachable', () => {
      const TWO_HOURS_MS = 2 * 60 * 60 * 1000
      const ONE_HOUR_MS = 60 * 60 * 1000
      const THIRTY_MINUTES_MS = 30 * 60 * 1000
      const FIVE_MINUTES_MS = 5 * 60 * 1000
      const ONE_MINUTE_MS = 60 * 1000
      const AFTER_QUICK_TRIES_MS = 10_000
      const CALLS_PER_HOUR_AT_FIVE_MINUTES = 13
      const LIST_LATENCY_MS = 100

      const serverDown = () =>
        new mockWorkspaceApiError('Service Unavailable', 503)
      const noDesktopToken = () => new AuthStoreError('User not authenticated')

      function startOutage(failureAt: (elapsedMs: number) => Error) {
        const startedAt = Date.now()
        const outage = {
          recovered: false,
          failureAt,
          callTimes: [] as number[],
          answerTimes: [] as number[],
          mostInFlight: 0,
        }
        let inFlight = 0
        mockWorkspaceApi.list.mockImplementation(async () => {
          outage.callTimes.push(Date.now())
          outage.mostInFlight = Math.max(outage.mostInFlight, ++inFlight)
          try {
            await new Promise((resolve) => setTimeout(resolve, LIST_LATENCY_MS))
            if (!outage.recovered)
              throw outage.failureAt(Date.now() - startedAt)
            return { workspaces: [mockPersonalWorkspace, mockTeamWorkspace] }
          } finally {
            inFlight--
            outage.answerTimes.push(Date.now())
          }
        })
        return outage
      }

      function outageReports() {
        return vi
          .mocked(reportError)
          .mock.calls.filter(
            ([, options]) =>
              options.errorType ===
              'error_loading_workspaces_retrying_until_reachable',
          )
      }

      function callsSince(outage: { callTimes: number[] }, since: number) {
        return outage.callTimes.filter((time) => time >= since).length
      }

      beforeEach(() => {
        vi.mocked(reportError).mockImplementation(() => undefined)
      })

      it.for([
        { failure: 'a 503', failureAt: serverDown },
        {
          failure: 'no response',
          failureAt: () => new mockWorkspaceApiError('Network Error'),
        },
        {
          failure: 'a 429',
          failureAt: () => new mockWorkspaceApiError('Too Many Requests', 429),
        },
        {
          failure: 'a 408',
          failureAt: () => new mockWorkspaceApiError('Request Timeout', 408),
        },
        {
          failure: 'a 503, then no Desktop token from 30 minutes in',
          failureAt: (elapsedMs: number) =>
            elapsedMs < THIRTY_MINUTES_MS ? serverDown() : noDesktopToken(),
        },
        {
          failure: 'no Desktop token from the start',
          failureAt: noDesktopToken,
        },
      ])(
        'keeps loading at most five minutes apart through a two-hour outage of $failure, and is ready within five minutes of recovery',
        async ({ failureAt }) => {
          const outage = startOutage(failureAt)
          const store = useTeamWorkspaceStore()
          void store.initialize().catch(() => undefined)
          const outageEnd = Date.now() + TWO_HOURS_MS

          await vi.advanceTimersByTimeAsync(TWO_HOURS_MS)

          expect(store.initState).not.toBe('ready')
          const waitsAfterFailure = outage.callTimes
            .slice(1)
            .map((time, i) => time - outage.answerTimes[i])
          expect(Math.max(...waitsAfterFailure)).toBeLessThanOrEqual(
            FIVE_MINUTES_MS,
          )
          expect(
            outageEnd - outage.callTimes[outage.callTimes.length - 1],
          ).toBeLessThanOrEqual(FIVE_MINUTES_MS)
          expect(
            callsSince(outage, outageEnd - ONE_HOUR_MS),
          ).toBeLessThanOrEqual(CALLS_PER_HOUR_AT_FIVE_MINUTES)
          expect(outageReports()).toHaveLength(1)

          outage.recovered = true
          await vi.advanceTimersByTimeAsync(FIVE_MINUTES_MS)

          expect(store.initState).toBe('ready')
          expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
        },
      )

      it.for([401, 403, 404])(
        'stops after its quick tries when the list answers %i',
        async (status) => {
          mockWorkspaceApi.list.mockRejectedValue(
            new mockWorkspaceApiError('Refused', status),
          )
          const store = useTeamWorkspaceStore()
          void store.initialize().catch(() => undefined)
          await vi.advanceTimersByTimeAsync(AFTER_QUICK_TRIES_MS)
          expect(store.initState).toBe('error')
          mockWorkspaceApi.list.mockClear()

          await vi.advanceTimersByTimeAsync(TWO_HOURS_MS)

          expect(mockWorkspaceApi.list).not.toHaveBeenCalled()
          expect(store.initState).toBe('error')
        },
      )

      it.for([
        {
          between: 'a refusal',
          endOutage: async (outage: ReturnType<typeof startOutage>) => {
            outage.failureAt = () => new mockWorkspaceApiError('Refused', 403)
            await vi.advanceTimersByTimeAsync(FIVE_MINUTES_MS)
            outage.failureAt = serverDown
            pushHostState(hostOn(mockTeamWorkspace.id))
          },
        },
        {
          between: 'an identity reset',
          endOutage: async () => {
            const store = useTeamWorkspaceStore()
            store.resetForIdentityChange()
            void store.initialize().catch(() => undefined)
          },
        },
      ])(
        'starts its backoff and report afresh for an outage that follows $between',
        async ({ endOutage }) => {
          const outage = startOutage(serverDown)
          const store = useTeamWorkspaceStore()
          void store.initialize().catch(() => undefined)
          await vi.advanceTimersByTimeAsync(ONE_HOUR_MS)

          await endOutage(outage)
          await vi.advanceTimersByTimeAsync(AFTER_QUICK_TRIES_MS)
          const quickTriesDone = Date.now()
          await vi.advanceTimersByTimeAsync(ONE_MINUTE_MS)

          expect(callsSince(outage, quickTriesDone)).toBeGreaterThan(0)
          expect(outageReports()).toHaveLength(2)
        },
      )

      it('replaces the pending retry with the load a host push starts, one load at a time, and stops once ready', async () => {
        const outage = startOutage(serverDown)
        const store = useTeamWorkspaceStore()
        void store.initialize().catch(() => undefined)
        await vi.advanceTimersByTimeAsync(THIRTY_MINUTES_MS)
        const pushedAt = Date.now()

        pushHostState(hostOn(mockTeamWorkspace.id))
        await vi.advanceTimersByTimeAsync(LIST_LATENCY_MS)
        expect(callsSince(outage, pushedAt)).toBe(1)
        await vi.advanceTimersByTimeAsync(TWO_HOURS_MS)
        const outageEnd = Date.now()

        expect(callsSince(outage, outageEnd - ONE_HOUR_MS)).toBeLessThanOrEqual(
          CALLS_PER_HOUR_AT_FIVE_MINUTES,
        )
        expect(outage.mostInFlight).toBe(1)

        outage.recovered = true
        await vi.advanceTimersByTimeAsync(FIVE_MINUTES_MS)
        expect(store.initState).toBe('ready')
        const readyAt = Date.now()
        await vi.advanceTimersByTimeAsync(TWO_HOURS_MS)

        expect(callsSince(outage, readyAt)).toBe(0)
      })

      it.for([
        {
          event: 'a sign-out',
          act: () => pushHostState({ status: 'signed_out' }),
        },
        {
          event: 'an identity reset',
          act: () => useTeamWorkspaceStore().resetForIdentityChange(),
        },
      ])(
        'cancels the pending retry on $event during the outage',
        async ({ act }) => {
          const outage = startOutage(serverDown)
          const store = useTeamWorkspaceStore()
          void store.initialize().catch(() => undefined)
          await vi.advanceTimersByTimeAsync(AFTER_QUICK_TRIES_MS)
          const eventAt = Date.now()

          act()
          await vi.advanceTimersByTimeAsync(TWO_HOURS_MS)

          expect(callsSince(outage, eventAt)).toBe(0)
          expect(store.initState).not.toBe('ready')
        },
      )
    })

    it('switches through Desktop without a reload or token exchange', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await store.switchWorkspace(mockPersonalWorkspace.id)

      expect(hostSwitch).toHaveBeenCalledWith(mockPersonalWorkspace.id)
      expect(store.activeWorkspaceId).toBe(mockPersonalWorkspace.id)
      expect(store.isSwitching).toBe(false)
      expect(useWorkspaceAuthStore().switchWorkspace).not.toHaveBeenCalled()
      expect(mockReload).not.toHaveBeenCalled()
    })

    it('stays on its workspace when Desktop does not switch', async () => {
      hostSwitch.mockResolvedValue(hostOn(mockTeamWorkspace.id))
      const store = useTeamWorkspaceStore()
      await store.initialize()

      await expect(
        store.switchWorkspace(mockPersonalWorkspace.id),
      ).rejects.toThrow()
      expect(store.activeWorkspaceId).toBe(mockTeamWorkspace.id)
      expect(store.isSwitching).toBe(false)
    })

    it('refreshes the list for a Desktop workspace it has not seen, then takes it', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [
          mockPersonalWorkspace,
          mockTeamWorkspace,
          mockMemberWorkspace,
        ],
      })

      pushHostState(hostOn(mockMemberWorkspace.id))
      await nextTick()
      expect(store.activeWorkspaceId).toBeNull()

      await vi.waitFor(() =>
        expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id),
      )
    })

    it('keeps no active workspace when the refreshed list lacks the Desktop workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()
      mockWorkspaceApi.list.mockClear()

      pushHostState(hostOn(mockMemberWorkspace.id))

      await vi.waitFor(() => expect(mockWorkspaceApi.list).toHaveBeenCalled())
      await nextTick()
      expect(store.activeWorkspaceId).toBeNull()
    })

    it('reports a failed refresh and keeps no active workspace', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()
      const failure = new Error('list failed')
      mockWorkspaceApi.list.mockRejectedValue(failure)

      pushHostState(hostOn(mockMemberWorkspace.id))

      await vi.waitFor(() =>
        expect(reportError).toHaveBeenCalledWith(
          failure,
          expect.objectContaining({
            errorType: 'error_refreshing_workspaces_for_desktop_host',
          }),
        ),
      )
      expect(store.activeWorkspaceId).toBeNull()
    })

    it('follows a switch made in Desktop', async () => {
      mockWorkspaceApi.list.mockResolvedValue({
        workspaces: [
          mockPersonalWorkspace,
          mockTeamWorkspace,
          mockMemberWorkspace,
        ],
      })
      const store = useTeamWorkspaceStore()
      await store.initialize()

      pushHostState(hostOn(mockMemberWorkspace.id))
      await nextTick()

      expect(store.activeWorkspaceId).toBe(mockMemberWorkspace.id)
    })
  })

  describe('cleanup', () => {
    it('destroy calls workspaceAuthStore.destroy', async () => {
      const store = useTeamWorkspaceStore()
      await store.initialize()

      store.destroy()

      expect(useWorkspaceAuthStore().destroy).toHaveBeenCalled()
    })
  })
})

describe('sortWorkspaces', () => {
  it('places personal first, then sorts ascending by created_at for owners and joined_at for members', () => {
    const input = [
      {
        created_at: '2026-06-01T00:00:00Z',
        id: 'w-team-new-owner',
        joined_at: '2026-01-01T00:00:00Z',
        name: 'Newest Owner Team',
        role: 'owner' as const,
        type: 'team' as const,
      },
      {
        created_at: '2026-12-01T00:00:00Z',
        id: 'w-personal',
        joined_at: '2026-12-01T00:00:00Z',
        name: 'Personal Workspace',
        role: 'owner' as const,
        type: 'personal' as const,
      },
      {
        created_at: '2026-01-01T00:00:00Z',
        id: 'w-team-member',
        joined_at: '2026-04-01T00:00:00Z',
        name: 'Member Team',
        role: 'member' as const,
        type: 'team' as const,
      },
      {
        created_at: '2026-02-01T00:00:00Z',
        id: 'w-team-old-owner',
        joined_at: '2026-09-01T00:00:00Z',
        name: 'Oldest Owner Team',
        role: 'owner' as const,
        type: 'team' as const,
      },
    ]

    expect(sortWorkspaces(input).map((w) => w.id)).toEqual([
      'w-personal',
      'w-team-old-owner',
      'w-team-member',
      'w-team-new-owner',
    ])
  })
})
