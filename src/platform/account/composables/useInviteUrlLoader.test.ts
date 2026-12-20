import { fakeWebSessionUser } from '@comfyorg/account-core/testing'
import type { User } from 'firebase/auth'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent } from 'vue'
import type { App } from 'vue'
import { createI18n } from 'vue-i18n'

import { useInviteUrlLoader as createInviteUrlLoader } from '@/platform/account/composables/useInviteUrlLoader'

/**
 * Unit tests for useInviteUrlLoader composable
 *
 * Tests the behavior of accepting workspace invites via URL query parameters:
 * - ?invite=TOKEN accepts the invite and shows success toast
 * - Invalid/missing token is handled gracefully
 * - API errors show error toast
 * - URL is cleaned up after processing
 * - Preserved query is restored after login redirect
 */

const preservedQueryMocks = vi.hoisted(() => ({
  clearPreservedQuery: vi.fn(),
  hydratePreservedQuery: vi.fn(),
  mergePreservedQueryIntoQuery: vi.fn(),
}))

vi.mock(
  import('@/platform/navigation/preservedQueryManager'),
  () => preservedQueryMocks,
)

const mockRouteQuery = vi.hoisted(() => ({
  value: {} as Record<string, string>,
}))
const mockRouterReplace = vi.hoisted(() =>
  vi.fn(({ query }: { query: Record<string, string> }) => {
    mockRouteQuery.value = query
  }),
)
const mockRouterResolve = vi.hoisted(() =>
  vi.fn(({ query }: { query: Record<string, string> }) => ({
    href: `/cloud/login?${new URLSearchParams(query)}`,
  })),
)

vi.mock<unknown>(import('vue-router'), () => ({
  useRoute: () => ({
    get query() {
      return mockRouteQuery.value
    },
    get fullPath() {
      return `/?${new URLSearchParams(mockRouteQuery.value)}`
    },
  }),
  useRouter: () => ({
    replace: mockRouterReplace,
    resolve: mockRouterResolve,
  }),
}))

