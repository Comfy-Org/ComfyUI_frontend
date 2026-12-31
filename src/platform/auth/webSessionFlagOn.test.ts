import { OPERATION_POLL_TIMING } from '@comfyorg/account-core/billing'
import { MISSING_CUSTOMER_MESSAGE } from '@comfyorg/account-core/customerRecovery'
import type { FirebaseIdentity } from '@comfyorg/account-core/firebase'
import { COMFY_CLIENT } from '@comfyorg/account-core/requestAuth'
import { SessionTokenError } from '@comfyorg/account-core/sessionTokenMint'
import { ssoFlowStore } from '@comfyorg/account-core/telemetry'
import {
  WebSessionTokenError,
  webSessionRequests,
  webSessionResourceHeader,
  webSessionSend,
} from '@comfyorg/api-client/webSessionFetch'
import type {
  BillingBalanceResponse,
  BillingCapabilitiesResponse,
  BillingOpStatusResponse,
  BillingStatusResponse,
  CreateTopupResponse,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User, UserCredential } from 'firebase/auth'
import { getActivePinia, setActivePinia } from 'pinia'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it as baseIt,
  onTestFinished,
  vi,
} from 'vitest'
import type { Mock } from 'vitest'
import { defineComponent, effectScope } from 'vue'
import type { Router } from 'vue-router'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { installCloudApiAuth } from '@/platform/auth/cloudApiAuthProvider'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  bootCloudIdentity,
  cloudSignIn,
} from '@/platform/auth/session/cloudIdentityBoot'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import {
  markInteractiveSignIn,
  takeInteractiveSignIn,
} from '@/platform/auth/session/interactiveSignInMarker'
import {
  readSsoHint,
  rememberSignedInSession,
} from '@/platform/auth/session/ssoReentryStorage'
import { useSessionCookie } from '@/platform/auth/session/useSessionCookie'
import {
  cancelWorkspaceSignInHandoff,
  captureSignInHandoff,
  needsWorkspaceAccountChoice,
  resolveWorkspaceAccountChoice,
  workspaceSsoReturnTo,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { SSO_REQUIRED_DIALOG_KEY } from '@/platform/auth/sso/ssoRequiredDialogKey'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import {
  NO_PERSONAL_WORKSPACE,
  useAuthStore,
} from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { useMaintenanceStore } from '@/platform/cloud/maintenance/maintenanceStore'
import { submitSurvey } from '@/platform/cloud/onboarding/auth'
import { captureSafeExtensionBoot } from '@/platform/customNodes/safeExtensionBoot'
import { useExtensionService } from '@/platform/extensions/services/extensionService'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { NoWorkspaceAccessError } from '@/platform/remote/ingest/ingestApiError'
import { refreshRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
import {
  getGlobalSetting,
  setGlobalSetting,
} from '@/platform/settings/globalSettingsApi'
import {
  isStorageAvailable,
  resetStorageAvailable,
} from '@/platform/workflow/persistence/base/storageIO'
import { getWorkspaceId } from '@/platform/workflow/persistence/base/storageKeys'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { installWorkspaceApiAuth } from '@/platform/workspace/api/workspaceApiAuth'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'
import { api } from '@/scripts/api'
import type { ComfyApp } from '@/scripts/app'
import { useDialogStore } from '@/stores/dialogStore'
import { createDisposablePinia } from '@/testing/pinia'
import type { ComfyExtension } from '@/types/comfy'
import {
  resultItemUrl,
  resultItemVhsAdvancedPreviewUrl,
} from '@/utils/resultItemUrl'
import { getSessionOverride } from '@/utils/sessionFeatureFlagOverride'

type IdentityObserver = (user: User | null) => void

const identity = vi.hoisted(() => {
  const userObservers = new Set<IdentityObserver>()
  const tokenObservers = new Set<IdentityObserver>()
  const state: { user: User | null } = { user: null }
  return {
    userObservers,
    tokenObservers,
    state,
    reset() {
      userObservers.clear()
      tokenObservers.clear()
      state.user = null
    },
    resolve(user: User | null) {
      state.user = user
      userObservers.forEach((observer) => observer(user))
    },
    signIn(user: User) {
      state.user = user
      userObservers.forEach((observer) => observer(user))
      tokenObservers.forEach((observer) => observer(user))
    },
    refreshIdToken() {
      tokenObservers.forEach((observer) => observer(state.user))
    },
    signOut() {
      state.user = null
      userObservers.forEach((observer) => observer(null))
      tokenObservers.forEach((observer) => observer(null))
    },
  }
})

const firebaseSignOut = vi.hoisted(() => vi.fn<() => Promise<void>>())
const registeredExtensions = vi.hoisted((): ComfyExtension[] => [])

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))

vi.mock(import('@/platform/auth/firebaseIdentity'), () => ({
  firebaseIdentity: fromPartial<FirebaseIdentity>({
    onUserChanged: (observer: IdentityObserver) => {
      identity.userObservers.add(observer)
      return () => identity.userObservers.delete(observer)
    },
    onTokenChanged: (observer: IdentityObserver) => {
      identity.tokenObservers.add(observer)
      return () => identity.tokenObservers.delete(observer)
    },
    currentUser: () => identity.state.user,
    signInWithEmail: async () => {
      identity.signIn(USER_A)
      return fromPartial<UserCredential>({ user: USER_A })
    },
    signInWithCustomToken: async (_token, _signal, onPromoting) => {
      onPromoting?.()
      identity.signIn(USER_B)
      return fromPartial<UserCredential>({ user: USER_B })
    },
    signOut: firebaseSignOut,
  }),
}))

vi.mock(import('@/platform/extensions/services/extensionService'), () => ({
  useExtensionService: () =>
    fromPartial<ReturnType<typeof useExtensionService>>({
      registerExtension: (extension: ComfyExtension) => {
        registeredExtensions.push(extension)
      },
    }),
}))

vi.mock(import('@/views/layouts/LayoutDefault.vue'), async () => ({
  default: defineComponent({ render: () => null }),
}))

vi.mock(import('@/platform/localUsers/UserSelectView.vue'), async () => ({
  default: defineComponent({ render: () => null }),
}))

vi.mock(import('@comfyorg/telemetry'))

const { cloudSessionCookieExtension } =
  await import('@/extensions/core/cloudSessionCookie')
useExtensionService().registerExtension(cloudSessionCookieExtension)
const { createAppRouter } = await import('@/router')
const it = baseIt.extend<{ router: Router }>({
  router: async ({}, use) => {
    const router = await createAppRouter()
    await use(router)
    router.options.history.destroy()
  },
})

installCloudApiAuth()
installWorkspaceApiAuth()

const TEN_MINUTES_MS = 10 * 60 * 1000

const cookieRevokeAll = {
  authorization: null,
  client: COMFY_CLIENT,
  csrf: 'csrf-user-a',
}

const USER_A = fromPartial<User>({
  uid: 'user-a',
  getIdToken: async () => 'firebase-id-token',
})

const USER_B = fromPartial<User>({
  uid: 'user-b',
  email: 'user-b@example.com',
  displayName: 'Firebase B',
  photoURL: 'https://example.com/b.png',
  providerData: [{ providerId: 'password' }],
  getIdToken: async () => 'firebase-id-token-b',
})

type ServerSession =
  | 'none'
  | 'revoked'
  | 'network'
  | 'maintenance'
  | 'restore_token_revoked'
  | 'sso_required'
  | { userId: string; provider?: string; email?: string }

interface SessionRequest {
  method: string
  authorization: string | null
  credentials: RequestCredentials | null
}

function maintenanceRefusal(): Response {
  return new Response(null, {
    status: 503,
    headers: { 'X-Comfy-Maintenance': '1', 'Retry-After': '60' },
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function sessionBody(
  userId: string,
  {
    provider = 'google.com',
    email = `${userId}@example.com`,
    hasPersonalWorkspace,
  }: { provider?: string; email?: string; hasPersonalWorkspace?: boolean } = {},
) {
  return {
    user: {
      id: userId,
      email,
      email_verified: true,
      sign_in_provider: provider,
      ...(hasPersonalWorkspace !== undefined && {
        has_personal_workspace: hasPersonalWorkspace,
      }),
    },
    csrf_token: `csrf-${userId}`,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    absolute_expires_at: new Date(Date.now() + 604_800_000).toISOString(),
    has_personal_workspace: true,
  }
}

function installServer(
  initial: ServerSession,
  features: Record<string, boolean> = {},
) {
  const server = {
    session: initial,
    requests: [] as SessionRequest[],
    dropPosts: false,
    userIdForTokenB: 'user-b',
    linkedLookupUnavailable: false,
    replaceMintedSessionWith: undefined as string | undefined,
    deleteStatus: 200,
    revokeAllStatus: 200,
    revokeAllRequests: [] as {
      authorization: string | null
      client: string | null
      csrf: string | null
    }[],
  }

  const answerCreate = (authorization: string | null): Response => {
    if (server.dropPosts) throw new TypeError('reloaded')
    if (server.session === 'restore_token_revoked') {
      return jsonResponse({ code: 'TOKEN_REVOKED', message: 'revoked' }, 401)
    }
    if (server.session === 'sso_required') {
      return jsonResponse({ code: 'sso_required', message: 'use SSO' }, 403)
    }
    server.session = {
      userId:
        server.replaceMintedSessionWith ??
        (authorization === 'Bearer firebase-id-token-b'
          ? server.userIdForTokenB
          : 'user-a'),
    }
    return jsonResponse({ success: true })
  }

  const answerRead = (): Response => {
    const { session } = server
    if (session === 'network') {
      return jsonResponse({ code: 'unavailable', message: 'down' }, 503)
    }
    if (session === 'maintenance') return maintenanceRefusal()
    if (typeof session === 'object')
      return jsonResponse(
        sessionBody(session.userId, {
          provider: session.provider,
          email: session.email,
        }),
      )
    const code = session === 'revoked' ? 'session_revoked' : 'no_session'
    return jsonResponse({ code, message: code }, 401)
  }

  const answerSession = (
    method: string,
    authorization: string | null,
  ): Response => {
    if (method === 'POST') return answerCreate(authorization)
    if (method === 'DELETE') {
      if (server.deleteStatus !== 200) {
        return jsonResponse({}, server.deleteStatus)
      }
      server.session = 'revoked'
      return jsonResponse({ success: true })
    }
    return answerRead()
  }

  const answerRevokeAll = (init: RequestInit | undefined): Response => {
    const headers = new Headers(init?.headers)
    server.revokeAllRequests.push({
      authorization: headers.get('authorization'),
      client: headers.get('x-comfy-client'),
      csrf: headers.get('x-csrf-token'),
    })
    if (server.revokeAllStatus !== 200) {
      const error = { code: 'unavailable', message: 'down' }
      return jsonResponse(error, server.revokeAllStatus)
    }
    server.session = 'revoked'
    return jsonResponse({ revoked: 2 })
  }

  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), location.href)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (url.pathname === '/api/features') return jsonResponse(features)
    if (url.pathname === '/api/auth/sessions/revoke-all') {
      return answerRevokeAll(init)
    }
    if (url.pathname === '/api/user' && init?.credentials === 'omit') {
      if (server.linkedLookupUnavailable) return jsonResponse({}, 503)
      const proof = new Headers(init.headers).get('authorization')
      const id =
        proof === 'Bearer firebase-id-token-b'
          ? server.userIdForTokenB
          : 'user-a'
      return jsonResponse({ id, status: 'active' })
    }
    if (url.pathname !== '/api/auth/session') {
      return jsonResponse({ id: 'customer-1' }, 201)
    }
    const authorization = new Headers(init?.headers).get('authorization')
    server.requests.push({
      method,
      authorization,
      credentials: init?.credentials ?? null,
    })
    return answerSession(method, authorization)
  })
  return server
}

function wireSessionCookieExtension() {
  const extension = registeredExtensions.find(
    ({ name }) => name === 'Comfy.Cloud.SessionCookie',
  )
  assert.exists(extension)
  const scope = effectScope()
  scope.run(() => {
    const { onUserResolved, onTokenRefreshed, onUserLogout } = useCurrentUser()
    onUserResolved(
      (user) =>
        void extension.onAuthUserResolved?.(user, fromPartial<ComfyApp>({})),
    )
    onTokenRefreshed(() => void extension.onAuthTokenRefreshed?.())
    onUserLogout(() => void extension.onAuthUserLogout?.())
  })
  return scope
}

const methodsOf = (requests: SessionRequest[]) =>
  requests.map(({ method }) => method)

describe('cloud app on the shared web session', () => {
  let hooks: ReturnType<typeof effectScope> | undefined

  beforeEach(() => {
    resetStorageAvailable()
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    hooks?.stop()
    hooks = undefined
  })

  it('creates the session once per interactive sign-in, never on refresh, and deletes it on sign-out', async () => {
    const server = installServer('none')
    await refreshRemoteConfig({ useAuth: false })

    await useAuthStore().login('user-a@example.com', 'password')
    hooks = wireSessionCookieExtension()
    await vi.waitFor(() =>
      expect(methodsOf(server.requests)).toEqual(['POST', 'GET', 'GET']),
    )
    expect(server.requests[0]).toEqual({
      method: 'POST',
      authorization: 'Bearer firebase-id-token',
      credentials: 'include',
    })
    server.requests.length = 0

    identity.refreshIdToken()
    identity.refreshIdToken()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(server.requests).toEqual([])

    await useAuthStore().logout()
    expect(server.requests).toEqual([
      { method: 'DELETE', authorization: null, credentials: 'include' },
    ])
    server.requests.length = 0

    await useAuthStore().login('user-a@example.com', 'password')
    await vi.waitFor(() =>
      expect(methodsOf(server.requests)).toEqual(['POST', 'GET']),
    )
  })

  it('completes sign-out and reports a failed session-cookie delete', async () => {
    const server = installServer({ userId: 'user-a' })
    server.deleteStatus = 503
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()

    await expect(useCloudWebSessionStore().signOut()).resolves.toBeUndefined()

    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'auth',
      errorType: 'auth_session_cookie_delete_failed',
      level: 'error',
      tags: { failure_code: 'SESSION_UNAVAILABLE', outcome: 'degraded' },
    })
  })

  it.for([
    { session: 'none', requiresSso: false },
    { session: 'sso_required', requiresSso: true },
  ] satisfies { session: ServerSession; requiresSso: boolean }[])(
    'an interactive sign-in answered $session tells the login page requiresSso=$requiresSso',
    async ({ session, requiresSso }) => {
      installServer(session)
      await refreshRemoteConfig({ useAuth: false })

      await useAuthStore().login('user-a@example.com', 'password')

      expect(await useSessionCookie().sessionRequiresSso()).toBe(requiresSso)
    },
  )

  it.for([
    {
      name: '200 for the remembered user signs in as is',
      session: { userId: 'user-a' },
      requests: ['GET'],
      signsOutLocally: false,
      outcome: 'signed_in',
    },
    {
      name: '200 for another user signs the remembered login out',
      session: { userId: 'user-b' },
      requests: ['GET'],
      signsOutLocally: true,
      outcome: 'signed_in',
    },
    {
      name: '401 session_revoked signs out and never restores',
      session: 'revoked',
      requests: ['GET'],
      signsOutLocally: true,
      outcome: 'revoked',
    },
    {
      name: '401 no_session restores once from the remembered login',
      session: 'none',
      requests: ['GET', 'POST', 'GET'],
      signsOutLocally: false,
      outcome: 'restored',
    },
  ] satisfies {
    name: string
    session: ServerSession
    requests: string[]
    signsOutLocally: boolean
    outcome: string
  }[])(
    'boot: $name',
    async ({ session, requests, signsOutLocally, outcome }) => {
      const server = installServer(session)
      await refreshRemoteConfig({ useAuth: false })
      identity.signIn(USER_A)

      await useSessionCookie().ensureSessionCookie()

      expect(methodsOf(server.requests)).toEqual(requests)
      expect(firebaseSignOut).toHaveBeenCalledTimes(signsOutLocally ? 1 : 0)
      expect(
        useTelemetry()?.trackWebSessionEvent,
      ).toHaveBeenCalledExactlyOnceWith({
        name: 'session_bootstrap',
        properties: { outcome, origin: location.origin },
      })
    },
  )

  it('reports a session revoked under a signed-in tab as signed out remotely', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()

    server.session = 'revoked'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

    expect(useTelemetry()?.trackWebSessionEvent).toHaveBeenLastCalledWith({
      name: 'session_signed_out_remotely',
      properties: { origin: location.origin },
    })
    expect(isStorageAvailable()).toBe(false)
  })

  it('reports and reopens workflow storage when local sign-out after revocation fails', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()
    vi.mocked(firebaseSignOut).mockRejectedValue(new Error('offline'))

    server.session = 'revoked'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

    expect(firebaseSignOut).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(isStorageAvailable()).toBe(true))
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'auth',
      errorType: 'failure_signing_out_revoked_web_session_locally',
      level: 'error',
      tags: { outcome: 'degraded' },
    })
  })

  it('leaves workflow storage open when a signed-in restore is refused', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()

    server.session = 'sso_required'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

    expect(useCloudWebSessionStore().state).toMatchObject({
      phase: 'signed_out',
      outcome: 'restore_failed',
    })
    expect(firebaseSignOut).not.toHaveBeenCalled()
    expect(isStorageAvailable()).toBe(true)
  })

  it.for([
    { name: 'ok revokes every session', status: 200, result: { status: 'ok' } },
    {
      name: 'a server failure is returned, not thrown',
      status: 503,
      result: { status: 'error', code: 'SESSION_UNAVAILABLE' },
    },
  ])('revoke-all: $name', async ({ status, result }) => {
    const server = installServer({ userId: 'user-a' })
    server.revokeAllStatus = status
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()
    const webSession = useCloudWebSessionStore()

    expect(await webSession.revokeAllSessions()).toMatchObject(result)
    expect(server.revokeAllRequests).toEqual([cookieRevokeAll])
  })

  it('revoke-all works on a session-only tab with no Firebase login', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    await useSessionCookie().ensureSessionCookie()
    const webSession = useCloudWebSessionStore()
    expect(webSession.state.phase).toBe('signed_in')

    expect(await webSession.revokeAllSessions()).toEqual({ status: 'ok' })
    expect(server.revokeAllRequests).toEqual([cookieRevokeAll])
  })

  it('honours an employee ?ff= override on a session-only tab until sign-out', async () => {
    onTestFinished(() => {
      window.history.replaceState({}, '', '/')
      sessionStorage.removeItem('Comfy.FeatureFlagOverride')
    })
    window.history.replaceState({}, '', '/?ff=onboarding_tour_enabled')
    installServer({ userId: 'user-a', email: 'dev@comfy.org' })
    await refreshRemoteConfig({ useAuth: false })
    await useSessionCookie().ensureSessionCookie()
    const webSession = useCloudWebSessionStore()
    expect(webSession.state.phase).toBe('signed_in')
    expect(getSessionOverride('onboarding_tour_enabled')).toBe(true)

    await webSession.signOut()

    expect(getSessionOverride('onboarding_tour_enabled')).toBeUndefined()
  })

  it('resets the tab and tells the user when another account takes the session', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()
    sessionStorage.setItem(WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE, 'ws-team')
    firebaseSignOut.mockResolvedValue()

    server.session = { userId: 'user-b' }
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

    expect(firebaseSignOut).toHaveBeenCalledOnce()
    expect(isStorageAvailable()).toBe(false)
    expect(api.resetSocket).toHaveBeenCalledOnce()
    expect(
      sessionStorage.getItem(WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE),
    ).toBeNull()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'info',
        description: expect.stringContaining('user-b@example.com'),
      }),
    ])
  })
})

interface ApiRequest {
  method: string
  path: string
  headers: Record<string, string>
  credentials: RequestCredentials | null
}

function recordApiRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): ApiRequest {
  return {
    method: (init?.method ?? 'GET').toUpperCase(),
    path: new URL(String(input), location.href).pathname,
    headers: Object.fromEntries(
      [...new Headers(init?.headers).entries()].map(([name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    ),
    credentials: init?.credentials ?? null,
  }
}

function currentWorkspaceResponse(workspaceId: string | undefined): Response {
  if (workspaceId === 'ws-gone') {
    return jsonResponse({ code: 'workspace_access_denied', message: 'no' }, 403)
  }
  const isTeam = workspaceId === 'ws-team'
  const isSharedPersonal = workspaceId === 'ws-shared-personal'
  return jsonResponse({
    id: workspaceId ?? 'ws-personal',
    name: isTeam ? 'Team' : 'Personal',
    type: isTeam ? 'team' : 'personal',
    role: isSharedPersonal ? 'member' : 'owner',
    auth_method: 'web_session',
    permissions: ['owner:*'],
  })
}

function mintBodyWorkspace(body: unknown): string {
  const parsed: unknown = typeof body === 'string' ? JSON.parse(body) : {}
  const workspaceId =
    typeof parsed === 'object' && parsed !== null && 'workspace_id' in parsed
      ? parsed.workspace_id
      : undefined
  return typeof workspaceId === 'string' ? workspaceId : 'personal'
}

interface BillingScope {
  userId: string
  workspaceId: string
}

function capabilitiesResponse({
  userId,
  workspaceId,
}: BillingScope): BillingCapabilitiesResponse {
  return {
    auto_top_up_enabled: false,
    billing_web_checkout_ui: 'full_page',
    resolved_for: { user_id: userId, workspace_id: workspaceId },
    capabilities: {
      can_subscribe_self_serve: true,
      can_top_up: true,
      can_cancel: true,
      can_reactivate: false,
      can_revert_scheduled_change: false,
      can_change_seats: false,
      can_invite_members: false,
      can_manage_members: false,
      can_delete_workspace: false,
      can_leave_workspace: false,
      can_manage_billing: false,
      can_manage_partner_node_access: false,
      can_view_pending_invites: false,
      can_view_team_usage: false,
      can_view_workspace_usage: false,
      can_view_unallocated_usage: false,
      can_edit_workspace: false,
      can_manage_auto_top_up: false,
      can_view_auto_top_up: false,
      can_view_auto_top_up_member_notice: false,
      can_manage_subscription: false,
      can_open_plans: false,
      can_run_workflows: false,
      can_set_budgets: false,
      can_set_hard_caps: false,
      can_upgrade: false,
      can_downgrade_to_personal: false,
    },
    rollout_defaults_applied: {
      can_downgrade_to_personal: false,
      can_subscribe_self_serve: false,
      can_top_up: false,
    },
    revision: 1,
    expires_at: new Date(Date.now() + TEN_MINUTES_MS).toISOString(),
  }
}

function billingAnswer(path: string, scope: BillingScope): unknown {
  switch (path) {
    case '/api/billing/status':
      return {
        billing_rail: 'stripe',
        ended_at: null,
        has_funds: true,
        is_active: true,
        max_seats: 1,
        next_charge: null,
        occupied_seats: 1,
        scheduled_change: null,
        team_credit_stop: null,
      } satisfies BillingStatusResponse
    case '/api/billing/balance':
      return {
        amount_micros: 12_500_000,
        currency: 'USD',
      } satisfies BillingBalanceResponse
    case '/api/billing/capabilities':
      return capabilitiesResponse(scope)
    case '/api/billing/topup':
      return {
        amount_cents: 1000,
        billing_op_id: 'op-1',
        status: 'completed',
        topup_id: 'topup-1',
      } satisfies CreateTopupResponse
    case '/api/billing/ops/op-1':
      return {
        id: 'op-1',
        status: 'succeeded',
        started_at: new Date(Date.now()).toISOString(),
      } satisfies BillingOpStatusResponse
    default:
      return {}
  }
}

function installIngest(features: Record<string, boolean> = {}) {
  const ingest = {
    userId: 'user-a',
    csrfToken: 'csrf-1',
    sessionDown: false,
    sessionMissing: false,
    refusals: [] as string[],
    mintRefusal: undefined as (() => Response) | undefined,
    mintGate: undefined as Promise<void> | undefined,
    heldMints: 0,
    holdMint() {
      let release = () => {}
      ingest.mintGate = new Promise<void>((resolve) => {
        release = resolve
      })
      return release
    },
    mints: 0,
    mintedFor: [] as string[],
    requests: [] as ApiRequest[],
    currentWorkspaceDown: undefined as (() => Response) | undefined,
    billingUnauthorized: 0,
    customerMissing: false,
    capabilitiesDown: false,
    hasPersonalWorkspace: undefined as boolean | undefined,
  }

  const mint = (body: unknown): Response => {
    if (ingest.mintRefusal) return ingest.mintRefusal()
    ingest.mints += 1
    ingest.mintedFor.push(mintBodyWorkspace(body))
    return jsonResponse({
      token: `session-jwt-${ingest.mints}`,
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      user_id: 'uid-1',
      workspace: { id: 'ws-personal', name: 'Personal', type: 'personal' },
      role: 'owner',
      permissions: [],
    })
  }

  const billingWorkspace = (headers: Record<string, string>): string => {
    const minted = /^Bearer session-jwt-(\d+)$/.exec(headers.authorization)
    if (!minted) return headers['x-comfy-workspace-id'] ?? 'ws-personal'
    const workspace = ingest.mintedFor.at(Number(minted[1]) - 1) ?? 'personal'
    return workspace === 'personal' ? 'ws-personal' : workspace
  }

  const respondBilling = ({
    path,
    headers,
  }: ApiRequest): Response | undefined => {
    if (path === '/customers') {
      ingest.customerMissing = false
      return jsonResponse({ id: 'customer-1' }, 201)
    }
    if (path.startsWith('/customers/') && ingest.customerMissing) {
      return jsonResponse({ message: MISSING_CUSTOMER_MESSAGE }, 409)
    }
    if (!path.startsWith('/api/billing/')) return undefined
    if (ingest.billingUnauthorized > 0) {
      ingest.billingUnauthorized -= 1
      return jsonResponse({ code: 'unauthorized', message: 'expired' }, 401)
    }
    if (path === '/api/billing/capabilities' && ingest.capabilitiesDown) {
      return jsonResponse({ code: 'unavailable', message: 'down' }, 503)
    }
    return jsonResponse(
      billingAnswer(path, {
        userId: ingest.userId,
        workspaceId: billingWorkspace(headers),
      }),
    )
  }

  const answerSession = (method: string): Response => {
    if (ingest.sessionMissing) {
      return jsonResponse({ code: 'no_session', message: 'no_session' }, 401)
    }
    if (method === 'POST') return jsonResponse({ success: true })
    return ingest.sessionDown
      ? jsonResponse({ code: 'unavailable', message: 'down' }, 503)
      : jsonResponse({
          ...sessionBody(ingest.userId, {
            hasPersonalWorkspace: ingest.hasPersonalWorkspace,
          }),
          csrf_token: ingest.csrfToken,
        })
  }

  const respond = (request: ApiRequest, body: unknown): Response => {
    const { path, headers } = request
    if (path === '/api/auth/session') return answerSession(request.method)
    if (path === '/api/user' && request.credentials === 'omit') {
      return jsonResponse({ id: 'user-a', status: 'active' })
    }
    if (path === '/api/auth/token') return mint(body)
    if (path === '/api/workspaces/current') {
      if (ingest.currentWorkspaceDown) return ingest.currentWorkspaceDown()
      return currentWorkspaceResponse(headers['x-comfy-workspace-id'])
    }
    if (path === '/api/workspaces') return jsonResponse(WORKSPACE_LIST)
    if (path.startsWith('/api/global-settings')) {
      return jsonResponse(STORED_CONSENT)
    }
    const code = ingest.refusals.shift()
    if (code) return jsonResponse({ code, message: code }, 403)
    return respondBilling(request) ?? jsonResponse({})
  }

  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const request = recordApiRequest(input, init)
    if (request.path === '/api/features') return jsonResponse(features)
    ingest.requests.push(request)
    if (request.path === '/api/auth/token' && ingest.mintGate) {
      ingest.heldMints += 1
      await ingest.mintGate
    }
    return respond(request, init?.body)
  })
  return ingest
}

async function bootOnSession(features: Record<string, boolean> = {}) {
  const ingest = installIngest(features)
  await refreshRemoteConfig({ useAuth: false })
  useAuthStore()
  identity.signIn(USER_A)
  await useSessionCookie().ensureSessionCookie()
  ingest.requests.length = 0
  return ingest
}

const postPrompt = () =>
  api.fetchApi('/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })

const sessionRequest = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
): ApiRequest => ({
  method,
  path,
  headers: { 'x-comfy-client': COMFY_CLIENT, ...headers },
  credentials: 'same-origin',
})

const LISTED = {
  role: 'owner',
  created_at: '2026-01-01T00:00:00Z',
  joined_at: '2026-01-01T00:00:00Z',
} as const

const WORKSPACE_LIST = {
  workspaces: [
    { ...LISTED, id: 'ws-personal', name: 'Personal', type: 'personal' },
    { ...LISTED, id: 'ws-team', name: 'Team', type: 'team' },
  ],
}

const STORED_CONSENT = {
  key: AGENT_CONSENT_SETTING_ID,
  value: true,
  updated_at: '2026-01-01T00:00:00Z',
}

const PROMPT_HEADERS = { 'comfy-user': '', 'content-type': 'application/json' }

describe('cloud API requests on the shared web session', () => {
  beforeEach(() => {
    identity.reset()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('sends the session headers instead of a token, and a workspace switch changes only the header', async () => {
    const ingest = await bootOnSession()
    const workspaceAuth = useWorkspaceAuthStore()
    localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, 'ws-team')
    vi.spyOn(workspaceApi, 'list').mockResolvedValue({
      workspaces: [
        { ...LISTED, id: 'ws-personal', name: 'Personal', type: 'personal' },
        { ...LISTED, id: 'ws-team', name: 'Team', type: 'team' },
      ],
      can_create_workspace: true,
      max_owned_workspaces: 10,
    })

    await useTeamWorkspaceStore().initialize()
    await api.fetchApi('/queue')
    await postPrompt()
    expect(await useAuthStore().getAuthHeader()).toEqual({
      Authorization: 'Bearer firebase-id-token',
    })
    await workspaceAuth.switchWorkspace('ws-personal')
    await api.fetchApi('/queue')

    const team = { 'x-comfy-workspace-id': 'ws-team' }
    expect(ingest.requests).toEqual([
      sessionRequest('GET', '/api/workspaces/current', team),
      sessionRequest('GET', '/api/queue', { ...team, 'comfy-user': '' }),
      sessionRequest('POST', '/api/prompt', {
        ...team,
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
      sessionRequest('GET', '/api/workspaces/current', {
        'x-comfy-workspace-id': 'ws-personal',
      }),
      sessionRequest('GET', '/api/queue', {
        'x-comfy-workspace-id': 'ws-personal',
        'comfy-user': '',
      }),
    ])
    expect(workspaceAuth.currentWorkspace).toEqual({
      id: 'ws-personal',
      name: 'Personal',
      type: 'personal',
      role: 'owner',
    })
  })

  it.for([
    {
      name: 'the same user is re-read once and retried once with the fresh token',
      sessionUser: 'user-a',
      sessionDown: false,
      status: 200,
      tokens: ['csrf-1', 'session', 'csrf-2', 'csrf-2'],
    },
    {
      name: 'a changed user abandons the request and the tab follows the new account',
      sessionUser: 'user-b',
      sessionDown: false,
      status: 403,
      tokens: ['csrf-1', 'session', 'csrf-2'],
    },
    {
      name: 'a failed re-read abandons the request',
      sessionUser: 'user-a',
      sessionDown: true,
      status: 403,
      tokens: ['csrf-1', 'session', 'csrf-1'],
    },
  ])(
    'csrf_invalid: $name',
    async ({ sessionUser, sessionDown, status, tokens }) => {
      const ingest = await bootOnSession()
      ingest.refusals.push('csrf_invalid')
      ingest.userId = sessionUser
      ingest.sessionDown = sessionDown
      ingest.csrfToken = 'csrf-2'

      const response = await postPrompt()
      const signedInAfterRefusal = useCloudWebSessionStore().signedInUser?.id
      await postPrompt()

      expect(response.status).toBe(status)
      expect(signedInAfterRefusal).toBe(sessionUser)
      expect(
        ingest.requests
          .filter(
            ({ path }) =>
              path === '/api/auth/session' || path === '/api/prompt',
          )
          .map(({ path, headers }) =>
            path === '/api/auth/session' ? 'session' : headers['x-csrf-token'],
          ),
      ).toEqual(tokens)
    },
  )

  it("names a member's Team-plan workspace on requests even when its type is personal", async () => {
    const ingest = await bootOnSession()
    const workspaceAuth = useWorkspaceAuthStore()
    await workspaceAuth.switchWorkspace('ws-shared-personal')
    ingest.requests.length = 0

    await postPrompt()

    expect(workspaceAuth.currentWorkspace).toMatchObject({
      id: 'ws-shared-personal',
      type: 'personal',
      role: 'member',
    })
    expect(ingest.requests).toEqual([
      sessionRequest('POST', '/api/prompt', {
        'x-comfy-workspace-id': 'ws-shared-personal',
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
    ])
  })

  it('workspace_access_denied drops the selection, is never replayed, and never falls back to Personal while the reload is held', async () => {
    const ingest = await bootOnSession()
    vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    const workspaceAuth = useWorkspaceAuthStore()
    await workspaceAuth.switchWorkspace('ws-team')
    ingest.requests.length = 0
    ingest.refusals.push('workspace_access_denied')

    const response = await postPrompt()
    await postPrompt()

    expect(response.status).toBe(403)
    expect(workspaceAuth.currentWorkspace).toBeNull()
    expect(ingest.requests).toEqual([
      sessionRequest('POST', '/api/prompt', {
        'x-comfy-workspace-id': 'ws-team',
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
      sessionRequest('POST', '/api/prompt', {
        'x-comfy-workspace-id': 'ws-team',
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
    ])
  })

  it.for([
    { ssoEnabled: true, shown: true },
    { ssoEnabled: false, shown: false },
  ])(
    'sso_required is returned as is; the SSO screen shows: $shown (sso_enabled $ssoEnabled)',
    async ({ ssoEnabled, shown }) => {
      const ingest = await bootOnSession({ sso_enabled: ssoEnabled })
      ingest.refusals.push('sso_required')

      const response = await postPrompt()
      await vi.dynamicImportSettled()

      expect(response.status).toBe(403)
      expect(ingest.requests).toHaveLength(1)
      const dialog = useDialogStore().dialogStack.find(
        ({ key }) => key === SSO_REQUIRED_DIALOG_KEY,
      )
      expect(dialog?.contentProps).toEqual(
        shown ? { email: 'user-a@example.com' } : undefined,
      )
    },
  )

  it('reports a request sent on the session as authenticated', async () => {
    await bootOnSession()
    const onAuthHeader = vi.fn()

    await api.fetchApi('/queue', { onAuthHeader })

    expect(onAuthHeader).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('gives an extension sending its own requests the session headers fetchApi sends', async () => {
    const ingest = await bootOnSession()
    const authStore = await api.getAuthStore()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')
    await postPrompt()
    const {
      'comfy-user': _,
      'content-type': __,
      ...sent
    } = ingest.requests.at(-1)!.headers
    const lowercased = (headers: Record<string, string> | null | undefined) =>
      Object.fromEntries(
        Object.entries(headers ?? {}).map(([name, value]) => [
          name.toLowerCase(),
          value,
        ]),
      )

    expect(sent).toEqual({
      'x-comfy-client': COMFY_CLIENT,
      'x-comfy-workspace-id': 'ws-team',
      'x-csrf-token': 'csrf-1',
    })
    expect(lowercased(await authStore?.getAuthHeader())).toEqual(sent)
    expect(
      lowercased(await api.getRequestAuthHeaders({ method: 'POST' })),
    ).toEqual(sent)
    expect(
      lowercased(await api.getRequestAuthHeaders({ method: 'GET' })),
    ).toEqual({
      'x-comfy-client': COMFY_CLIENT,
      'x-comfy-workspace-id': 'ws-team',
    })
  })

  it('refuses a switch into a workspace the session cannot enter', async () => {
    await bootOnSession()
    const workspaceAuth = useWorkspaceAuthStore()

    await expect(
      workspaceAuth.switchWorkspace('ws-gone'),
    ).rejects.toMatchObject({
      message: 'Workspace switch refused with 403',
      code: 'ACCESS_DENIED',
    })
    expect(workspaceAuth.currentWorkspace).toBeNull()
  })

  it.for([
    {
      name: 'an origin refusal',
      body: { code: 'origin_not_allowed', message: 'origin refused' },
      expected: 'SESSION_REQUEST_REFUSED',
    },
    {
      name: 'a cross-site refusal',
      body: { code: 'cross_site_request', message: 'cross-site request' },
      expected: 'SESSION_REQUEST_REFUSED',
    },
    {
      name: 'an unclassified refusal',
      body: {},
      expected: 'SESSION_REQUEST_REFUSED',
    },
    {
      name: 'an SSO requirement',
      body: { code: 'sso_required', message: 'use SSO' },
      expected: 'SSO_REQUIRED',
    },
  ])(
    'keeps $name distinct from a workspace denial',
    async ({ body, expected }) => {
      const ingest = await bootOnSession()
      ingest.currentWorkspaceDown = () => jsonResponse(body, 403)

      await expect(
        useWorkspaceAuthStore().switchWorkspace('ws-team'),
      ).rejects.toMatchObject({
        code: expected,
      })
    },
  )

  it.for([
    { selection: 'requested workspace', suppressSsoPrompt: false, shown: true },
    { selection: 'fallback workspace', suppressSsoPrompt: true, shown: false },
  ])(
    'handles SSO for a $selection on the web session',
    async ({ suppressSsoPrompt, shown }) => {
      const ingest = await bootOnSession({ sso_enabled: true })
      ingest.currentWorkspaceDown = () =>
        jsonResponse({ code: 'sso_required', message: 'use SSO' }, 403)

      await expect(
        useWorkspaceAuthStore().switchWorkspace('ws-team', {
          suppressSsoPrompt,
        }),
      ).rejects.toMatchObject({ code: 'SSO_REQUIRED' })
      await vi.dynamicImportSettled()

      expect(useDialogStore().isDialogOpen(SSO_REQUIRED_DIALOG_KEY)).toBe(shown)
    },
  )

  it.for([
    {
      name: 'a 503',
      down: () => jsonResponse({ code: 'internal', message: 'down' }, 503),
    },
    {
      name: 'a network failure',
      down: () => {
        throw new TypeError('Failed to fetch')
      },
    },
  ])(
    're-entering the current workspace keeps it through $name',
    async ({ down }) => {
      const ingest = await bootOnSession()
      const workspaceAuth = useWorkspaceAuthStore()
      await workspaceAuth.switchWorkspace('ws-team')
      ingest.currentWorkspaceDown = down

      await expect(workspaceAuth.switchWorkspace('ws-team')).rejects.toThrow()
      ingest.requests.length = 0
      await api.fetchApi('/queue')

      expect(workspaceAuth.currentWorkspace?.id).toBe('ws-team')
      expect(ingest.requests).toEqual([
        sessionRequest('GET', '/api/queue', {
          'x-comfy-workspace-id': 'ws-team',
          'comfy-user': '',
        }),
      ])
    },
  )
})

describe('workspace API and global settings on the shared web session', () => {
  beforeEach(() => {
    identity.reset()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it.for<{ workspace: string; headers: Record<string, string> }>([
    { workspace: 'ws-team', headers: { 'x-comfy-workspace-id': 'ws-team' } },
    {
      workspace: 'ws-personal',
      headers: { 'x-comfy-workspace-id': 'ws-personal' },
    },
  ])(
    'reads billing status in $workspace on the session cookie',
    async ({ workspace, headers }) => {
      const ingest = await bootOnSession()
      localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, workspace)
      await useTeamWorkspaceStore().initialize()
      ingest.requests.length = 0

      await billingApi.getBillingStatus()

      expect(ingest.requests).toEqual([
        sessionRequest('GET', '/api/billing/status', {
          accept: 'application/json, text/plain, */*',
          'content-type': 'application/json',
          ...headers,
        }),
      ])
    },
  )

  it('never mints a workspace token or re-reads the workspace after initializing', async () => {
    const ingest = await bootOnSession()
    localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, 'ws-team')

    await useTeamWorkspaceStore().initialize()
    await billingApi.getBillingStatus()
    await billingApi.getBillingStatus()

    expect(ingest.requests.map(({ path }) => path)).toEqual([
      '/api/workspaces',
      '/api/workspaces/current',
      '/api/billing/status',
      '/api/billing/status',
    ])
  })

  it('does not replay a top-up after a refusal', async () => {
    const ingest = await bootOnSession()
    ingest.refusals.push('csrf_invalid')
    ingest.csrfToken = 'csrf-2'
    const scope = new AbortController()
    const respond = vi.mocked(fetch).getMockImplementation()
    assert.exists(respond)
    vi.mocked(fetch).mockImplementationOnce(async (input, init) => {
      const reply = await respond(input, init)
      scope.abort()
      return reply
    })
    await expect(
      billingApi.createTopup(500, 'purchase-key', scope.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(
      ingest.requests.filter(({ path }) => path === '/api/billing/topup'),
    ).toHaveLength(1)
  })

  it('retries a write once on csrf_invalid with the fresh token', async () => {
    const ingest = await bootOnSession()
    ingest.refusals.push('csrf_invalid')
    ingest.csrfToken = 'csrf-2'

    await billingApi.createTopup(500)

    expect(
      ingest.requests.map(({ path, headers }) =>
        path === '/api/auth/session' ? 'session' : headers['x-csrf-token'],
      ),
    ).toEqual(['csrf-1', 'session', 'csrf-2'])
    expect(ingest.requests.map(({ path }) => path)).toEqual([
      '/api/billing/topup',
      '/api/auth/session',
      '/api/billing/topup',
    ])
  })

  it('maps an error status to the same WorkspaceApiError', async () => {
    const ingest = await bootOnSession()
    ingest.refusals.push('plan_required')

    await expect(billingApi.getBillingStatus()).rejects.toMatchObject({
      name: 'WorkspaceApiError',
      status: 403,
      code: 'plan_required',
      message: 'plan_required',
    })
  })

  it('maps a 403 no_workspace_access on the session to NoWorkspaceAccessError', async () => {
    const ingest = await bootOnSession()
    ingest.refusals.push('no_workspace_access')

    await expect(billingApi.getBillingStatus()).rejects.toBeInstanceOf(
      NoWorkspaceAccessError,
    )
  })

  it('returns no workspace auth header and sends nothing', async () => {
    const ingest = await bootOnSession()
    localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, 'ws-team')
    await useTeamWorkspaceStore().initialize()
    ingest.requests.length = 0

    expect(await useAuthStore().getWorkspaceAuthHeader()).toBeNull()
    expect(ingest.requests).toEqual([])
  })

  it('reads and writes a global setting on the session', async () => {
    const ingest = await bootOnSession()
    localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, 'ws-team')
    await useTeamWorkspaceStore().initialize()
    ingest.requests.length = 0
    const send = await webSessionSend()
    assert.exists(send)

    await getGlobalSetting(AGENT_CONSENT_SETTING_ID, send)
    await setGlobalSetting({ key: AGENT_CONSENT_SETTING_ID, value: true }, send)

    const team = { 'x-comfy-workspace-id': 'ws-team' }
    expect(ingest.requests).toEqual([
      sessionRequest(
        'GET',
        `/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
        team,
      ),
      sessionRequest('POST', '/api/global-settings', {
        ...team,
        'content-type': 'application/json',
        'x-csrf-token': 'csrf-1',
      }),
    ])
  })
})

class FakeSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static created: FakeSocket[] = []
  readyState = FakeSocket.CONNECTING
  binaryType = 'blob'
  readonly path: string
  constructor(url: string | URL) {
    super()
    const parsed = new URL(String(url))
    this.path = parsed.pathname + parsed.search
    FakeSocket.created.push(this)
  }
  send() {}
  close() {
    this.readyState = FakeSocket.CLOSED
  }
  closeFromServer() {
    this.close()
    this.dispatchEvent(new Event('close'))
  }
}

const MEDIA_ITEM = {
  filename: 'output.png',
  subfolder: '',
  type: 'output',
  nodeId: '1',
  mediaType: 'images',
} as const

describe('live updates and media on the shared web session', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    FakeSocket.created = []
    vi.stubGlobal('WebSocket', FakeSocket)
    window.name = ''
  })

  afterEach(() => {
    localStorage.clear()
  })

  async function bootWithSocket() {
    const ingest = await bootOnSession()
    await api.init()
    return ingest
  }

  async function bootHiddenSocket(rememberedLogin = true) {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    identity.resolve(rememberedLogin ? USER_A : null)
    await useSessionCookie().ensureSessionCookie()
    await api.resetSocket()
    server.requests.length = 0
    return server
  }

  async function refuseSocketFor(delayMs: number) {
    const socket = FakeSocket.created.at(-1)
    assert.exists(socket)
    const attempts = FakeSocket.created.length
    socket.closeFromServer()
    await vi.advanceTimersByTimeAsync(delayMs - 1)
    expect(FakeSocket.created).toHaveLength(attempts)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeSocket.created).toHaveLength(attempts + 1)
  }

  it('backs off refused hidden-tab connections to one attempt per minute, resetting after an open', async () => {
    await bootHiddenSocket()

    await refuseSocketFor(1_000)
    await refuseSocketFor(2_000)
    await refuseSocketFor(4_000)
    await refuseSocketFor(8_000)
    await refuseSocketFor(16_000)
    await refuseSocketFor(32_000)
    await refuseSocketFor(60_000)
    await refuseSocketFor(60_000)

    FakeSocket.created.at(-1)?.dispatchEvent(new Event('open'))
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5)
    await refuseSocketFor(750)
    await refuseSocketFor(1_000)
  })

  it('renews an expired cookie before retrying a hidden tab and resumes live progress', async () => {
    const server = await bootHiddenSocket()
    server.session = 'none'
    const progress = vi.fn()
    api.addEventListener('progress', progress)
    onTestFinished(() => api.removeEventListener('progress', progress))

    await refuseSocketFor(1_000)

    expect(methodsOf(server.requests)).toEqual(['GET', 'POST', 'GET'])
    expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-a')
    const recovered = FakeSocket.created.at(-1)
    assert.exists(recovered)
    expect(recovered.path).toBe('/ws')
    recovered.dispatchEvent(new Event('open'))
    recovered.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'progress', data: { value: 1, max: 2 } }),
      }),
    )
    expect(progress).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { value: 1, max: 2 } }),
    )
  })

  it.for([
    {
      name: 'missing cookie and Firebase login',
      remembered: false,
      session: 'none',
    },
    { name: 'revoked session', remembered: true, session: 'revoked' },
  ] satisfies { name: string; remembered: boolean; session: ServerSession }[])(
    'stops socket retries and reports sign-out for $name even while hidden',
    async ({ remembered, session }) => {
      const server = await bootHiddenSocket(remembered)
      const signedOut = vi.fn()
      useCloudWebSessionStore().onSignedOutElsewhere(signedOut)
      server.session = session
      const attempts = FakeSocket.created.length
      FakeSocket.created.at(-1)?.closeFromServer()

      await vi.advanceTimersByTimeAsync(60_000)

      expect(FakeSocket.created).toHaveLength(attempts)
      expect(api.socket).toBeNull()
      expect(useCloudWebSessionStore().state.phase).toBe('signed_out')
      expect(signedOut).toHaveBeenCalledOnce()
      expect(methodsOf(server.requests)).toEqual(['GET'])
    },
  )

  it('backs off through an outage without signing out and can then renew the session', async () => {
    const server = await bootHiddenSocket()
    server.session = 'network'

    await refuseSocketFor(1_000)
    await refuseSocketFor(2_000)
    expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-a')
    expect(firebaseSignOut).not.toHaveBeenCalled()

    server.session = 'none'
    server.requests.length = 0
    await refuseSocketFor(4_000)

    expect(methodsOf(server.requests)).toEqual(['GET', 'POST', 'GET'])
    expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-a')
  })

  it.for<{
    name: string
    stall: (signal: AbortSignal | undefined) => Promise<Response>
  }>([
    {
      name: 'before headers',
      stall: (signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        }),
    },
    {
      name: 'while reading the body',
      stall: async (signal) =>
        new Response(
          new ReadableStream({
            start(body) {
              body.enqueue(new TextEncoder().encode('{"user":'))
              signal?.addEventListener('abort', () => {
                body.error(new DOMException('aborted', 'AbortError'))
              })
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    },
  ])(
    'resumes live progress after a session read stalls $name, without signing out',
    async ({ stall }) => {
      await bootHiddenSocket()
      vi.mocked(fetch).mockImplementationOnce((_input, init) =>
        stall(init?.signal ?? undefined),
      )
      const progress = vi.fn()
      api.addEventListener('progress', progress)
      onTestFinished(() => api.removeEventListener('progress', progress))
      const attempts = FakeSocket.created.length

      FakeSocket.created.at(-1)?.closeFromServer()
      await vi.advanceTimersByTimeAsync(20_000)

      expect(FakeSocket.created).toHaveLength(attempts + 1)
      const recovered = FakeSocket.created.at(-1)
      assert.exists(recovered)
      expect(api.socket).toBe(recovered)
      recovered.dispatchEvent(new Event('open'))
      recovered.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            type: 'progress',
            data: { value: 1, max: 2 },
          }),
        }),
      )
      expect(progress).toHaveBeenCalledWith(
        expect.objectContaining({ detail: { value: 1, max: 2 } }),
      )
      expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-a')
      expect(firebaseSignOut).not.toHaveBeenCalled()
    },
  )

  it('waits for a pending session read and does not reopen a replaced socket', async () => {
    await bootHiddenSocket()
    let resolveSession: (response: Response) => void = () => {}
    const pending = new Promise<Response>((resolve) => {
      resolveSession = resolve
    })
    vi.mocked(fetch).mockImplementationOnce(() => pending)
    const attempts = FakeSocket.created.length
    FakeSocket.created.at(-1)?.closeFromServer()

    await vi.advanceTimersByTimeAsync(5_000)
    expect(FakeSocket.created).toHaveLength(attempts)

    await api.resetSocket()
    const replacement = api.socket
    resolveSession(jsonResponse(sessionBody('user-a')))
    await vi.advanceTimersByTimeAsync(60_000)

    expect(api.socket).toBe(replacement)
    expect(FakeSocket.created).toHaveLength(attempts + 1)
  })

  it('does not start queue polling when a session socket fails to open', async () => {
    await bootHiddenSocket()
    vi.mocked(fetch).mockClear()
    const socket = FakeSocket.created.at(-1)
    assert.exists(socket)

    socket.dispatchEvent(new Event('error'))
    socket.closeFromServer()
    await vi.advanceTimersByTimeAsync(5_000)

    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(
          ([input]) => new URL(String(input), location.href).pathname,
        ),
    ).toEqual(['/api/auth/session'])
  })

  it('sends a hidden tab to login once when its failed socket finds no remaining sign-in', async ({
    router,
  }) => {
    const server = await bootHiddenSocket(false)
    await router.push('/cloud/login')
    await router.push('/user-select')
    expect(router.currentRoute.value.path).toBe('/user-select')
    const landings: string[] = []
    onTestFinished(
      router.afterEach((to) => {
        landings.push(to.path)
      }),
    )

    server.session = 'none'
    FakeSocket.created.at(-1)?.closeFromServer()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(landings).toEqual(['/cloud/login']), {
      timeout: 5_000,
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(landings).toEqual(['/cloud/login'])
    expect(api.socket).toBeNull()
  }, 10_000)

  it('keeps the socket off Personal once the team workspace is refused and the reload is held', async () => {
    const ingest = await bootWithSocket()
    vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    await useWorkspaceAuthStore().switchWorkspace('ws-team')
    await vi.waitFor(() =>
      expect(api.socket).toEqual(
        expect.objectContaining({ path: '/ws?workspace_id=ws-team' }),
      ),
    )
    const socketsBefore = FakeSocket.created.length
    ingest.refusals.push('workspace_access_denied')

    await postPrompt()
    await vi.advanceTimersByTimeAsync(0)

    expect(FakeSocket.created.slice(socketsBefore)).toEqual([])
  })

  it('keeps each workspace its own workflow drafts', async () => {
    await bootOnSession()
    const workspaceAuth = useWorkspaceAuthStore()

    await workspaceAuth.switchWorkspace('ws-team')
    expect(getWorkspaceId()).toBe('ws-team')

    await workspaceAuth.switchWorkspace('ws-personal')
    expect(getWorkspaceId()).toBe('personal')
  })

  it('opens the socket on the cookie and reconnects it into each workspace without minting a token', async () => {
    const ingest = await bootWithSocket()
    const workspaceAuth = useWorkspaceAuthStore()
    expect(FakeSocket.created.map(({ path }) => path)).toEqual(['/ws'])

    await workspaceAuth.switchWorkspace('ws-team')
    await vi.waitFor(() =>
      expect(api.socket).toEqual(
        expect.objectContaining({ path: '/ws?workspace_id=ws-team' }),
      ),
    )
    await workspaceAuth.switchWorkspace('ws-personal')
    await vi.waitFor(() =>
      expect(api.socket).toEqual(
        expect.objectContaining({ path: '/ws?workspace_id=ws-personal' }),
      ),
    )

    expect(api.socket).toBe(FakeSocket.created.at(-1))
    const replaced = FakeSocket.created.slice(0, -1)
    expect(replaced.map(({ readyState }) => readyState)).toEqual(
      replaced.map(() => FakeSocket.CLOSED),
    )
    expect(
      FakeSocket.created.filter(({ path }) => path.includes('token')),
    ).toEqual([])
    expect(ingest.requests.map(({ path }) => path)).not.toContain(
      '/api/auth/token',
    )
  })

  it.for([
    { workspace: 'ws-team', suffix: '&workspace_id=ws-team' },
    { workspace: 'ws-personal', suffix: '&workspace_id=ws-personal' },
  ])(
    'media URLs name the selected workspace ($workspace)',
    async ({ workspace, suffix }) => {
      await bootOnSession()
      await useWorkspaceAuthStore().switchWorkspace(workspace)

      expect([
        resultItemUrl(MEDIA_ITEM),
        resultItemVhsAdvancedPreviewUrl(MEDIA_ITEM),
        api.apiURL('/vhs/viewvideo?filename=a.mp4'),
        api.apiURL('/api/view?filename=a.png'),
        api.apiURL('/assets/asset-1/content?disposition=inline'),
        api.apiURL('/queue?view=1'),
      ]).toEqual([
        `/api/view?filename=output.png&type=output&subfolder=${suffix}`,
        `/api/viewvideo?filename=output.png&type=output&subfolder=${suffix}`,
        `/api/vhs/viewvideo?filename=a.mp4${suffix}`,
        `/api/view?filename=a.png${suffix}`,
        `/api/assets/asset-1/content?disposition=inline${suffix}`,
        '/api/queue?view=1',
      ])
    },
  )

  it('a media fetch names the team workspace in the header only', async () => {
    const ingest = await bootOnSession()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')
    ingest.requests.length = 0

    await api.fetchApi('/view?filename=a.png')

    const [url] = vi.mocked(fetch).mock.calls.at(-1) ?? []
    expect(String(url)).toBe('/api/view?filename=a.png')
    expect(ingest.requests).toEqual([
      sessionRequest('GET', '/api/view', {
        'x-comfy-workspace-id': 'ws-team',
        'comfy-user': '',
      }),
    ])
  })

  it('a server close while signed in reconnects on the session', async () => {
    await bootWithSocket()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')
    await vi.waitFor(() =>
      expect(api.socket).toEqual(
        expect.objectContaining({ path: '/ws?workspace_id=ws-team' }),
      ),
    )
    const closed = api.socket
    assert.instanceOf(closed, FakeSocket)

    closed.closeFromServer()
    await vi.advanceTimersByTimeAsync(5_000)

    await vi.waitFor(() => expect(api.socket).not.toBe(closed))
    expect(api.socket).toEqual(
      expect.objectContaining({ path: '/ws?workspace_id=ws-team' }),
    )
  })

  it('sign-out closes the socket and opens no other', async () => {
    await bootWithSocket()
    const sessionSocket = api.socket
    assert.instanceOf(sessionSocket, FakeSocket)

    await useAuthStore().logout()
    expect(sessionSocket.readyState).toBe(FakeSocket.CLOSED)

    sessionSocket.closeFromServer()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(FakeSocket.created).toEqual([sessionSocket])
    expect(api.socket).toBeNull()
  })
})

describe('comfy-api calls on the shared web session', () => {
  const mintRequests = (ingest: ReturnType<typeof installIngest>) =>
    ingest.requests.filter(({ path }) => path === '/api/auth/token')

  beforeEach(() => {
    identity.reset()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('a tab that arrived by session mints the personal token once and reuses it', async () => {
    const ingest = installIngest()
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    await useSessionCookie().ensureSessionCookie()

    const first = await webSessionResourceHeader()
    const second = await webSessionResourceHeader()

    expect([first, second]).toEqual([
      { Authorization: 'Bearer session-jwt-1' },
      { Authorization: 'Bearer session-jwt-1' },
    ])
    expect(mintRequests(ingest)).toEqual([
      {
        method: 'POST',
        path: '/api/auth/token',
        headers: {
          'content-type': 'application/json',
          'x-comfy-client': COMFY_CLIENT,
          'x-csrf-token': 'csrf-1',
        },
        credentials: 'include',
      },
    ])
  })

  it('mints the personal token even while a team workspace is selected', async () => {
    const ingest = await bootOnSession()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')

    await webSessionResourceHeader()

    const [mint] = mintRequests(ingest)
    expect(mint.headers).not.toHaveProperty('x-comfy-workspace-id')
  })

  it('mints nothing for pages that only call ingest', async () => {
    const ingest = await bootOnSession()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')

    await api.fetchApi('/queue')
    await postPrompt()

    expect(ingest.mints).toBe(0)
  })

  it('a revoked session rejects with SESSION_REVOKED', async () => {
    const ingest = await bootOnSession()
    ingest.mintRefusal = () =>
      jsonResponse({ code: 'session_revoked', message: 'revoked' }, 401)

    await expect(webSessionResourceHeader()).rejects.toMatchObject({
      failure: { code: 'SESSION_REVOKED' },
    })
  })

  it.for([
    {
      name: 'a revoked session',
      status: 401,
      serverCode: 'session_revoked',
      failure: 'SESSION_REVOKED',
      copy: 'Your session ended. Sign in again to continue.',
    },
    {
      name: 'an expired session',
      status: 401,
      serverCode: 'session_expired',
      failure: 'SESSION_EXPIRED',
      copy: 'Your session ended. Sign in again to continue.',
    },
    {
      name: 'no session',
      status: 401,
      failure: 'NO_SESSION',
      copy: 'Your session ended. Sign in again to continue.',
    },
    {
      name: 'a stale CSRF token',
      status: 403,
      serverCode: 'csrf_invalid',
      failure: 'CSRF_STALE',
      copy: 'Your request was refused. Reload the page and try again.',
    },
    {
      name: 'a denied workspace',
      status: 403,
      serverCode: 'workspace_access_denied',
      failure: 'WORKSPACE_ACCESS_DENIED',
      copy: "You don't have access to this workspace. Contact support if this keeps happening.",
    },
    {
      name: 'a missing workspace',
      status: 404,
      serverCode: 'NOT_FOUND',
      failure: 'WORKSPACE_ACCESS_DENIED',
      copy: "You don't have access to this workspace. Contact support if this keeps happening.",
    },
    {
      name: 'a refused request',
      status: 403,
      failure: 'SESSION_REQUEST_REFUSED',
      copy: 'Your request was refused. Reload the page and try again.',
    },
    {
      name: 'a server error',
      status: 500,
      failure: 'SESSION_UNAVAILABLE',
      copy: "We couldn't reach your account. Try again in a moment.",
    },
  ])(
    'a mint refused by $name rejects with the localized copy',
    async ({ status, serverCode, failure, copy }) => {
      const ingest = await bootOnSession()
      ingest.mintRefusal = () =>
        jsonResponse(
          serverCode ? { code: serverCode, message: 'refused' } : {},
          status,
        )

      const rejection = await webSessionResourceHeader().catch(
        (error: unknown) => error,
      )

      assert(rejection instanceof WebSessionTokenError)
      expect(rejection.failure.code).toBe(failure)
      expect(rejection.message).toBe(copy)
    },
  )

  it.for([
    {
      ssoEnabled: false,
      copy: 'Your request was refused. Reload the page and try again.',
      shown: false,
    },
    {
      ssoEnabled: true,
      copy: 'Your organization requires single sign-on. Continue with SSO to sign in.',
      shown: true,
    },
  ])(
    'a mint refused with sso_required is SSO_REQUIRED; the SSO screen shows: $shown (sso_enabled $ssoEnabled)',
    async ({ ssoEnabled, copy, shown }) => {
      const ingest = await bootOnSession({ sso_enabled: ssoEnabled })
      ingest.mintRefusal = () =>
        jsonResponse({ code: 'sso_required', message: 'use SSO' }, 403)

      const rejection = await webSessionResourceHeader().catch(
        (error: unknown) => error,
      )
      await vi.dynamicImportSettled()

      assert(rejection instanceof WebSessionTokenError)
      expect(rejection.failure.code).toBe('SSO_REQUIRED')
      expect(rejection.message).toBe(copy)
      expect(useDialogStore().isDialogOpen(SSO_REQUIRED_DIALOG_KEY)).toBe(shown)
    },
  )

  it('a sign-out while the mint is in flight is not reported and says the session ended', async () => {
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    const ingest = await bootOnSession()
    const release = ingest.holdMint()

    const pending = webSessionResourceHeader().catch((error: unknown) => error)
    await vi.waitFor(() => expect(ingest.heldMints).toBe(1))
    await useAuthStore().logout()
    release()
    const rejection = await pending

    assert(rejection instanceof WebSessionTokenError)
    expect(rejection.failure.code).toBe('NO_SESSION')
    expect(rejection.message).toBe(
      'Your session ended. Sign in again to continue.',
    )
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'auth_session_token_mint_failure' }),
    )
  })

  it('a mint failure stays a SessionTokenError and keeps the original as its cause', async () => {
    const ingest = await bootOnSession()
    ingest.mintRefusal = () => jsonResponse({}, 500)

    const rejection = await webSessionResourceHeader().catch(
      (error: unknown) => error,
    )

    expect(rejection).toBeInstanceOf(SessionTokenError)
    assert(rejection instanceof WebSessionTokenError)
    expect(rejection.cause).toBeInstanceOf(SessionTokenError)
    expect(rejection.cause).not.toBeInstanceOf(WebSessionTokenError)
    expect(rejection.cause.failure).toBe(rejection.failure)
  })

  it('a sign-out that lands before the mint is not reported', async () => {
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    await bootOnSession()
    const requests = webSessionRequests()
    assert(requests)
    const scope = await requests.scope()
    assert(scope)
    await useAuthStore().logout()

    const rejection = await requests
      .authorizeResource(scope)
      .catch((error: unknown) => error)

    assert(rejection instanceof WebSessionTokenError)
    expect(rejection.failure.code).toBe('NO_SESSION')
    expect(reportError).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ errorType: 'auth_session_token_mint_failure' }),
    )
  })

  it('reports the original mint error with its code and status', async () => {
    const ingest = await bootOnSession()
    ingest.mintRefusal = () => jsonResponse({}, 500)

    const rejection = await webSessionResourceHeader().catch(
      (error: unknown) => error,
    )

    assert(rejection instanceof WebSessionTokenError)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(rejection.cause, {
      errorType: 'auth_session_token_mint_failure',
      level: 'warning',
      surface: 'auth',
      tags: { code: 'SESSION_UNAVAILABLE', http_status: 500 },
    })
  })

  it.for([
    {
      name: 'a 401',
      refuse: () => jsonResponse({ code: 'session_revoked' }, 401),
      reported: false,
    },
    { name: 'a 403', refuse: () => jsonResponse({}, 403), reported: true },
    { name: 'a 429', refuse: () => jsonResponse({}, 429), reported: true },
    { name: 'a 500', refuse: () => jsonResponse({}, 500), reported: true },
    {
      name: 'a network failure',
      refuse: (): Response => {
        throw new TypeError('Failed to fetch')
      },
      reported: true,
    },
  ])('$name mint refusal reports: $reported', async ({ refuse, reported }) => {
    const ingest = await bootOnSession()
    ingest.mintRefusal = refuse

    await webSessionResourceHeader().catch(() => undefined)

    expect(reportError).toHaveBeenCalledTimes(reported ? 1 : 0)
  })

  it('mints again once the cached token is within a minute of expiry', async () => {
    const ingest = await bootOnSession()

    await webSessionResourceHeader()
    await vi.advanceTimersByTimeAsync(13 * 60_000)
    await webSessionResourceHeader()
    await vi.advanceTimersByTimeAsync(60_000)
    const reminted = await webSessionResourceHeader()

    expect(reminted).toEqual({ Authorization: 'Bearer session-jwt-2' })
    expect(mintRequests(ingest)).toHaveLength(2)
  })
})

describe('billing SDK rails on a tab that arrived by session', () => {
  const bootSessionOnly = async (workspace = 'ws-personal') => {
    const ingest = installIngest()
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    await useSessionCookie().ensureSessionCookie()
    localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, workspace)
    await useTeamWorkspaceStore().initialize()
    ingest.requests.length = 0
    return ingest
  }

  const sent = (ingest: ReturnType<typeof installIngest>) =>
    ingest.requests.map(({ method, path, headers }) => ({
      method,
      path,
      authorization: headers.authorization,
    }))

  const readRail = () => {
    const rail = useBillingReadRail()
    assert.exists(rail)
    return rail
  }

  beforeEach(() => {
    identity.reset()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it.for([
    { workspace: 'ws-personal', mintedFor: 'ws-personal' },
    { workspace: 'ws-team', mintedFor: 'ws-team' },
  ])(
    'reads billing in $workspace with a token minted from the session cookie alone',
    async ({ workspace, mintedFor }) => {
      const ingest = await bootSessionOnly(workspace)

      const capabilities = await readRail().readCapabilities({})

      assert(capabilities.status === 'ok')
      expect(capabilities.value.resolved_for).toEqual({
        user_id: 'user-a',
        workspace_id: workspace,
      })
      expect(useAuthStore().currentUser).toBeNull()
      expect(ingest.mintedFor).toEqual([mintedFor])
      expect(sent(ingest)).toEqual([
        { method: 'POST', path: '/api/auth/token', authorization: undefined },
        {
          method: 'GET',
          path: '/api/billing/capabilities',
          authorization: 'Bearer session-jwt-1',
        },
      ])
    },
  )

  it('starts a top-up with the session-minted token and no Firebase login', async () => {
    const ingest = await bootSessionOnly()

    const purchase = useBillingSdkStore().createTopup(1000)
    await vi.advanceTimersByTimeAsync(OPERATION_POLL_TIMING.initialMs)

    await expect(purchase).resolves.toMatchObject({
      billing_op_id: 'op-1',
      status: 'completed',
    })
    expect(useAuthStore().currentUser).toBeNull()
    expect(ingest.mintedFor).toEqual(['ws-personal'])
    expect(
      sent(ingest).filter(({ path }) => path === '/api/billing/topup'),
    ).toEqual([
      {
        method: 'POST',
        path: '/api/billing/topup',
        authorization: 'Bearer session-jwt-1',
      },
    ])
    expect(
      sent(ingest).filter(
        ({ path, authorization }) =>
          path.startsWith('/api/billing/') &&
          authorization !== 'Bearer session-jwt-1',
      ),
    ).toEqual([])
  })

  it('re-mints once through the session on a 401 and retries once', async () => {
    const ingest = await bootSessionOnly()
    ingest.billingUnauthorized = 1

    const status = await readRail().readStatus()

    expect(status.status).toBe('ok')
    expect(sent(ingest)).toEqual([
      { method: 'POST', path: '/api/auth/token', authorization: undefined },
      {
        method: 'GET',
        path: '/api/billing/status',
        authorization: 'Bearer session-jwt-1',
      },
      { method: 'POST', path: '/api/auth/token', authorization: undefined },
      {
        method: 'GET',
        path: '/api/billing/status',
        authorization: 'Bearer session-jwt-2',
      },
    ])
  })

  it('follows a workspace switch with a token for the new workspace', async () => {
    const ingest = await bootSessionOnly()
    const rail = readRail()

    await rail.readStatus()
    await useWorkspaceAuthStore().switchWorkspace('ws-team')
    await rail.readStatus()

    expect(ingest.mintedFor).toEqual(['ws-personal', 'ws-team'])
    expect(
      sent(ingest)
        .filter(({ path }) => path === '/api/billing/status')
        .map(({ authorization }) => authorization),
    ).toEqual(['Bearer session-jwt-1', 'Bearer session-jwt-2'])
  })
})

describe('the Run token on the shared web session', () => {
  const boot = async () => {
    const ingest = await bootOnSession()
    ingest.mints = 0
    ingest.mintedFor.length = 0
    return ingest
  }

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it.for([
    { workspace: 'personal', expected: ['personal'] },
    { workspace: 'ws-team', expected: ['ws-team'] },
  ])(
    'mints the $workspace workspace token from the session',
    async ({ workspace, expected }) => {
      const ingest = await boot()
      if (workspace !== 'personal') {
        await useWorkspaceAuthStore().switchWorkspace(workspace)
      }

      const token = await useAuthStore().getWorkspaceAuthToken()

      expect(token).toBe('session-jwt-1')
      expect(ingest.mintedFor).toEqual(expected)
      expect(
        ingest.requests
          .filter(({ path }) => path === '/api/auth/token')
          .map(({ headers }) => headers.authorization),
      ).toEqual(expected.map(() => undefined))
    },
  )

  it('reuses one mint across Runs and re-mints once it nears expiry', async () => {
    const ingest = await boot()
    const authStore = useAuthStore()

    const first = await authStore.getWorkspaceAuthToken()
    const second = await authStore.getWorkspaceAuthToken()
    await vi.advanceTimersByTimeAsync(14 * 60_000)
    const third = await authStore.getWorkspaceAuthToken()

    expect([first, second]).toEqual(['session-jwt-1', 'session-jwt-1'])
    expect(third).not.toBe(first)
    expect(
      ingest.requests.filter(
        ({ path, headers }) =>
          path === '/api/auth/token' && !('authorization' in headers),
      ),
    ).toHaveLength(2)
  })

  it('keeps each workspace token cached across a switch and back', async () => {
    const ingest = await boot()
    const authStore = useAuthStore()
    const workspaceAuth = useWorkspaceAuthStore()

    await workspaceAuth.switchWorkspace('ws-personal')
    const personal = await authStore.getWorkspaceAuthToken()
    await workspaceAuth.switchWorkspace('ws-team')
    const team = await authStore.getWorkspaceAuthToken()
    await workspaceAuth.switchWorkspace('ws-personal')
    const personalAgain = await authStore.getWorkspaceAuthToken()

    expect([personal, team, personalAgain]).toEqual([
      'session-jwt-1',
      'session-jwt-2',
      'session-jwt-1',
    ])
    expect(ingest.mintedFor).toEqual(['ws-personal', 'ws-team'])
  })

  it('resolves undefined for a revoked session and mints again once it recovers', async () => {
    const ingest = await boot()
    const authStore = useAuthStore()
    ingest.mintRefusal = () =>
      jsonResponse({ code: 'session_revoked', message: 'revoked' }, 401)

    await expect(authStore.getWorkspaceAuthToken()).resolves.toBeUndefined()

    ingest.mintRefusal = undefined
    await expect(authStore.getWorkspaceAuthToken()).resolves.toBe(
      'session-jwt-1',
    )
  })

  it('resolves undefined while rate limited and sends no mint until Retry-After passes', async () => {
    const ingest = await boot()
    const authStore = useAuthStore()
    ingest.mintRefusal = () =>
      new Response(JSON.stringify({ code: 'rate_limited', message: 'slow' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      })

    await expect(authStore.getWorkspaceAuthToken()).resolves.toBeUndefined()

    ingest.mintRefusal = undefined
    await vi.advanceTimersByTimeAsync(30_000)
    await expect(authStore.getWorkspaceAuthToken()).resolves.toBeUndefined()
    expect(ingest.mints).toBe(0)

    await vi.advanceTimersByTimeAsync(30_000)
    await expect(authStore.getWorkspaceAuthToken()).resolves.toBe(
      'session-jwt-1',
    )
  })

  it.for([
    {
      name: 'a missing workspace',
      refuse: () =>
        jsonResponse({ code: 'NOT_FOUND', message: 'not found' }, 404),
      workspace: undefined,
    },
    {
      name: 'a denied workspace',
      refuse: () =>
        jsonResponse({ code: 'workspace_access_denied', message: 'no' }, 403),
      workspace: undefined,
    },
    {
      name: 'a server error',
      refuse: () => jsonResponse({ code: 'internal', message: 'down' }, 503),
      workspace: 'ws-team',
    },
  ])(
    'a team token refused for $name leaves the workspace $workspace',
    async ({ refuse, workspace }) => {
      const ingest = await boot()
      vi.spyOn(window.location, 'reload').mockImplementation(() => {})
      const workspaceAuth = useWorkspaceAuthStore()
      await workspaceAuth.switchWorkspace('ws-team')
      ingest.mintRefusal = refuse

      await expect(
        useAuthStore().getWorkspaceAuthToken(),
      ).resolves.toBeUndefined()
      expect(workspaceAuth.currentWorkspace?.id).toBe(workspace)
    },
  )

  it('a team re-mint refused for a missing workspace drops it too', async () => {
    const ingest = await boot()
    vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    const workspaceAuth = useWorkspaceAuthStore()
    await workspaceAuth.switchWorkspace('ws-team')
    const requests = webSessionRequests()
    assert.exists(requests)
    const scope = await requests.scope()
    assert.exists(scope)
    ingest.mintRefusal = () =>
      jsonResponse({ code: 'NOT_FOUND', message: 'not found' }, 404)

    const result = await requests.remintWorkspaceToken({
      ...scope,
      workspaceId: 'ws-team',
    })

    expect(result).toMatchObject({ code: 'WORKSPACE_ACCESS_DENIED' })
    expect(workspaceAuth.currentWorkspace?.id).toBeUndefined()
  })

  const switchSessionTo = async (
    ingest: ReturnType<typeof installIngest>,
    userId: string,
  ) => {
    ingest.userId = userId
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)
    expect(useCloudWebSessionStore().signedInUser?.id).toBe(userId)
  }

  it.for([
    { name: 'another user', switches: ['user-b'] },
    { name: 'another user and back', switches: ['user-b', 'user-a'] },
  ])(
    'a Run token whose session goes to $name while minting is not sent',
    async ({ switches }) => {
      const ingest = await boot()
      const release = ingest.holdMint()

      const pending = useAuthStore().getWorkspaceAuthToken()
      await vi.waitFor(() => expect(ingest.heldMints).toBe(1))
      for (const userId of switches) await switchSessionTo(ingest, userId)
      release()

      await expect(pending).resolves.toBeUndefined()
    },
  )

  it.for([
    {
      name: 'is signed out',
      change: () => useAuthStore().logout(),
      code: 'NO_SESSION',
    },
    {
      name: 'goes to another user',
      change: (ingest: ReturnType<typeof installIngest>) =>
        switchSessionTo(ingest, 'user-b'),
      code: 'IDENTITY_CHANGED',
    },
  ])(
    'a workspace token whose session $name while minting fails with $code',
    async ({ change, code }) => {
      const ingest = await boot()
      const requests = webSessionRequests()
      assert(requests)
      const scope = await requests.scope()
      assert(scope)
      const release = ingest.holdMint()

      const pending = requests.workspaceToken(scope)
      await vi.waitFor(() => expect(ingest.heldMints).toBe(1))
      await change(ingest)
      release()

      expect(await pending).toMatchObject({ status: 'error', code })
    },
  )

  it('a token asked for a scope another user has since taken is refused', async () => {
    const ingest = await boot()
    const requests = webSessionRequests()
    assert(requests)
    const scope = await requests.scope()
    assert(scope)
    await switchSessionTo(ingest, 'user-b')

    const result = await requests.workspaceToken(scope)

    expect(result).toMatchObject({
      status: 'error',
      code: 'IDENTITY_CHANGED',
    })
  })

  it('resolves undefined and mints nothing after sign-out', async () => {
    const ingest = await boot()
    const authStore = useAuthStore()
    await authStore.logout()

    await expect(authStore.getWorkspaceAuthToken()).resolves.toBeUndefined()
    expect(ingest.mints).toBe(0)
  })
})

describe('a sibling tab on the unified Cloud JWT', () => {
  const openChannels = new Set<InMemoryChannel>()

  class InMemoryChannel extends EventTarget {
    constructor(readonly name: string) {
      super()
      openChannels.add(this)
    }

    postMessage(data: unknown) {
      for (const peer of openChannels) {
        if (peer !== this && peer.name === this.name) {
          peer.dispatchEvent(new MessageEvent('message', { data }))
        }
      }
    }

    close() {
      openChannels.delete(this)
    }
  }

  const followerLocks = fromPartial<LockManager>({
    request: (_name: string, options: LockOptions) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () =>
          reject(new DOMException('abandoned', 'AbortError')),
        )
      }),
  })

  const publishFromSibling = () => {
    const sibling = new InMemoryChannel(
      'comfy-account-refresh:user-a:ws-personal',
    )
    sibling.postMessage({
      token: 'sibling-jwt',
      expiresAt: Date.now() + 60 * 60_000,
      uid: 'user-a',
      workspace: { id: 'ws-personal', name: 'Personal', type: 'personal' },
      role: 'owner',
      permissions: [],
    })
    sibling.close()
  }

  const firebaseExchanges = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(([input, init]) => recordApiRequest(input, init))
      .filter(
        ({ path, headers }) =>
          path === '/api/auth/token' &&
          headers.authorization === 'Bearer firebase-id-token',
      )

  beforeEach(() => {
    identity.reset()
    openChannels.clear()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
    vi.stubGlobal('BroadcastChannel', InMemoryChannel)
    vi.spyOn(navigator, 'locks', 'get').mockReturnValue(followerLocks)
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('leaves a session tab on its own workspace, and its Run carries that workspace', async () => {
    const ingest = await bootOnSession()
    const workspaceAuth = useWorkspaceAuthStore()

    await workspaceAuth.mintAtLogin()
    await workspaceAuth.switchWorkspace('ws-team')
    publishFromSibling()
    await postPrompt()

    expect(workspaceAuth.currentWorkspace?.id).toBe('ws-team')
    expect(ingest.requests.at(-1)).toEqual(
      sessionRequest('POST', '/api/prompt', {
        'x-comfy-workspace-id': 'ws-team',
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
    )
    expect(firebaseExchanges()).toEqual([])
  })

  it('drops the fallback credential once the session signs the tab in, so a sibling token cannot move its Run', async () => {
    const ingest = installIngest()
    ingest.sessionMissing = true
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    const workspaceAuth = useWorkspaceAuthStore()
    identity.signIn(USER_A)
    await useSessionCookie().ensureSessionCookie()
    await expect(workspaceAuth.mintAtLogin()).resolves.toBe(true)

    ingest.sessionMissing = false
    const webSession = useCloudWebSessionStore()
    webSession.signedInInteractively(USER_A)
    await webSession.whenSessionCreated()
    await workspaceAuth.switchWorkspace('ws-team')
    publishFromSibling()
    await postPrompt()

    expect(workspaceAuth.currentWorkspace?.id).toBe('ws-team')
    expect(ingest.requests.at(-1)).toEqual(
      sessionRequest('POST', '/api/prompt', {
        'x-comfy-workspace-id': 'ws-team',
        ...PROMPT_HEADERS,
        'x-csrf-token': 'csrf-1',
      }),
    )
  })
})

describe('billing on a tab that arrived by session', () => {
  const bootSessionOnly = async (
    features: Record<string, boolean> = {},
    hasPersonalWorkspace?: boolean,
  ) => {
    const ingest = installIngest(features)
    ingest.hasPersonalWorkspace = hasPersonalWorkspace
    await refreshRemoteConfig({ useAuth: false })
    const authStore = useAuthStore()
    await useSessionCookie().ensureSessionCookie()
    ingest.requests.length = 0
    return { ingest, authStore }
  }

  const authorizationsOf = (ingest: ReturnType<typeof installIngest>) =>
    ingest.requests.map(({ method, path, headers }) => ({
      method,
      path,
      authorization: new Headers(headers).get('authorization'),
    }))

  const SESSION_MINT = {
    method: 'POST',
    path: '/api/auth/token',
    authorization: null,
  }
  const onSessionToken = (method: string, path: string) => ({
    method,
    path,
    authorization: 'Bearer session-jwt-1',
  })

  beforeEach(() => {
    identity.reset()
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it.for([
    {
      name: 'customer provisioning',
      call: (authStore: ReturnType<typeof useAuthStore>) =>
        authStore.createCustomer(),
      sent: [onSessionToken('POST', '/customers')],
    },
  ])(
    'the $name call is sent with the session-minted token',
    async ({ call, sent }) => {
      const { ingest, authStore } = await bootSessionOnly()

      await call(authStore)

      expect(authStore.currentUser).toBeNull()
      expect(authorizationsOf(ingest)).toEqual([SESSION_MINT, ...sent])
    },
  )

  it.for([
    { sso: false, reported: false, sendsCustomers: true },
    { sso: true, reported: undefined, sendsCustomers: true },
    { sso: true, reported: true, sendsCustomers: true },
    { sso: true, reported: false, sendsCustomers: false },
  ])(
    'sso_enabled $sso with has_personal_workspace $reported: a customer setup reaches /customers is $sendsCustomers',
    async ({ sso, reported, sendsCustomers }) => {
      const { ingest, authStore } = await bootSessionOnly(
        { sso_enabled: sso },
        reported,
      )

      await authStore.createCustomer().catch(() => undefined)

      expect(
        ingest.requests.some(({ path }) => path.startsWith('/customers')),
      ).toBe(sendsCustomers)
    },
  )

  it('provisions the email credential during Workspace recovery from an SSO session', async () => {
    const { ingest, authStore } = await bootSessionOnly(
      { sso_enabled: true },
      false,
    )
    globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
    captureSignInHandoff()

    try {
      await expect(
        authStore.login('user-a@example.com', 'password'),
      ).resolves.toMatchObject({ user: { uid: 'user-a' } })
      expect(authorizationsOf(ingest)).toContainEqual({
        method: 'POST',
        path: '/customers',
        authorization: 'Bearer firebase-id-token',
      })
    } finally {
      resolveWorkspaceAccountChoice()
    }
  })

  it('refuses customer setup before /customers without a personal workspace', async () => {
    const { ingest, authStore } = await bootSessionOnly(
      { sso_enabled: true },
      false,
    )

    await expect(authStore.createCustomer()).rejects.toMatchObject({
      code: NO_PERSONAL_WORKSPACE,
    })
    expect(
      ingest.requests.filter(({ path }) => path.startsWith('/customers')),
    ).toEqual([])
  })

  it.for([
    {
      name: 'resolves',
      capabilitiesDown: false,
      canTopUp: true,
      authoritative: true,
    },
    {
      name: 'is unavailable, withholding top-up',
      capabilitiesDown: true,
      canTopUp: false,
      authoritative: false,
    },
  ])(
    'billing capabilities for the session user: the read $name',
    async (
      { capabilitiesDown, canTopUp, authoritative },
      { onTestFinished },
    ) => {
      const { ingest } = await bootSessionOnly()
      ingest.capabilitiesDown = capabilitiesDown
      localStorage.setItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID, 'ws-team')
      await useTeamWorkspaceStore().initialize()
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const capabilities = scope.run(() => useBillingCapabilities())
      assert.exists(capabilities)

      await capabilities.initialize()

      expect({
        isReady: capabilities.isReady.value,
        canTopUp: capabilities.canTopUp.value,
        authoritative: capabilities.snapshotAuthoritative.value,
      }).toEqual({ isReady: true, canTopUp, authoritative })
    },
  )
})

describe('a tab that arrived on the session with no Firebase login', () => {
  const bootSessionOnly = async (
    session: ServerSession = { userId: 'user-a' },
  ) => {
    const server = installServer(session)
    await refreshRemoteConfig({ useAuth: false })
    const authStore = useAuthStore()
    const webSession = useCloudWebSessionStore()
    expect(webSession.start()).toBe(true)
    await webSession.whenReady()
    server.requests.length = 0
    return { server, authStore }
  }

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  it('takes its identity from the session', async () => {
    const { authStore } = await bootSessionOnly()
    const user = useCurrentUser()

    expect(authStore.currentUser).toBeNull()
    expect(authStore.isAuthenticated).toBe(true)
    expect(authStore.userId).toBe('user-a')
    expect(authStore.userEmail).toBe('user-a@example.com')
    expect(authStore.currentUserIdentity()).toBe('user-a')
    expect(user.isLoggedIn.value).toBe(true)
    expect(user.isApiKeyLogin.value).toBe(false)
    expect(user.resolvedUserInfo.value).toEqual({ id: 'user-a' })
    expect(user.userEmail.value).toBe('user-a@example.com')
    expect(user.providerName.value).toBe('Google')
    expect(user.providerIcon.value).toBe('pi pi-google')
  })

  it('is signed out until the session says otherwise', async () => {
    const { authStore } = await bootSessionOnly('none')

    expect(authStore.isAuthenticated).toBe(false)
    expect(useCurrentUser().isLoggedIn.value).toBe(false)
    expect(useCurrentUser().resolvedUserInfo.value).toBeNull()
  })

  it('prefers the session over a different Firebase user', async () => {
    firebaseSignOut.mockResolvedValue()
    const server = installServer({ userId: 'user-a' }, {})
    await refreshRemoteConfig({ useAuth: false })
    const authStore = useAuthStore()
    identity.signIn(USER_B)
    const webSession = useCloudWebSessionStore()
    webSession.start()
    await webSession.whenReady()
    const user = useCurrentUser()

    expect(server.requests.map(({ method }) => method)).toEqual(['GET'])
    expect(authStore.userId).toBe('user-a')
    expect(authStore.userEmail).toBe('user-a@example.com')
    expect(authStore.currentUserIdentity()).toBe('user-a')
    expect(user.resolvedUserInfo.value).toEqual({ id: 'user-a' })
    expect(user.userEmail.value).toBe('user-a@example.com')
    expect(user.userDisplayName.value).toBeUndefined()
    expect(user.userPhotoUrl.value).toBeUndefined()
    expect(user.isEmailProvider.value).toBe(false)
  })

  it('signs out on the session alone', async () => {
    const { server, authStore } = await bootSessionOnly()

    await authStore.logout()

    expect(server.requests).toEqual([
      { method: 'DELETE', authorization: null, credentials: 'include' },
    ])
    expect(firebaseSignOut).not.toHaveBeenCalled()
    expect(useCurrentUser().isLoggedIn.value).toBe(false)
    expect(authStore.isAuthenticated).toBe(false)
  })
})

describe('booting the cloud identity from the session', () => {
  const install = async (
    session: ServerSession,
    features?: Record<string, boolean>,
  ) => {
    const server = installServer(session, features)
    await refreshRemoteConfig({ useAuth: false })
    const authStore = useAuthStore()
    return { server, authStore }
  }
  const methodsOfServer = (server: ReturnType<typeof installServer>) =>
    methodsOf(server.requests)

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  it('signs in on the session alone', async () => {
    const { server, authStore } = await install({ userId: 'user-a' })
    identity.resolve(null)

    await expect(cloudSignIn()).resolves.toBe('signed_in')

    expect(methodsOfServer(server)).toEqual(['GET'])
    expect(authStore.userId).toBe('user-a')
    expect(useCurrentUser().resolvedUserInfo.value).toEqual({ id: 'user-a' })
    expect(firebaseSignOut).not.toHaveBeenCalled()
  })

  it('boots once however many callers ask', async () => {
    const { server } = await install({ userId: 'user-a' })
    identity.resolve(null)

    await Promise.all([bootCloudIdentity(), cloudSignIn(), cloudSignIn()])

    expect(methodsOfServer(server)).toEqual(['GET'])
  })

  it.for([
    {
      name: 'a remembered login',
      remembered: USER_A,
      signOutTakesEffect: true,
      signOuts: 1,
    },
    {
      name: 'a remembered login that outlives the local sign-out',
      remembered: USER_A,
      signOutTakesEffect: false,
      signOuts: 1,
    },
    {
      name: 'no remembered login',
      remembered: null,
      signOutTakesEffect: true,
      signOuts: 0,
    },
  ])(
    'a revoked session is signed out with $name',
    async ({ remembered, signOutTakesEffect, signOuts }) => {
      const { server } = await install('revoked')
      if (!signOutTakesEffect) firebaseSignOut.mockResolvedValue()
      identity.resolve(remembered)

      await expect(cloudSignIn()).resolves.toBe('signed_out')

      expect(methodsOfServer(server)).toEqual(['GET'])
      expect(firebaseSignOut).toHaveBeenCalledTimes(signOuts)
    },
  )

  it('stays pending through an outage without signing anyone out, then signs in', async () => {
    const { server } = await install('network')
    identity.resolve(null)

    await expect(cloudSignIn()).resolves.toBe('pending')
    let decided: string | undefined
    void useCloudWebSessionStore()
      .whenDecided()
      .then((outcome) => (decided = outcome))
    await vi.advanceTimersByTimeAsync(3_000)

    expect(decided).toBeUndefined()
    expect(new Set(methodsOfServer(server))).toEqual(new Set(['GET']))
    expect(firebaseSignOut).not.toHaveBeenCalled()

    server.session = { userId: 'user-a' }
    await vi.advanceTimersByTimeAsync(60_000)

    expect(decided).toBe('signed_in')
    await expect(cloudSignIn()).resolves.toBe('signed_in')
  })

  it('does not decide until the login of a different user is gone', async () => {
    const { authStore } = await install({ userId: 'user-a' })
    firebaseSignOut.mockImplementation(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            identity.signOut()
            resolve()
          }, 1_000),
        ),
    )
    identity.resolve(USER_B)
    let outcome: string | undefined
    void cloudSignIn().then((result) => (outcome = result))

    await vi.advanceTimersByTimeAsync(500)
    expect(outcome).toBeUndefined()
    expect(authStore.currentUser).toEqual(USER_B)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(outcome).toBe('signed_in')
    expect(authStore.currentUser).toBeNull()
    expect(authStore.userId).toBe('user-a')
  })

  it('holds a request while the session read is retrying, then sends it on the session', async () => {
    const { server } = await install('network')
    identity.resolve(null)
    await cloudSignIn()
    const queueReads = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(
          ([input]) =>
            new URL(String(input), location.href).pathname === '/api/queue',
        )

    const response = api.fetchApi('/queue')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(queueReads()).toEqual([])

    server.session = { userId: 'user-a' }
    await vi.advanceTimersByTimeAsync(60_000)
    await response
    expect(queueReads().map(([, init]) => init?.credentials)).toEqual([
      'same-origin',
    ])
  })

  it('reports backend maintenance on a signed-in load whose session read is the refused request', async () => {
    await install('maintenance')
    identity.resolve(USER_A)
    void cloudSignIn()
    const queued = api.fetchApi('/queue')
    queued.catch(() => {})

    await vi.advanceTimersByTimeAsync(3_000)

    expect(useCloudWebSessionStore().state.phase).toBe('retry_wait')
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([input]) => new URL(String(input), location.href))
        .filter(({ pathname }) => pathname === '/api/queue'),
    ).toEqual([])
    expect(useMaintenanceStore().backendUnderMaintenance).toBe(true)
  })

  it('reports backend maintenance at once, without a retry, when a request sent through the app api client is refused', async () => {
    await install({ userId: 'user-a' })
    identity.resolve(null)
    await cloudSignIn()
    const serve = vi.mocked(fetch).getMockImplementation()
    assert.exists(serve)
    let queueReads = 0
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (new URL(String(input), location.href).pathname !== '/api/queue')
        return serve(input, init)
      queueReads++
      return maintenanceRefusal()
    })
    expect(useMaintenanceStore().backendUnderMaintenance).toBe(false)

    const response = await api.fetchApi('/queue')

    expect(response.status).toBe(503)
    expect(queueReads).toBe(1)
    expect(useMaintenanceStore().backendUnderMaintenance).toBe(true)
  })

  it('reports reconnecting only after ten seconds of failed reads, and never signs out', async () => {
    const { server } = await install('network')
    identity.resolve(null)
    await cloudSignIn()
    const webSession = useCloudWebSessionStore()

    await vi.advanceTimersByTimeAsync(9_000)
    expect(webSession.reconnecting).toBe(false)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(webSession.reconnecting).toBe(true)
    expect(methodsOfServer(server)).not.toContain('DELETE')
    expect(firebaseSignOut).not.toHaveBeenCalled()

    server.session = { userId: 'user-a' }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(webSession.reconnecting).toBe(false)
  })

  it('a restore refused as a revoked token signs the remembered login out', async () => {
    const { server } = await install('restore_token_revoked')
    identity.resolve(USER_A)

    await expect(cloudSignIn()).resolves.toBe('signed_out')

    expect(methodsOfServer(server)).toEqual(['GET', 'POST'])
    expect(firebaseSignOut).toHaveBeenCalledOnce()
  })

  describe('the router', () => {
    afterEach(() => {
      clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN)
      resolveWorkspaceAccountChoice()
    })

    const enterApp = async (router: Router) => {
      await router.push('/cloud/login')
      await router.push('/user-select')
      return router.currentRoute.value.path
    }

    it.for([{ disabled: false }, { disabled: true }])(
      'keeps the editor behind account choice after an earlier sign-in when redemption is disabled=$disabled',
      async ({ disabled }, { router }) => {
        const { server } = await install({ userId: 'user-a' })
        identity.resolve(USER_A)
        vi.stubGlobal('opener', null)
        vi.stubEnv('VITE_DISABLE_WORKSPACE_SIGN_IN_HANDOFF', String(disabled))
        globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
        markInteractiveSignIn('user-a')
        captureSignInHandoff()

        await router.push('/user-select')

        expect(useAuthStore().userId).toBe('user-a')
        expect(methodsOfServer(server)).not.toContain('POST')
        expect(router.currentRoute.value).toMatchObject({
          path: '/cloud/workspace-account',
          query: { previousFullPath: '%2Fuser-select' },
        })
        await router.push('/cloud/login?switchAccount=true')
        expect(router.currentRoute.value.path).toBe('/cloud/login')

        await router.push('/user-select')
        expect(router.currentRoute.value.path).toBe('/cloud/workspace-account')
      },
    )

    const destination = '/user-select?workspace=ws-team&workspace_open=1'
    const launchQuery = { workspace: 'ws-team', workspace_open: '1' }
    const accountChoiceQuery = {
      previousFullPath: encodeURIComponent(destination),
    }

    it.for<{
      scenario: string
      launchedBy: string
      session: ServerSession
      opener?: object
      disabled?: boolean
      path: string
      query: Record<string, string>
    }>([
      {
        scenario: 'names the signed-in account and has no opener',
        launchedBy: 'user-a',
        session: { userId: 'user-a' },
        path: '/user-select',
        query: launchQuery,
      },
      {
        scenario: 'names the signed-in account and its opener has closed',
        launchedBy: 'user-a',
        session: { userId: 'user-a' },
        opener: { closed: true },
        path: '/user-select',
        query: launchQuery,
      },
      {
        scenario: 'names another member of the workspace',
        launchedBy: 'user-a',
        session: { userId: 'user-b' },
        path: '/cloud/workspace-account',
        query: accountChoiceQuery,
      },
      {
        scenario: 'names no account',
        launchedBy: '1',
        session: { userId: 'user-a' },
        path: '/cloud/workspace-account',
        query: accountChoiceQuery,
      },
      {
        scenario: 'names an account while Cloud is signed out',
        launchedBy: 'user-a',
        session: 'none',
        path: '/cloud/workspace-account',
        query: accountChoiceQuery,
      },
      {
        scenario: 'names the signed-in account while redemption is disabled',
        launchedBy: 'user-a',
        session: { userId: 'user-a' },
        disabled: true,
        path: '/cloud/workspace-account',
        query: accountChoiceQuery,
      },
    ])(
      'opens $path when an Open ComfyUI launch $scenario',
      async (
        { launchedBy, session, opener = null, disabled = false, path, query },
        { router },
      ) => {
        await install(session)
        identity.resolve(null)
        vi.stubGlobal('opener', opener)
        vi.stubEnv('VITE_DISABLE_WORKSPACE_SIGN_IN_HANDOFF', String(disabled))
        globalThis.history.replaceState(
          null,
          '',
          `${destination}&workspace_sign_in=${launchedBy}`,
        )
        captureSignInHandoff()

        await router.push(destination)

        expect(router.currentRoute.value.path).toBe(path)
        expect(router.currentRoute.value.query).toEqual(query)
        expect(globalThis.location.href).not.toContain('workspace_sign_in')
      },
    )

    it('keeps account choice when the user starts another sign-in during a launch that names the signed-in account', async () => {
      await install({ userId: 'user-a' })
      identity.resolve(null)
      vi.stubGlobal('opener', { closed: false, postMessage: vi.fn() })
      globalThis.history.replaceState(
        null,
        '',
        '/user-select?workspace_sign_in=user-a',
      )
      captureSignInHandoff()

      const boot = bootCloudIdentity()
      void cancelWorkspaceSignInHandoff()
      await boot

      expect(needsWorkspaceAccountChoice()).toBe(true)
    })

    it('offers account choice while Cloud session reads are retrying', async ({
      router,
    }) => {
      await install('network')
      const getIdToken = vi.fn(() => new Promise<string>(() => {}))
      identity.resolve({ ...USER_A, getIdToken })
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      void router.push('/user-select')
      await vi.advanceTimersByTimeAsync(3_000)

      expect(getIdToken).not.toHaveBeenCalled()
      expect(useCloudWebSessionStore().state.phase).toBe('retry_wait')
      expect(router.currentRoute.value.path).toBe('/cloud/workspace-account')
    })

    it('discards a recovered Firebase proof after the Workspace sign-in deadline', async ({
      router,
    }) => {
      const { server } = await install({ userId: 'user-a' })
      const getIdToken = vi.fn<() => Promise<string>>()
      let resolveProof = (_proof: string) => {}
      getIdToken.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveProof = resolve
          }),
      )
      getIdToken.mockResolvedValue('firebase-id-token')
      identity.resolve({ ...USER_A, getIdToken })
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
        const controller = new AbortController()
        setTimeout(
          () => controller.abort(new DOMException('Timed out', 'TimeoutError')),
          milliseconds,
        )
        return controller.signal
      })
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()
      markInteractiveSignIn('user-a')

      void router.push('/user-select')
      await vi.advanceTimersByTimeAsync(20_000)

      expect(router.currentRoute.value.path).toBe('/cloud/workspace-account')
      resolveProof('firebase-id-token')
      await vi.advanceTimersByTimeAsync(0)
      expect(methodsOfServer(server)).not.toContain('POST')
    })

    it.for([
      {
        scenario: 'unlinked account',
        userIdForTokenB: 'user-b',
        dropPosts: false,
        activeUser: 'user-b',
        path: '/user-select',
      },
      {
        scenario: 'reload with linked-account lookup',
        userIdForTokenB: 'linked-user-b',
        dropPosts: false,
        activeUser: 'linked-user-b',
        path: '/user-select',
        reload: 'normal',
      },
      {
        scenario: 'reload with linked-account lookup unavailable',
        userIdForTokenB: 'linked-user-b',
        dropPosts: false,
        activeUser: 'linked-user-b',
        path: '/user-select',
        reload: 'lookup unavailable',
      },
      {
        scenario: 'boot in a sibling tab',
        userIdForTokenB: 'linked-user-b',
        dropPosts: false,
        activeUser: 'linked-user-b',
        path: '/user-select',
        reload: 'sibling tab',
      },
      {
        scenario: 'reload with no cookie and linked-account lookup unavailable',
        userIdForTokenB: 'linked-user-b',
        dropPosts: false,
        activeUser: 'linked-user-b',
        path: '/user-select',
        reload: 'missing cookie and unavailable lookup',
      },
      {
        scenario: 'another tab replaces the new session',
        userIdForTokenB: 'user-b',
        dropPosts: false,
        replaceMintedSessionWith: 'sibling-user',
        activeUser: 'sibling-user',
        path: '/cloud/workspace-account',
      },
      {
        scenario: 'session creation fails',
        userIdForTokenB: 'user-b',
        dropPosts: true,
        activeUser: 'user-a',
        path: '/cloud/workspace-account',
      },
    ])(
      'opens $path when Workspace selects B and Cloud settles on $activeUser ($scenario)',
      async (
        {
          userIdForTokenB,
          dropPosts,
          replaceMintedSessionWith,
          activeUser,
          path,
          reload,
        },
        { router },
      ) => {
        const workspaceOrigin = 'https://workspace.example.com'
        vi.stubEnv('VITE_STAGING_WORKSPACE_ORIGIN', workspaceOrigin)
        const { server } = await install({ userId: 'user-a' })
        server.dropPosts = dropPosts
        server.replaceMintedSessionWith = replaceMintedSessionWith
        server.userIdForTokenB = userIdForTokenB
        identity.resolve(USER_A)

        respondToFetch(/\/api\/auth\/desktop-login-codes\/exchange$/, () =>
          jsonResponse({
            status: 'complete',
            custom_token: 'custom-token-for-b',
          }),
        )
        const workspace = {
          closed: false,
          postMessage() {
            globalThis.dispatchEvent(
              new MessageEvent('message', {
                origin: workspaceOrigin,
                source: fromPartial<Window>(workspace),
                data: {
                  type: 'comfy.workspace-sign-in.code',
                  code: `dlc_${'A'.repeat(43)}`,
                },
              }),
            )
          },
        }
        vi.stubGlobal('opener', workspace)
        globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
        captureSignInHandoff()

        const navigation = router.push('/user-select')
        await vi.waitFor(() =>
          expect(server.requests).toContainEqual(
            expect.objectContaining({
              method: 'POST',
              authorization: 'Bearer firebase-id-token-b',
            }),
          ),
        )
        await vi.advanceTimersByTimeAsync(5_000)
        await navigation
        expect(useCloudWebSessionStore().signedInUser?.id).toBe(activeUser)
        expect(router.currentRoute.value.path).toBe(path)
        if (reload) {
          server.linkedLookupUnavailable = reload.includes('unavailable')
          if (reload === 'sibling tab') {
            sessionStorage.removeItem('Comfy.WebSession.LinkedFirebaseUid')
          }
          const restore = reload === 'missing cookie and unavailable lookup'
          if (restore) server.session = 'none'
          const reloaded = createDisposablePinia()
          const previous = getActivePinia()
          setActivePinia(reloaded.pinia)
          try {
            await refreshRemoteConfig({ useAuth: false })
            useAuthStore()
            identity.resolve(USER_B)

            const signIn = cloudSignIn()
            await vi.advanceTimersByTimeAsync(5_000)
            if (restore) {
              expect(useCloudWebSessionStore().state.phase).toBe('retry_wait')
              server.linkedLookupUnavailable = false
              await vi.advanceTimersByTimeAsync(5_000)
              await expect(
                useCloudWebSessionStore().whenDecided(),
              ).resolves.toBe('signed_in')
            } else {
              await expect(signIn).resolves.toBe('signed_in')
            }
            expect(useCloudWebSessionStore().signedInUser?.id).toBe(activeUser)
            expect(firebaseSignOut).not.toHaveBeenCalled()
            await expect(
              useAuthStore().getFirebaseAuthHeader(),
            ).resolves.toEqual(
              reload === 'lookup unavailable'
                ? null
                : { Authorization: 'Bearer firebase-id-token-b' },
            )
          } finally {
            reloaded[Symbol.dispose]()
            setActivePinia(previous)
            sessionStorage.removeItem('Comfy.WebSession.LinkedFirebaseUid')
          }
        }
      },
    )

    it('offers recovery with the original destination when a Workspace SSO return stalls', async ({
      router,
    }) => {
      await install('network')
      identity.resolve(null)
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      const destination = '/user-select?source=workspace#account'
      void router.push(workspaceSsoReturnTo(destination, 'user-b@example.com'))
      await vi.advanceTimersByTimeAsync(20_000)

      expect(router.currentRoute.value.path).toBe('/cloud/workspace-account')
      expect(router.currentRoute.value.query.previousFullPath).toBe(
        encodeURIComponent(destination),
      )
    })

    it.for([
      { failure: false, email: 'user-b@example.com', path: '/user-select' },
      { failure: true, email: 'user-b@example.com', path: '/cloud/login' },
      { failure: false, email: undefined, path: '/cloud/workspace-account' },
    ])(
      'opens $path when a Workspace SSO return has failure=$failure and email=$email',
      async ({ failure, email, path }, { router }) => {
        await install({ userId: 'user-b', provider: 'saml.workos' })
        identity.resolve(null)
        vi.stubGlobal('opener', null)
        globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
        captureSignInHandoff()

        const returned = new URL(
          workspaceSsoReturnTo('/user-select', email),
          location.origin,
        )
        if (failure) returned.searchParams.set('sso_error', 'SSO_IDP_ERROR')
        await router.push(returned.pathname + returned.search)

        expect(router.currentRoute.value.path).toBe(path)
        if (failure) {
          expect(router.currentRoute.value.query).toMatchObject({
            previousFullPath: encodeURIComponent('/user-select'),
            sso_error: 'SSO_IDP_ERROR',
          })
        }
        expect(
          router.currentRoute.value.query.workspace_sso_return,
        ).toBeUndefined()
      },
    )

    it('keeps Workspace account choice available after the SSO deadline while Firebase initializes', async ({
      router,
    }) => {
      await install('network', { sso_enabled: true })
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      const destination = '/user-select?source=workspace#account'
      const navigation = router.push(
        workspaceSsoReturnTo(destination, 'user-b@example.com'),
      )
      await vi.advanceTimersByTimeAsync(32_000)
      await navigation

      expect(router.currentRoute.value.name).toBe('cloud-workspace-account')
      expect(router.currentRoute.value.query.previousFullPath).toBe(
        encodeURIComponent(destination),
      )
      expect(useAuthStore().isInitialized).toBe(false)
    })

    it('opens the Workspace SSO destination while Firebase is still initializing', async ({
      router,
    }) => {
      await install(
        { userId: 'user-b', provider: 'saml.workos' },
        { sso_enabled: true },
      )
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      const destination = '/user-select?source=workspace#account'
      const navigation = router.push(
        workspaceSsoReturnTo(destination, 'user-b@example.com'),
      )
      await vi.advanceTimersByTimeAsync(32_000)
      await navigation

      expect(router.currentRoute.value.fullPath).toBe(destination)
      expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-b')
      expect(useAuthStore().isInitialized).toBe(false)
    })

    it('restores an existing SSO session on a cold Cloud route while Firebase initializes', async ({
      router,
    }) => {
      await install(
        { userId: 'user-b', provider: 'saml.workos' },
        { sso_enabled: true },
      )

      const destination = '/user-select?source=workspace#account'
      const navigation = router.push(destination)
      await vi.advanceTimersByTimeAsync(17_000)
      await navigation

      expect(router.currentRoute.value.fullPath).toBe(destination)
      expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-b')
      expect(useAuthStore().isInitialized).toBe(false)
    })

    it('keeps the error and destination from a failed Workspace SSO return while Firebase initializes', async ({
      router,
    }) => {
      await install('none', { sso_enabled: true })
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      const destination = '/user-select?source=workspace#account'
      const returned = new URL(
        workspaceSsoReturnTo(destination, 'user-b@example.com'),
        location.origin,
      )
      returned.searchParams.set('sso_error', 'SSO_IDP_ERROR')
      const navigation = router.push(
        returned.pathname + returned.search + returned.hash,
      )
      await vi.advanceTimersByTimeAsync(17_000)
      await navigation

      expect(router.currentRoute.value.name).toBe('cloud-login')
      expect(router.currentRoute.value.query).toMatchObject({
        previousFullPath: encodeURIComponent(destination),
        sso_error: 'SSO_IDP_ERROR',
      })
      expect(useAuthStore().isInitialized).toBe(false)
    })

    it('waits for a retrying SSO cookie even with a saved API key', async ({
      router,
    }) => {
      const { server } = await install('network', { sso_enabled: true })
      identity.resolve(null)
      localStorage.setItem('comfy_api_key', 'saved-key')
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()

      const returned = workspaceSsoReturnTo(
        '/user-select',
        'user-b@example.com',
      )
      const navigation = router.push(returned)
      await vi.waitFor(() => expect(methodsOfServer(server)).toContain('GET'))
      server.session = { userId: 'user-b', provider: 'saml.workos' }
      await vi.advanceTimersByTimeAsync(60_000)
      await navigation

      expect(router.currentRoute.value.fullPath).toBe('/user-select')
      expect(useCloudWebSessionStore().signedInUser?.id).toBe('user-b')
    })

    it('sends a revoked session to login, and a fresh sign-in there gets into the app without looping', async ({
      router,
    }) => {
      await install('revoked')
      identity.resolve(null)
      await expect(enterApp(router)).resolves.toBe('/cloud/login')

      await useAuthStore().login('user-a@example.com', 'password')

      await router.push('/user-select')
      expect(router.currentRoute.value.path).toBe('/user-select')
    })

    it('waits for a slow session creation after a fresh sign-in instead of bouncing to login', async ({
      router,
    }) => {
      await install('revoked')
      identity.resolve(null)
      await expect(enterApp(router)).resolves.toBe('/cloud/login')
      const fetchNow = vi.mocked(fetch).getMockImplementation()
      assert.exists(fetchNow)
      vi.mocked(fetch).mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          if (
            init?.method === 'POST' &&
            String(input).includes('/auth/session')
          ) {
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
          return fetchNow(input, init)
        },
      )

      await useAuthStore().login('user-a@example.com', 'password')
      const navigation = router.push('/user-select')
      await vi.advanceTimersByTimeAsync(2_000)
      await navigation

      expect(router.currentRoute.value.path).toBe('/user-select')
    })

    it('lets the reload after that sign-in into the app', async ({
      router,
    }) => {
      const { server } = await install('revoked')
      markInteractiveSignIn('user-a')
      const reloaded = createDisposablePinia()
      setActivePinia(reloaded.pinia)
      await refreshRemoteConfig({ useAuth: false })
      useAuthStore()
      identity.resolve(USER_A)

      await expect(enterApp(router)).resolves.toBe('/user-select')

      expect(methodsOfServer(server).filter((m) => m === 'POST')).toEqual([
        'POST',
      ])
      reloaded[Symbol.dispose]()
    })

    it('opens the requested destination after retrying a pending sign-in on reload', async ({
      router,
    }) => {
      const { server } = await install('revoked')
      identity.resolve(USER_A)
      vi.stubGlobal('opener', null)
      globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
      captureSignInHandoff()
      markInteractiveSignIn('user-a')

      const destination = '/user-select?source=workspace#account'
      const navigation = router.push({
        path: '/cloud/workspace-account',
        query: { previousFullPath: encodeURIComponent(destination) },
      })
      await vi.advanceTimersByTimeAsync(5_000)
      await navigation

      expect(methodsOfServer(server)).toContain('POST')
      expect(router.currentRoute.value.fullPath).toBe(destination)
    })

    it.for([
      { session: 'revoked' as const },
      { session: { userId: 'user-b', provider: 'saml.workos' } },
    ])(
      'retries pending sign-in after Firebase restores on a reload with session=$session',
      async ({ session }, { router }) => {
        const { server } = await install(session, { sso_enabled: true })
        vi.stubGlobal('opener', null)
        globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
        captureSignInHandoff()
        markInteractiveSignIn('user-a')

        const destination = '/user-select?source=workspace#account'
        const navigation = router.push({
          path: '/cloud/workspace-account',
          query: { previousFullPath: encodeURIComponent(destination) },
        })
        await vi.advanceTimersByTimeAsync(1_000)
        identity.resolve(USER_A)
        await vi.advanceTimersByTimeAsync(5_000)
        await navigation

        expect(methodsOfServer(server)).toContain('POST')
        expect(router.currentRoute.value.fullPath).toBe(destination)
      },
    )

    it('lets a public route through while the session read never answers', async ({
      router,
    }) => {
      await install({ userId: 'user-a' })
      identity.resolve(null)
      const fetchNow = vi.mocked(fetch).getMockImplementation()
      assert.exists(fetchNow)
      vi.mocked(fetch).mockImplementation(
        (input: RequestInfo | URL, init?: RequestInit) =>
          String(input).includes('/auth/session')
            ? new Promise<Response>(() => {})
            : fetchNow(input, init),
      )

      const navigation = router.push('/cloud/forgot-password')
      await vi.advanceTimersByTimeAsync(5_000)
      await navigation

      expect(router.currentRoute.value.path).toBe('/cloud/forgot-password')
    })

    it('lets a session-only tab in without a login page', async ({
      router,
    }) => {
      await install({ userId: 'user-a' })
      identity.resolve(null)

      await expect(enterApp(router)).resolves.toBe('/user-select')
    })

    it.for(['/user-select', '/cloud/login', '/cloud/user-check'])(
      'sends a session-only tab holding a desktop login code at %s to sign in without looping',
      async (path, { router }) => {
        await install({ userId: 'user-a' })
        identity.resolve(null)
        await router.push('/cloud/forgot-password')
        const visited = new Set<string>()
        onTestFinished(
          router.beforeEach((to) => {
            expect(visited.has(to.fullPath)).toBe(false)
            visited.add(to.fullPath)
          }),
        )

        await router.push(`${path}?desktop_login_code=dlc_${'A'.repeat(43)}`)

        expect(router.currentRoute.value.path).toBe('/cloud/login')
        expect(router.currentRoute.value.query.switchAccount).toBe('true')
        expect(
          getPreservedQueryParam(
            PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN,
            'desktop_login_code',
          ),
        ).toBe(`dlc_${'A'.repeat(43)}`)
      },
    )

    it('sends a revoked session to the login page', async ({ router }) => {
      await install('revoked')
      identity.resolve(null)

      await expect(enterApp(router)).resolves.toBe('/cloud/login')
    })

    describe('once the tab is in the app', () => {
      const stopRecording: (() => void)[] = []

      afterEach(() => {
        stopRecording.splice(0).forEach((stop) => stop())
      })

      const enterAppRecordingNavigations = async (router: Router) => {
        const { server } = await install({ userId: 'user-a' })
        identity.resolve(null)
        await expect(enterApp(router)).resolves.toBe('/user-select')
        const started: string[] = []
        const landings: string[] = []
        stopRecording.push(
          router.beforeEach((to) => {
            started.push(to.path)
          }),
          router.afterEach((to) => {
            landings.push(to.path)
          }),
        )
        return { server, started, landings }
      }

      it.for<{ name: string; session: ServerSession }>([
        { name: 'its heartbeat reads session_revoked', session: 'revoked' },
        {
          name: 'its heartbeat finds no session and no login to restore',
          session: 'none',
        },
      ])(
        'sends the tab to the login page once, keeping its path, when $name',
        async ({ session }, { router }) => {
          const { server, landings } =
            await enterAppRecordingNavigations(router)

          server.session = session
          await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)
          await vi.waitFor(() => expect(landings).toEqual(['/cloud/login']))
          await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

          expect(landings).toEqual(['/cloud/login'])
          expect(router.currentRoute.value.query.previousFullPath).toBe(
            encodeURIComponent('/user-select'),
          )
        },
      )

      it('closes the dialogs left open when the session is signed out elsewhere', async ({
        router,
      }) => {
        const { server, landings } = await enterAppRecordingNavigations(router)
        const dialogs = useDialogStore()
        dialogs.showDialog({ key: 'global-settings', component: {} })

        server.session = 'revoked'
        await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)
        await vi.waitFor(() => expect(landings).toEqual(['/cloud/login']))

        expect(dialogs.dialogStack).toEqual([])
      })

      it('leaves the navigation of a sign-out in this tab to the sign-out flow', async ({
        router,
      }) => {
        const { started } = await enterAppRecordingNavigations(router)

        await useAuthStore().logout()
        await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

        expect(started).toEqual([])
      })
    })

    it('waits out an outage instead of sending the tab to the login page', async ({
      router,
    }) => {
      const { server } = await install('network')
      identity.resolve(null)
      await router.push('/cloud/login')

      let path: string | undefined
      void router.push('/user-select').then(() => {
        path = router.currentRoute.value.path
      })
      await vi.advanceTimersByTimeAsync(3_000)
      expect(path).toBeUndefined()

      server.session = { userId: 'user-a' }
      await vi.advanceTimersByTimeAsync(60_000)
      expect(path).toBe('/user-select')
    })
  })
})

describe('signing in again after a sign-out', () => {
  const pages: Disposable[] = []
  const methodsSince = (server: ReturnType<typeof installServer>) =>
    methodsOf(server.requests)

  const startPage = async (user: User | null) => {
    const page = createDisposablePinia()
    pages.push(page)
    setActivePinia(page.pinia)
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    identity.resolve(user)
    const webSession = useCloudWebSessionStore()
    webSession.start()
    await webSession.whenReady()
    return webSession
  }

  const signInThenReload = async () => {
    const server = installServer('revoked')
    await refreshRemoteConfig({ useAuth: false })
    await startPage(null)
    server.dropPosts = true
    await useAuthStore().login('user-a@example.com', 'password')
    await vi.advanceTimersByTimeAsync(0)
    server.dropPosts = false
    server.requests.length = 0
    firebaseSignOut.mockClear()
    return server
  }

  beforeEach(() => {
    identity.reset()
    sessionStorage.clear()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    pages.splice(0).forEach((page) => page[Symbol.dispose]())
  })

  it('creates the session once on the reload after an interactive sign-in, then signs in', async () => {
    const server = await signInThenReload()

    await startPage(USER_A)

    expect(methodsSince(server)).toEqual(['POST', 'GET', 'GET'])
    expect(server.requests[0].authorization).toBe('Bearer firebase-id-token')
    expect(await webSessionSend()).toBeDefined()
    expect(firebaseSignOut).not.toHaveBeenCalled()
  })

  it('retries a pending Workspace sign-in on a second reload after a transient failure', async () => {
    const server = installServer({ userId: 'user-a' })
    await refreshRemoteConfig({ useAuth: false })
    globalThis.history.replaceState(null, '', '/?workspace_sign_in=1')
    captureSignInHandoff()
    markInteractiveSignIn('user-a')

    try {
      server.dropPosts = true
      await startPage(USER_A)
      expect(methodsSince(server)).toContain('POST')

      server.dropPosts = false
      server.requests.length = 0
      const session = await startPage(USER_A)
      expect(methodsSince(server)).toEqual(['POST', 'GET'])
      await expect(session.confirmedRestoredSignIn()).resolves.toBe(true)
      expect(takeInteractiveSignIn('user-a')).toBe(false)
    } finally {
      resolveWorkspaceAccountChoice()
    }
  })

  it('consumes the marker on the first boot', async () => {
    const server = await signInThenReload()
    await startPage(USER_A)
    server.session = 'revoked'
    server.requests.length = 0
    firebaseSignOut.mockClear()

    await startPage(USER_A)

    expect(methodsSince(server)).toEqual(['GET'])
    expect(firebaseSignOut).toHaveBeenCalledOnce()
  })

  it.for([
    {
      name: 'no marker: a genuine remote sign-out',
      mark: () => {},
      waitMs: 0,
    },
    {
      name: 'a marker for another user',
      mark: () => markInteractiveSignIn('user-b'),
      waitMs: 0,
    },
    {
      name: 'an expired marker',
      mark: () => markInteractiveSignIn('user-a'),
      waitMs: 3 * 60_000,
    },
  ])(
    'treats a revoked session as remote with $name',
    async ({ mark, waitMs }) => {
      const server = installServer('revoked')
      await refreshRemoteConfig({ useAuth: false })
      mark()
      await vi.advanceTimersByTimeAsync(waitMs)

      await startPage(USER_A)

      expect(methodsSince(server)).toEqual(['GET'])
      expect(await webSessionSend()).toBeUndefined()
      expect(firebaseSignOut).toHaveBeenCalledOnce()
    },
  )

  it('keeps the marker when a pending sign-in fails to create the session, so the next load retries', async () => {
    const server = installServer('revoked')
    const page = createDisposablePinia()
    pages.push(page)
    setActivePinia(page.pinia)
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    server.dropPosts = true
    await useAuthStore().login('user-a@example.com', 'password')
    const webSession = useCloudWebSessionStore()
    webSession.start()
    await webSession.whenReady()
    server.dropPosts = false
    await refreshRemoteConfig({ useAuth: false })
    server.requests.length = 0

    await startPage(USER_A)

    expect(methodsSince(server)).toEqual(['POST', 'GET', 'GET'])
  })

  it('rejects a marker stamped in the future', () => {
    markInteractiveSignIn('user-a')
    vi.setSystemTime(Date.now() - 60_000)

    expect(takeInteractiveSignIn('user-a')).toBe(false)
  })

  it('reads a marker back only once', () => {
    markInteractiveSignIn('user-a')

    expect([
      takeInteractiveSignIn('user-a'),
      takeInteractiveSignIn('user-a'),
    ]).toEqual([true, false])
  })
})

describe('a lapsed SSO session signs in again through SSO (sso_enabled)', () => {
  const SSO_SESSION = { userId: 'user-a', provider: 'saml.workos' }
  const FIVE_MINUTES_MS = 5 * 60_000
  const pages: Disposable[] = []
  let assign: Mock<(url: string | URL) => void>

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
    assign = vi.fn<(url: string | URL) => void>()
    vi.spyOn(window.location, 'assign').mockImplementation(assign)
  })

  afterEach(() => {
    pages.splice(0).forEach((page) => page[Symbol.dispose]())
  })

  const loadPage = async (
    router: Router,
    session: ServerSession,
    ssoEnabled = true,
  ) => {
    const page = createDisposablePinia()
    pages.push(page)
    setActivePinia(page.pinia)
    const server = installServer(session, { sso_enabled: ssoEnabled })
    await refreshRemoteConfig({ useAuth: false })
    useAuthStore()
    identity.resolve(null)
    await router.push('/cloud/login')
    return server
  }

  const visit = async (router: Router, path: string) => {
    await router.push(path)
    const { path: landed, query } = router.currentRoute.value
    return { landed, query }
  }

  const startedAt = (call: number) => {
    const url = new URL(String(assign.mock.calls[call][0]))
    return {
      path: url.pathname,
      email: url.searchParams.get('email'),
      returnTo: url.searchParams.get('return_to'),
    }
  }

  const inAppThenLapsed = async (router: Router, ssoEnabled: boolean) => {
    const server = await loadPage(router, SSO_SESSION, ssoEnabled)
    await expect(visit(router, '/user-select')).resolves.toMatchObject({
      landed: '/user-select',
    })
    const landings: string[] = []
    pages.push({
      [Symbol.dispose]: router.afterEach((to, _from, failure) => {
        if (!failure) landings.push(to.path)
      }),
    })
    server.session = 'none'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)
    return landings
  }

  describe('the sign-in telemetry', () => {
    afterEach(() => {
      ssoFlowStore.finish()
    })

    const ssoSignIns = () =>
      vi
        .mocked(useTelemetry()!.trackSsoEvent)
        .mock.calls.filter(
          ([event]) => event.name === 'app:sso_sign_in_completed',
        )

    it('reports an SSO session after an attempt this tab continued, by id only', async ({
      router,
    }) => {
      const attempt = ssoFlowStore.markContinued('cloud_login')

      await loadPage(router, SSO_SESSION)

      expect(ssoSignIns()).toEqual([
        [
          {
            name: 'app:sso_sign_in_completed',
            properties: { surface: 'cloud_login', flow_id: attempt.flowId },
          },
        ],
      ])
      expect(ssoFlowStore.current()).toBeUndefined()
      expect(useTelemetry()?.trackAuth).not.toHaveBeenCalled()
    })

    it('reports a lapse sent straight to SSO, then the SSO session it brings back', async ({
      router,
    }) => {
      await inAppThenLapsed(router, true)
      await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce())
      const [[shown]] = vi.mocked(useTelemetry()!.trackSsoEvent).mock.calls
      expect(shown).toEqual({
        name: 'app:sso_required_shown',
        properties: {
          surface: 'cloud_app',
          trigger: 'session_expired',
          presentation: 'redirect',
          flow_id: expect.any(String),
        },
      })

      await loadPage(router, SSO_SESSION)

      expect(ssoSignIns()).toEqual([
        [
          {
            name: 'app:sso_sign_in_completed',
            properties: {
              surface: 'cloud_app',
              flow_id: shown.properties.flow_id,
            },
          },
        ],
      ])
    })

    it.for<{
      name: string
      arrange: () => void
      session: ServerSession
    }>([
      {
        name: 'an SSO session with no attempt',
        arrange: () => {},
        session: SSO_SESSION,
      },
      {
        name: 'an SSO session after an attempt only shown, never continued',
        arrange: () => ssoFlowStore.start('cloud_login'),
        session: SSO_SESSION,
      },
      {
        name: 'a Google session during an attempt',
        arrange: () => ssoFlowStore.markContinued('cloud_login'),
        session: { userId: 'user-a' },
      },
    ])(
      'reports nothing for $name',
      async ({ arrange, session }, { router }) => {
        arrange()

        await loadPage(router, session)

        expect(ssoSignIns()).toEqual([])
      },
    )
  })

  describe('the hint', () => {
    it.for<{
      name: string
      session: ServerSession
      ssoEnabled: boolean
      hint: { email: string } | null
    }>([
      {
        name: 'an SSO session leaves its email',
        session: SSO_SESSION,
        ssoEnabled: true,
        hint: { email: 'user-a@example.com' },
      },
      {
        name: 'an OIDC SSO session leaves its email',
        session: { userId: 'user-a', provider: 'oidc.workos' },
        ssoEnabled: true,
        hint: { email: 'user-a@example.com' },
      },
      {
        name: 'a Google session clears an earlier SSO hint',
        session: { userId: 'user-a' },
        ssoEnabled: true,
        hint: null,
      },
    ])('$name', async ({ session, ssoEnabled, hint }, { router }) => {
      localStorage.setItem(
        'Comfy.WebSession.SsoHint',
        JSON.stringify({ email: 'earlier@example.com' }),
      )

      await loadPage(router, session, ssoEnabled)

      expect(readSsoHint()).toEqual(hint)
    })

    it('with sso_enabled off an SSO session leaves nothing', async ({
      router,
    }) => {
      await loadPage(router, SSO_SESSION, false)

      expect(readSsoHint()).toBeNull()
    })

    it('is cleared by a sign-out in this tab', async ({ router }) => {
      await loadPage(router, SSO_SESSION)
      expect(readSsoHint()).not.toBeNull()

      await useAuthStore().logout()

      expect(readSsoHint()).toBeNull()
    })

    it('is cleared when the session is revoked', async ({ router }) => {
      const server = await loadPage(router, SSO_SESSION)
      await visit(router, '/user-select')

      server.session = 'revoked'
      await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

      expect(readSsoHint()).toBeNull()
    })
  })

  it('sends a tab whose SSO session lapses under it to SSO, returning to its page', async ({
    router,
  }) => {
    const landings = await inAppThenLapsed(router, true)

    await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce())
    expect(startedAt(0)).toEqual({
      path: '/api/auth/sso/start',
      email: 'user-a@example.com',
      returnTo: '/user-select',
    })
    expect(landings).toEqual([])
  })

  it('preserves safe mode and the Open Cloud destination on automatic SSO re-entry', async ({
    router,
  }) => {
    const originalUrl = window.location.href
    const destination = '/?workspace=workspace-a&workspace_open=1#graph'
    window.history.replaceState(
      null,
      '',
      '/?workspace=workspace-a&workspace_open=1&safe=1#graph',
    )
    captureSafeExtensionBoot()
    onTestFinished(() => {
      window.history.replaceState(null, '', '/')
      captureSafeExtensionBoot()
      window.history.replaceState(null, '', originalUrl)
    })
    rememberSignedInSession({
      id: 'user-a',
      email: 'ada@acme.com',
      emailVerified: true,
      signInProvider: 'saml.workos',
    })

    await loadPage(router, 'none')
    await visit(router, destination)

    expect(assign).toHaveBeenCalledOnce()
    expect(startedAt(0)).toEqual({
      path: '/api/auth/sso/start',
      email: 'ada@acme.com',
      returnTo: '/?workspace=workspace-a&workspace_open=1&safe=1#graph',
    })
  })

  it('does not redirect when the re-entry attempt cannot be recorded', async ({
    router,
  }) => {
    rememberSignedInSession({
      id: 'user-a',
      email: 'ada@acme.com',
      emailVerified: true,
      signInProvider: 'saml.workos',
    })
    vi.spyOn(safeSessionStorage, 'setItem').mockReturnValue('failed')

    await loadPage(router, 'none')
    await expect(visit(router, '/user-select')).resolves.toMatchObject({
      landed: '/cloud/login',
    })

    expect(assign).not.toHaveBeenCalled()
  })

  it('with sso_enabled off sends that tab to the plain login page', async ({
    router,
  }) => {
    const landings = await inAppThenLapsed(router, false)

    await vi.waitFor(() => expect(landings).toEqual(['/cloud/login']))
    expect(router.currentRoute.value.query.sso).toBeUndefined()
    expect(assign).not.toHaveBeenCalled()
  })

  it('redirects a reload once per tab per five minutes, then opens the SSO entry instead', async ({
    router,
  }) => {
    rememberSignedInSession({
      id: 'user-a',
      email: 'ada@acme.com',
      emailVerified: true,
      signInProvider: 'saml.workos',
    })

    await loadPage(router, 'none')
    await expect(visit(router, '/user-select')).resolves.toMatchObject({
      landed: '/cloud/login',
    })
    expect(assign).toHaveBeenCalledOnce()
    expect(startedAt(0).email).toBe('ada@acme.com')

    await loadPage(router, 'none')
    await expect(visit(router, '/user-select')).resolves.toEqual({
      landed: '/cloud/login',
      query: {
        previousFullPath: encodeURIComponent('/user-select'),
        sso: 'open',
      },
    })
    expect(assign).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(FIVE_MINUTES_MS)
    await loadPage(router, 'none')
    await visit(router, '/user-select')
    expect(assign).toHaveBeenCalledTimes(2)
  })

  it('shows the login page with the error when SSO comes back with sso_error', async ({
    router,
  }) => {
    rememberSignedInSession({
      id: 'user-a',
      email: 'ada@acme.com',
      emailVerified: true,
      signInProvider: 'saml.workos',
    })
    await loadPage(router, 'none')

    const { landed, query } = await visit(
      router,
      '/user-select?sso_error=SSO_IDP_ERROR',
    )

    expect(landed).toBe('/cloud/login')
    expect(query.sso_error).toBe('SSO_IDP_ERROR')
    expect(query.sso).toBeUndefined()
    expect(assign).not.toHaveBeenCalled()
  })

  it.for([{ ssoEnabled: true }, { ssoEnabled: false }])(
    'sends a visitor with no hint and no session to the plain login page (sso_enabled $ssoEnabled)',
    async ({ ssoEnabled }, { router }) => {
      await loadPage(router, 'none', ssoEnabled)

      await expect(visit(router, '/user-select')).resolves.toEqual({
        landed: '/cloud/login',
        query: { previousFullPath: encodeURIComponent('/user-select') },
      })
      expect(assign).not.toHaveBeenCalled()
    },
  )

  it('sends a tab whose Google session lapses under it to the plain login page', async ({
    router,
  }) => {
    const server = await loadPage(router, { userId: 'user-a' })
    await visit(router, '/user-select')

    server.session = 'none'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)

    await vi.waitFor(() =>
      expect(router.currentRoute.value.path).toBe('/cloud/login'),
    )
    expect(router.currentRoute.value.query).toEqual({
      previousFullPath: encodeURIComponent('/user-select'),
    })
    expect(assign).not.toHaveBeenCalled()
  })

  it('sends a tab that signed out here to the plain login page', async ({
    router,
  }) => {
    await loadPage(router, SSO_SESSION)
    await visit(router, '/user-select')

    await useAuthStore().logout()
    await router.push('/cloud/login')
    const { query } = await visit(router, '/user-select')

    expect(query.sso).toBeUndefined()
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('an SSO account with no Firebase login (sso_enabled)', () => {
  const STALE_API_KEY = 'stale-api-key'

  const install = async (
    session: ServerSession,
    { sso, apiKey }: { sso: boolean; apiKey: boolean },
  ) => {
    const server = installServer(session, { sso_enabled: sso })
    await refreshRemoteConfig({ useAuth: false })
    if (apiKey) localStorage.setItem('comfy_api_key', STALE_API_KEY)
    const authStore = useAuthStore()
    identity.resolve(null)
    return { server, authStore }
  }

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  it.for<{
    name: string
    sso: boolean
    session: ServerSession
    sessionReads: string[]
    onSession: boolean
    sessionOnlyUserId: string | undefined
  }>([
    {
      name: 'SSO on: a signed-in session wins over the key',
      sso: true,
      session: { userId: 'user-a' },
      sessionReads: ['GET', 'GET'],
      onSession: true,
      sessionOnlyUserId: 'user-a',
    },
    {
      name: 'SSO on: no session falls back to the key',
      sso: true,
      session: 'none',
      sessionReads: ['GET'],
      onSession: false,
      sessionOnlyUserId: undefined,
    },
    {
      name: 'SSO on: a revoked session falls back to the key',
      sso: true,
      session: 'revoked',
      sessionReads: ['GET'],
      onSession: false,
      sessionOnlyUserId: undefined,
    },
    {
      name: 'SSO off: the key wins without reading the session',
      sso: false,
      session: { userId: 'user-a' },
      sessionReads: [],
      onSession: false,
      sessionOnlyUserId: undefined,
    },
  ])(
    'boot with a stored API key: $name',
    async ({ sso, session, sessionReads, onSession, sessionOnlyUserId }) => {
      const { server, authStore } = await install(session, {
        sso,
        apiKey: true,
      })

      await expect(cloudSignIn()).resolves.toBe('signed_in')

      expect(methodsOf(server.requests)).toEqual(sessionReads)
      expect(useCloudWebSessionStore().isActive()).toBe(onSession)
      expect(authStore.sessionOnlyUser?.id).toBe(sessionOnlyUserId)
      expect(useCurrentUser().isApiKeyLogin.value).toBe(!onSession)
    },
  )

  it.for([
    { name: 'a stored API key', apiKey: true },
    { name: 'no stored API key', apiKey: false },
  ])(
    'SSO on: a session-only tab with $name enters the app as the session user',
    async ({ apiKey }, { router }) => {
      const { authStore } = await install(
        { userId: 'user-a' },
        { sso: true, apiKey },
      )
      await router.push('/cloud/login')

      await router.push('/user-select')

      expect(router.currentRoute.value.path).toBe('/user-select')
      expect(authStore.sessionOnlyUser?.id).toBe('user-a')
      expect(authStore.userId).toBe('user-a')
      expect(useCurrentUser().isApiKeyLogin.value).toBe(false)
    },
  )

  it.for([
    { sso: true, sessionOnlyUserId: 'user-a' },
    { sso: false, sessionOnlyUserId: undefined },
  ])(
    'the session user is the session-only identity only with SSO on ($sso)',
    async ({ sso, sessionOnlyUserId }) => {
      const { authStore } = await install(
        { userId: 'user-a' },
        { sso, apiKey: false },
      )
      await bootCloudIdentity()

      expect(authStore.sessionOnlyUser?.id).toBe(sessionOnlyUserId)

      identity.signIn(USER_A)
      expect(authStore.sessionOnlyUser).toBeUndefined()
    },
  )

  describe('the onboarding survey', () => {
    const bootSessionOnlyTab = async (sso: boolean) => {
      const { server } = await install(
        { userId: 'user-a' },
        { sso, apiKey: false },
      )
      await bootCloudIdentity()
      return server
    }

    it.for([
      { sso: true, status: 'stored' },
      { sso: false, status: 'cancelled' },
    ])(
      'is stored for the session user only with SSO on ($sso)',
      async ({ sso, status }) => {
        await bootSessionOnlyTab(sso)
        const observers = identity.userObservers.size

        const submission = submitSurvey({ q1: 'a' }, 'user-a')
        expect(identity.userObservers.size).toBe(observers + 1)
        identity.resolve(null)

        await expect(submission).resolves.toMatchObject({ status })
      },
    )

    it('is not stored once the session moves to another account', async () => {
      const server = await bootSessionOnlyTab(true)
      const fetchNow = vi.mocked(fetch).getMockImplementation()
      assert.exists(fetchNow)
      let releaseSettings: () => void = () => {}
      vi.mocked(fetch).mockImplementation(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).includes('/settings')) {
            await new Promise<void>((resolve) => (releaseSettings = resolve))
          }
          return fetchNow(input, init)
        },
      )

      const submission = submitSurvey({ q1: 'a' }, 'user-a')
      server.session = { userId: 'user-b' }
      await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS)
      releaseSettings()

      await expect(submission).resolves.toMatchObject({ status: 'cancelled' })
    })
  })
})

describe('an SSO session with no Firebase login reaching Firebase-only paths', () => {
  const STORED_API_KEY = 'stored-api-key'

  beforeEach(() => {
    identity.reset()
    firebaseSignOut.mockReset()
    firebaseSignOut.mockImplementation(async () => identity.signOut())
    vi.spyOn(api, 'resetSocket').mockResolvedValue()
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue()
  })

  afterEach(() => {
    localStorage.clear()
    clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN)
  })

  it.for([
    { sso: true, provider: 'saml.workos', inApp: true, code: 'S' },
    { sso: true, provider: 'oidc.workos', inApp: true, code: 'O' },
    { sso: true, provider: 'google.com', inApp: false, code: 'G' },
    { sso: false, provider: 'saml.workos', inApp: false, code: 'F' },
  ])(
    'a pending desktop login code on a $provider session-only tab (sso_enabled $sso)',
    async ({ sso, provider, inApp, code }, { router }) => {
      const desktopCode = `dlc_${code.repeat(43)}`
      installServer({ userId: 'user-a', provider }, { sso_enabled: sso })
      await refreshRemoteConfig({ useAuth: false })
      useAuthStore()
      identity.resolve(null)
      await router.push('/cloud/login')

      await router.push(`/user-select?desktop_login_code=${desktopCode}`)

      const { path, query } = router.currentRoute.value
      const ssoNotice = useToast().toasts.filter(
        (toast) =>
          'title' in toast &&
          toast.title ===
            "Desktop sign-in isn't available for SSO accounts yet",
      )
      expect({
        path,
        switchAccount: query.switchAccount,
        noticed: ssoNotice.length,
        stashedCode: getPreservedQueryParam(
          PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN,
          'desktop_login_code',
        ),
      }).toEqual(
        inApp
          ? {
              path: '/user-select',
              switchAccount: undefined,
              noticed: 1,
              stashedCode: undefined,
            }
          : {
              path: '/cloud/login',
              switchAccount: 'true',
              noticed: 0,
              stashedCode: desktopCode,
            },
      )
    },
  )

  describe('the legacy auth getters', () => {
    it.for([
      { sso: true, header: 'Bearer session-jwt-1', token: 'session-jwt-1' },
      { sso: false, header: undefined, token: undefined },
    ])(
      'authorize a session-only tab on the session first (sso_enabled $sso)',
      async ({ sso, header, token }) => {
        installIngest({ sso_enabled: sso })
        await refreshRemoteConfig({ useAuth: false })
        const authStore = useAuthStore()
        identity.resolve(null)
        await bootCloudIdentity()
        expect(authStore.sessionUser?.id).toBe('user-a')

        const expectedHeader = header ? { Authorization: header } : null
        expect(await authStore.getAuthHeader()).toEqual(expectedHeader)
        expect(await authStore.getWorkspaceAuthHeader()).toEqual(expectedHeader)
        expect(await authStore.getAuthToken()).toBe(token)
      },
    )
  })

  const signInWithFirebase = async () => {
    await useAuthStore().login('user-a@example.com', 'password')
  }
  const signInWithSessionOnly = async () => {
    identity.resolve(null)
  }

  it.for([
    { sso: true, login: 'session', signIn: signInWithSessionOnly },
    { sso: true, login: 'firebase', signIn: signInWithFirebase },
    { sso: false, login: 'firebase', signIn: signInWithFirebase },
  ])(
    'a stored API key does not outlive a $login sign-out on Cloud (sso_enabled $sso)',
    async ({ sso, signIn }) => {
      installServer({ userId: 'user-a' }, { sso_enabled: sso })
      await refreshRemoteConfig({ useAuth: false })
      localStorage.setItem('comfy_api_key', STORED_API_KEY)
      const authStore = useAuthStore()
      await signIn()
      await bootCloudIdentity()
      expect(authStore.isAuthenticated).toBe(true)

      await authStore.logout()

      expect(authStore.isAuthenticated).toBe(false)
      expect(useApiKeyAuthStore().getApiKey()).toBeNull()
    },
  )
})