vi.mock(import('@/platform/account/composables/useWorkspaceDialogs'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('firebase/auth'))

const apps: App<Element>[] = []

function useInviteUrlLoader(): ReturnType<typeof createInviteUrlLoader> {
  let result: ReturnType<typeof createInviteUrlLoader> | undefined
  const app = createApp(
    defineComponent({
      setup() {
        result = createInviteUrlLoader()
        return () => null
      },
    }),
  )
  app.use(
    createI18n({
      legacy: false,
      locale: 'en',
      messages: {
        en: {
          workspace: {
            inviteAccepted: 'Invite Accepted',
            addedToNamedWorkspace: 'You have been added to {workspaceName}',
            viewWorkspace: 'View workspace',
            inviteFailed: 'Failed to Accept Invite',
            inviteSsoUnavailable: 'Ask your admin to add you',
            inviteSsoUnavailableDetail:
              'SSO accounts cannot accept invite links',
            inviteDirectoryManaged: 'Admin manages membership',
            inviteDirectoryManagedDetail: 'Ask your organization admin',
            switchFailed: 'Failed to switch workspace',
            inviteNeedsSignIn: enMessages.workspace.inviteNeedsSignIn,
            inviteNeedsSignInDetail:
              enMessages.workspace.inviteNeedsSignInDetail,
            inviteSignIn: enMessages.workspace.inviteSignIn,
          },
          g: { unknownError: 'Unknown error' },
        },
      },
    }),
  )
  app.mount(document.createElement('div'))
  apps.push(app)
  if (!result) throw new Error('invite URL loader not initialized')
  return result
}

afterEach(() => {
  for (const app of apps.splice(0)) app.unmount()
})

describe('useInviteUrlLoader', () => {
  beforeEach(() => {
    mockRouteQuery.value = {}
    preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(null)
    useAuthStore().currentUser = fromPartial<User>({ uid: 'firebase-user' })
  })

  describe('loadInviteFromUrl', () => {
    it('does nothing when no invite param present', async () => {
      mockRouteQuery.value = {}

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(useTeamWorkspaceStore().acceptInvite).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
      expect(mockRouterReplace).not.toHaveBeenCalled()
    })

    it('restores preserved query and processes invite', async () => {
      mockRouteQuery.value = {}
      preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue({
        invite: 'preserved-token',
      })
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
        workspaceId: 'ws-123',
        workspaceName: 'Test Workspace',
      })

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(preservedQueryMocks.hydratePreservedQuery).toHaveBeenCalledWith(
        'invite',
      )
      expect(mockRouterReplace).toHaveBeenCalledWith({
        query: { invite: 'preserved-token' },
      })
      expect(useTeamWorkspaceStore().acceptInvite).toHaveBeenCalledWith(
        'preserved-token',
      )
    })

    it('accepts invite and shows success toast on success', async () => {
      mockRouteQuery.value = { invite: 'valid-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
        workspaceId: 'ws-123',
        workspaceName: 'Test Workspace',
      })

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(useTeamWorkspaceStore().acceptInvite).toHaveBeenCalledWith(
        'valid-token',
      )
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          actions: [expect.objectContaining({ label: 'View workspace' })],
          description: 'You have been added to Test Workspace',
          kind: 'success',
          title: 'Invite Accepted',
        }),
      ])
    })

    it('keeps the restored invite when an older acceptance settles after Back', async () => {
      mockRouteQuery.value = { invite: 'original' }
      let finishAccept!: () => void
      const pendingAcceptance = new Promise<{
        workspaceId: string
        workspaceName: string
      }>((resolve) => {
        finishAccept = () =>
          resolve({ workspaceId: 'ws-123', workspaceName: 'Test Workspace' })
      })
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockReturnValueOnce(
        pendingAcceptance,
      )
      const isCurrent = vi.fn(() => true)

      const loading = useInviteUrlLoader().loadInviteFromUrl(isCurrent)
      await vi.waitFor(() =>
        expect(useTeamWorkspaceStore().acceptInvite).toHaveBeenCalledWith(
          'original',
        ),
      )
      mockRouteQuery.value = { invite: 'restored' }
      isCurrent.mockReturnValue(false)
      finishAccept()
      await loading

      expect(mockRouteQuery.value).toEqual({ invite: 'restored' })
      expect(useToast().toasts).toEqual([])
    })

    it.for([
      {
        name: 'dismisses the toast once the switch succeeds',
        switchWorkspace: () => Promise.resolve(true),
        toasts: [],
      },
      {
        name: 'keeps the toast and reports a failed switch',
        switchWorkspace: (): Promise<boolean> =>
          Promise.reject(new Error('switch failed')),
        toasts: [
          expect.objectContaining({
            kind: 'success',
            title: 'Invite Accepted',
          }),
          expect.objectContaining({
            duration: 5000,
            kind: 'error',
            title: 'Failed to switch workspace',
          }),
        ],
      },
    ])('View workspace $name', async ({ switchWorkspace, toasts }) => {
      mockRouteQuery.value = { invite: 'valid-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
        workspaceId: 'ws-123',
        workspaceName: 'Test Workspace',
      })
      vi.mocked(useTeamWorkspaceStore().switchWorkspace).mockImplementation(
        switchWorkspace,
      )
      await useInviteUrlLoader().loadInviteFromUrl()
      const action = useToast().toasts.at(-1)?.actions[0]
      assert(action)

      await action.onClick()

      expect(useTeamWorkspaceStore().switchWorkspace).toHaveBeenCalledWith(
        'ws-123',
        undefined,
      )
      expect(useToast().toasts).toEqual(toasts)
    })

    it('shows the invalid-link dialog instead of a toast on 404', async () => {
      mockRouteQuery.value = { invite: 'dead-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new WorkspaceApiError('Invite not found or expired', 404, 'NOT_FOUND'),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(
        useWorkspaceDialogs().showInviteLinkInvalidDialog,
      ).toHaveBeenCalled()
      expect(useToast().toasts).toEqual([])
      expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
    })

    it('shows the wrong-account dialog with the token on 403', async () => {
      mockRouteQuery.value = { invite: 'other-account-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new WorkspaceApiError(
          'Email does not match invite',
          403,
          'ACCESS_DENIED',
        ),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(
        useWorkspaceDialogs().showInviteLinkInvalidDialog,
      ).not.toHaveBeenCalled()
      expect(
        useWorkspaceDialogs().showInviteWrongAccountDialog,
      ).toHaveBeenCalledWith({ inviteToken: 'other-account-token' })
      expect(useToast().toasts).toEqual([])
    })

    const DIRECTORY_TOAST = expect.objectContaining({
      description: 'Ask your organization admin',
      kind: 'info',
      title: 'Admin manages membership',
    })

    it.for([
      {
        name: 'shows the directory message',
        sso: true,
        code: 'membership_managed_by_directory',
        wrongAccountDialogs: 0,
        toasts: [DIRECTORY_TOAST],
      },
      {
        name: 'opens the wrong-account dialog',
        sso: false,
        code: 'membership_managed_by_directory',
        wrongAccountDialogs: 1,
        toasts: [],
      },
      {
        name: 'opens the wrong-account dialog',
        sso: true,
        code: 'ACCESS_DENIED',
        wrongAccountDialogs: 1,
        toasts: [],
      },
    ])(
      'a $code refusal with sso_enabled $sso $name',
      async ({ sso, code, wrongAccountDialogs, toasts }) => {
        vi.mocked(useFeatureFlags().flags).ssoEnabled = sso
        mockRouteQuery.value = { invite: 'scim-token' }
        vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
          new WorkspaceApiError('Forbidden', 403, code),
        )

        const { loadInviteFromUrl } = useInviteUrlLoader()
        await loadInviteFromUrl()

        expect(
          useWorkspaceDialogs().showInviteWrongAccountDialog,
        ).toHaveBeenCalledTimes(wrongAccountDialogs)
        expect(useToast().toasts).toEqual(toasts)
        expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
          'invite',
        )
      },
    )

    it('keeps the toast for a 404 without a parsed API code', async () => {
      mockRouteQuery.value = { invite: 'waf-blocked' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new WorkspaceApiError('Forbidden', 404, undefined),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(
        useWorkspaceDialogs().showInviteLinkInvalidDialog,
      ).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: 'Failed to Accept Invite',
        }),
      ])
    })

    it('falls back to the toast when the dialog chunk fails to load', async () => {
      mockRouteQuery.value = { invite: 'dead-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new WorkspaceApiError('Invite not found or expired', 404, 'NOT_FOUND'),
      )
      vi.mocked(
        useWorkspaceDialogs().showInviteLinkInvalidDialog,
      ).mockRejectedValue(
        new Error('failed to fetch dynamically imported module'),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await expect(loadInviteFromUrl()).resolves.toBeUndefined()

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: 'Failed to Accept Invite',
        }),
      ])
      vi.mocked(useWorkspaceDialogs().showInviteLinkInvalidDialog).mockReset()
    })

    it('shows error toast when invite acceptance fails', async () => {
      mockRouteQuery.value = { invite: 'invalid-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new Error('Invalid invite'),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(useTeamWorkspaceStore().acceptInvite).toHaveBeenCalledWith(
        'invalid-token',
      )
      expect(useToast().error).toHaveBeenCalledWith('Failed to Accept Invite', {
        description: 'Invalid invite',
      })
    })

    it('cleans up URL after processing invite', async () => {
      mockRouteQuery.value = { invite: 'valid-token', other: 'param' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
        workspaceId: 'ws-123',
        workspaceName: 'Test Workspace',
      })

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      // Should replace with query without invite param
      expect(mockRouterReplace).toHaveBeenCalledWith({
        query: { other: 'param' },
      })
    })

    it('clears preserved query after processing', async () => {
      mockRouteQuery.value = { invite: 'valid-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
        workspaceId: 'ws-123',
        workspaceName: 'Test Workspace',
      })

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
        'invite',
      )
    })

    it('clears preserved query even on error', async () => {
      mockRouteQuery.value = { invite: 'invalid-token' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new Error('Invalid invite'),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
        'invite',
      )
    })

    it('sends any token format to backend for validation', async () => {
      mockRouteQuery.value = { invite: 'any-token-format==' }
      vi.mocked(useTeamWorkspaceStore().acceptInvite).mockRejectedValue(
        new Error('Invalid token'),
      )

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      // Token is sent to backend, which validates and rejects
      expect(useTeamWorkspaceStore().acceptInvite).toHaveBeenCalledWith(
        'any-token-format==',
      )
      expect(useToast().error).toHaveBeenCalledWith('Failed to Accept Invite', {
        description: 'Invalid token',
      })
    })

    it('ignores empty invite param', async () => {
      mockRouteQuery.value = { invite: '' }

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(useTeamWorkspaceStore().acceptInvite).not.toHaveBeenCalled()
    })

    it('ignores non-string invite param', async () => {
      mockRouteQuery.value = {
        invite: fromAny<string, unknown>(['array', 'value']),
      }

      const { loadInviteFromUrl } = useInviteUrlLoader()
      await loadInviteFromUrl()

      expect(useTeamWorkspaceStore().acceptInvite).not.toHaveBeenCalled()
    })

    it.for([
      {
        name: 'an SSO session',
        sso: true,
        provider: 'saml.workos',
        firebase: false,
        outcome: 'shows the SSO toast',
        expectedAcceptInviteCalls: 0,
        expectedSsoToast: true,
        expectedSignInToast: false,
      },
      {
        name: 'an OIDC SSO session',
        sso: true,
        provider: 'oidc.workos',
        firebase: false,
        outcome: 'shows the SSO toast',
        expectedAcceptInviteCalls: 0,
        expectedSsoToast: true,
        expectedSignInToast: false,
      },
      {
        name: 'an SSO session beside its Firebase login',
        sso: true,
        provider: 'saml.workos',
        firebase: true,
        outcome: 'accepts the invite',
        expectedAcceptInviteCalls: 1,
        expectedSsoToast: false,
        expectedSignInToast: false,
      },
      {
        name: 'a Google session beside its Firebase login',
        sso: true,
        provider: 'google.com',
        firebase: true,
        outcome: 'accepts the invite',
        expectedAcceptInviteCalls: 1,
        expectedSsoToast: false,
        expectedSignInToast: false,
      },
      {
        name: 'a Google session',
        sso: true,
        provider: 'google.com',
        firebase: false,
        outcome: 'offers a sign-in',
        expectedAcceptInviteCalls: 0,
        expectedSsoToast: false,
        expectedSignInToast: true,
      },
      {
        name: 'an SSO session with sso_enabled off',
        sso: false,
        provider: 'saml.workos',
        firebase: false,
        outcome: 'offers a sign-in',
        expectedAcceptInviteCalls: 0,
        expectedSsoToast: false,
        expectedSignInToast: true,
      },
      {
        name: 'an API-key login with no web session',
        sso: true,
        provider: null,
        firebase: false,
        outcome: 'offers a sign-in',
        expectedAcceptInviteCalls: 0,
        expectedSsoToast: false,
        expectedSignInToast: true,
      },
    ])(
      '$name $outcome',
      async ({
        sso,
        provider,
        firebase,
        expectedAcceptInviteCalls,
        expectedSsoToast,
        expectedSignInToast,
      }) => {
        vi.mocked(useFeatureFlags().flags).ssoEnabled = sso
        const authStore = useAuthStore()
        authStore.currentUser = firebase
          ? fromPartial<User>({ uid: 'session-user' })
          : null
        Object.assign(authStore, {
          sessionUser:
            provider === null
              ? null
              : fakeWebSessionUser({
                  id: 'session-user',
                  signInProvider: provider,
                }),
        })
        mockRouteQuery.value = { invite: 'valid-token' }
        vi.mocked(useTeamWorkspaceStore().acceptInvite).mockResolvedValue({
          workspaceId: 'ws-123',
          workspaceName: 'Test Workspace',
        })

        const { loadInviteFromUrl } = useInviteUrlLoader()
        await loadInviteFromUrl()

        expect(
          vi.mocked(useTeamWorkspaceStore().acceptInvite).mock.calls.length,
        ).toBe(expectedAcceptInviteCalls)
        expect(
          useToast().toasts.some(
            ({ title }) => title === 'Ask your admin to add you',
          ),
        ).toBe(expectedSsoToast)
        expect(
          useToast().toasts.some(
            ({ title }) => title === enMessages.workspace.inviteNeedsSignIn,
          ),
        ).toBe(expectedSignInToast)
        expect(mockRouterReplace).toHaveBeenCalledWith({ query: {} })
        expect(preservedQueryMocks.clearPreservedQuery).toHaveBeenCalledWith(
          'invite',
        )
      },
    )

    it.for<{
      name: string
      query: Record<string, string>
      preserved: Record<string, string> | null
    }>([
      {
        name: 'the URL',
        query: { invite: 'valid-token' },
        preserved: null,
      },
      {
        name: 'the preserved query',
        query: {},
        preserved: { invite: 'valid-token' },
      },
    ])(
      'offers a tab with no Firebase login a sign-in that returns to the invite from $name',
      async ({ query, preserved }) => {
        vi.stubGlobal('location', { assign: vi.fn() })
        useAuthStore().currentUser = null
        mockRouteQuery.value = query
        preservedQueryMocks.mergePreservedQueryIntoQuery.mockReturnValue(
          preserved,
        )

        await useInviteUrlLoader().loadInviteFromUrl()

        expect(useTeamWorkspaceStore().acceptInvite).not.toHaveBeenCalled()
        expect(mockRouterResolve).toHaveBeenCalledWith({
          name: 'cloud-login',
          query: {
            switchAccount: 'true',
            previousFullPath: encodeURIComponent('/?invite=valid-token'),
          },
        })
        const [toast] = useToast().toasts
        expect(toast).toMatchObject({
          kind: 'info',
          title: enMessages.workspace.inviteNeedsSignIn,
          description: enMessages.workspace.inviteNeedsSignInDetail,
          actions: [
            expect.objectContaining({
              label: enMessages.workspace.inviteSignIn,
            }),
          ],
        })
        expect(location.assign).not.toHaveBeenCalled()

        assert(toast.actions[0])
        await toast.actions[0].onClick()

        expect(location.assign).toHaveBeenCalledWith(
          '/cloud/login?switchAccount=true&previousFullPath=%252F%253Finvite%253Dvalid-token',
        )
      },
    )
  })
})
