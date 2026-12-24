import type { RequestAuthorizer } from '@comfyorg/account-core/requestAuth'
import { createRequestAuthorizer } from '@comfyorg/account-core/requestAuth'
import type {
  SessionTokenFailure,
  SessionTokenResult,
} from '@comfyorg/account-core/sessionTokenMint'
import {
  createSessionTokenMint,
  SessionTokenError,
} from '@comfyorg/account-core/sessionTokenMint'
import { webSessionTelemetryHooks } from '@comfyorg/account-core/telemetry'
import {
  createWebCrossTabRefreshPort,
  createWebVisibilityPort,
} from '@comfyorg/account-core/web'
import type {
  WebSession,
  WebSessionCommandResult,
  WebSessionErrorCode,
  WebSessionFailure,
  WebSessionOptions,
  WebSessionResult,
} from '@comfyorg/account-core/webSession'
import {
  classifyWebSessionFailure,
  readWebSession,
  revokeAllWebSessions,
} from '@comfyorg/account-core/webSession'
import type {
  RememberedLogin,
  WebSessionAccountChange,
  WebSessionIdentity,
  WebSessionIdentityState,
  WebSessionSharedMessage,
} from '@comfyorg/account-core/webSessionIdentity'
import { createWebSessionIdentity } from '@comfyorg/account-core/webSessionIdentity'
import {
  awaitWithAbort,
  createTimeoutSignal,
} from '@comfyorg/api-client/abortSignal'
import type { WebSessionRequestScope } from '@comfyorg/api-client/webSessionFetch'
import {
  fetchOnWebSession,
  provideWebSessionRequests,
  WebSessionTokenError,
} from '@comfyorg/api-client/webSessionFetch'
import { zGetUserResponse } from '@comfyorg/ingest-types/zod'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createEventHook, until } from '@vueuse/core'
import type { User } from 'firebase/auth'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { getDesktopInstallId } from '@/platform/auth/session/desktopInstallId'
import {
  clearInteractiveSignIn,
  markInteractiveSignIn,
  takeInteractiveSignIn,
} from '@/platform/auth/session/interactiveSignInMarker'
import {
  forgetSsoHint,
  isSsoSession,
  rememberSignedInSession,
} from '@/platform/auth/session/ssoReentryStorage'
import { webSessionUser } from '@/platform/auth/session/webSessionUser'
import { needsWorkspaceAccountChoice } from '@/platform/auth/session/workspaceSignInHandoff'
import { presentSsoRequired } from '@/platform/auth/sso/ssoRequired'
import {
  endSsoFlow,
  trackSsoSignInCompleted,
} from '@/platform/auth/sso/ssoTelemetry'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { reportBackendResponse } from '@/platform/cloud/maintenance/maintenanceStore'
import { isCloud } from '@/platform/distribution/types'
import {
  abortWorkflowStorageAuthFence,
  fenceWorkflowStorageForAuthState,
} from '@/platform/workflow/persistence/base/storageIO'
import type { WorkflowStorageAuthFence } from '@/platform/workflow/persistence/base/storageIO'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

interface InteractiveSignIn {
  readonly uid: string
  readonly getProof: () => Promise<string>
}

type Phase = WebSessionIdentityState['phase']

/** Why this tab holds no session; `lapsed` is the server's, not a person's, doing. */
export type WebSessionEnd =
  | 'lapsed'
  | 'signed_out_here'
  | 'revoked'
  | 'restore_failed'

const BOOTING_PHASES: ReadonlySet<Phase> = new Set([
  'idle',
  'reading',
  'restoring',
])
const UNDECIDED_PHASES: ReadonlySet<Phase> = new Set([
  ...BOOTING_PHASES,
  'retry_wait',
])
const RECONNECTING_AFTER_MS = 10_000

type TokenFailureMessageKey =
  `auth.webSession.token.${keyof (typeof enMessages)['auth']['webSession']['token']}`

const TOKEN_FAILURE_COPY: Readonly<
  Record<WebSessionErrorCode, TokenFailureMessageKey>
> = {
  NO_SESSION: 'auth.webSession.token.ended',
  SESSION_EXPIRED: 'auth.webSession.token.ended',
  SESSION_REVOKED: 'auth.webSession.token.ended',
  IDENTITY_CHANGED: 'auth.webSession.token.identityChanged',
  SESSION_UNAVAILABLE: 'auth.webSession.token.unavailable',
  CSRF_STALE: 'auth.webSession.token.refused',
  WORKSPACE_ACCESS_DENIED: 'auth.webSession.token.workspaceDenied',
  SESSION_REQUEST_REFUSED: 'auth.webSession.token.refused',
  SSO_REQUIRED: 'auth.webSession.token.refused',
}

export function webSessionFailureMessage(code: WebSessionErrorCode): string {
  if (code === 'SSO_REQUIRED' && useFeatureFlags().flags.ssoEnabled) {
    return t('auth.webSession.token.ssoRequired')
  }
  return t(TOKEN_FAILURE_COPY[code])
}

const LIFECYCLE_RACES: ReadonlySet<WebSessionErrorCode> = new Set([
  'NO_SESSION',
  'IDENTITY_CHANGED',
])

async function whenSettled(
  identity: WebSessionIdentity,
  unsettled: ReadonlySet<Phase>,
): Promise<void> {
  let stop = () => {}
  await new Promise<void>((resolve) => {
    stop = identity.subscribe((state) => {
      if (!unsettled.has(state.phase)) resolve()
    })
  })
  stop()
}

function resetForAccountChange(change: WebSessionAccountChange): void {
  useWorkspaceAuthStore().clearWorkspaceContext()
  useTeamWorkspaceStore().resetForIdentityChange()
  void api.resetSocket()
  if (change.reason !== 'user_changed') return
  useToast().info(t('auth.accountChanged.title'), {
    description: t('auth.accountChanged.detail', {
      email: change.session.user.email,
    }),
    duration: 8000,
  })
}

function selectedWorkspaceId(): string | undefined {
  const { currentWorkspace, deniedWorkspaceId } = useWorkspaceAuthStore()
  return currentWorkspace?.id ?? deniedWorkspaceId ?? undefined
}

const SESSION_REQUEST_TIMEOUT_MS = 15_000
const LINKED_FIREBASE_UID_KEY = 'Comfy.WebSession.LinkedFirebaseUid'

async function resolveCloudUser(
  proof: string,
  signal: AbortSignal,
): Promise<{ id: string } | WebSessionFailure> {
  const response = await fetch(api.apiURL('/user'), {
    credentials: 'omit',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${proof}` },
    signal,
  })
  const body: unknown = await response.json().catch(() => undefined)
  if (!response.ok) return classifyWebSessionFailure(response.status, body)
  const user = zGetUserResponse.safeParse(body)
  return user.success && user.data.id
    ? { id: user.data.id }
    : { status: 'error', code: 'SESSION_UNAVAILABLE', retryable: true }
}

function sessionOptions(): WebSessionOptions {
  return {
    apiBaseUrl: api.apiURL(''),
    fetchImpl: async (input, init) => {
      const response = await fetch(input, init)
      reportBackendResponse(response)
      return response
    },
    timeoutMs: SESSION_REQUEST_TIMEOUT_MS,
  }
}

/** One read of the session cookie that leaves the page load undecided. */
export async function readsSignedInWebSession({
  requireSso = false,
}: { requireSso?: boolean } = {}): Promise<boolean> {
  const result = await readWebSession(sessionOptions())
  return (
    result.status === 'ok' && (!requireSso || isSsoSession(result.session.user))
  )
}

function createCloudIdentity(
  rememberedUserId: RememberedLogin['currentUserId'],
  onAccountChanged: (change: WebSessionAccountChange) => void,
): WebSessionIdentity {
  const visibility = createWebVisibilityPort()
  const crossTab = createWebCrossTabRefreshPort<WebSessionSharedMessage>()
  let currentAuthFence:
    | { epoch: number; owner: WorkflowStorageAuthFence }
    | undefined
  return createWebSessionIdentity({
    session: sessionOptions(),
    principal: {
      kind: 'account',
      rememberedLogin: {
        currentUserId: rememberedUserId,
        getProof: async () => {
          const user = firebaseIdentity.currentUser()
          return user
            ? awaitWithAbort(
                user.getIdToken(),
                createTimeoutSignal(SESSION_REQUEST_TIMEOUT_MS),
              )
            : null
        },
        signOutLocally: async () => {
          if (firebaseIdentity.currentUser()) await firebaseIdentity.signOut()
        },
      },
    },
    origin: window.location.origin,
    onAccountChanged: (change) => {
      if (change.reason === 'user_changed' || change.outcome === 'revoked') {
        currentAuthFence = {
          epoch: change.epoch,
          owner: fenceWorkflowStorageForAuthState(),
        }
      }
      onAccountChanged(change)
    },
    onLocalSignOutFailed: (error, { epoch }) => {
      reportError(error, {
        surface: 'auth',
        errorType: 'failure_signing_out_revoked_web_session_locally',
        level: 'error',
        tags: { outcome: 'degraded' },
      })
      if (currentAuthFence?.epoch === epoch) {
        abortWorkflowStorageAuthFence(currentAuthFence.owner)
        currentAuthFence = undefined
      }
    },
    ...webSessionTelemetryHooks((event) =>
      useTelemetry()?.trackWebSessionEvent(event),
    ),
    ...(visibility && {
      heartbeat: { visibility, ...(crossTab && { crossTab }) },
    }),
  })
}

/** The cloud app's side of the shared web session, started once per page load on the Cloud build. */
export const useCloudWebSessionStore = defineStore('cloudWebSession', () => {
  let decided = false
  let identity: WebSessionIdentity | null = null
  let ready: Promise<void> = Promise.resolve()
  let creating:
    | {
        signIn: InteractiveSignIn
        result: Promise<WebSessionResult | null>
      }
    | undefined
  let decidedForRequests: Promise<void> = Promise.resolve()
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let pendingSignIn: InteractiveSignIn | null = null
  let verifiedIdentity: { uid: string; cloudId: string } | undefined
  let unverifiedLinkedUid: string | undefined
  let restoredSignIn: InteractiveSignIn | undefined
  let releaseRequests = () => {}
  let signingOut = false
  let signedOutHere = false
  let rebuiltFromRememberedLogin = false
  const signedOutElsewhere = createEventHook()
  const state = shallowRef<WebSessionIdentityState>({ phase: 'idle' })
  const signedInUser = computed(() =>
    state.value.phase === 'signed_in' ? state.value.session.user : undefined,
  )

  watch(
    () =>
      signedInUser.value?.id &&
      JSON.stringify([signedInUser.value.id, selectedWorkspaceId()]),
    (socketScope) => {
      if (socketScope) void api.reconnectSocket()
    },
  )

  // A unified credential from a token-rail fallback would adopt a sibling's
  // token and overwrite the workspace this tab's session requests carry.
  watch(
    () => signedInUser.value?.id,
    (userId) => {
      if (userId) useWorkspaceAuthStore().clearUnifiedContext()
    },
  )

  const reconnecting = shallowRef(false)
  const readsFailing = computed(
    () => 'failures' in state.value && state.value.failures > 0,
  )

  watch(readsFailing, (failing) => {
    clearTimeout(reconnectTimer)
    reconnecting.value = false
    if (failing) {
      reconnectTimer = setTimeout(() => {
        reconnecting.value = true
      }, RECONNECTING_AFTER_MS)
    }
  })

  onScopeDispose(() => {
    clearTimeout(reconnectTimer)
    releaseRequests()
    identity?.dispose()
  })

  async function signInWithVerifiedProof(
    session: WebSessionIdentity,
    signIn: InteractiveSignIn,
  ): Promise<WebSessionResult> {
    const isCurrent = () => creating?.signIn === signIn
    const signal = createTimeoutSignal(SESSION_REQUEST_TIMEOUT_MS)
    const proof = await awaitWithAbort(signIn.getProof(), signal)
    const user = await awaitWithAbort(resolveCloudUser(proof, signal), signal)
    if (!('id' in user)) return user
    if (!isCurrent()) {
      return { status: 'error', code: 'IDENTITY_CHANGED', retryable: false }
    }
    const cloudId = user.id
    const result = await session.signedIn(async () => proof, {
      expectedUserId: cloudId,
    })
    if (result.status === 'ok' && isCurrent()) {
      rememberVerifiedIdentity(signIn.uid, cloudId)
    }
    return result
  }

  function rememberVerifiedIdentity(uid: string, cloudId: string): void {
    verifiedIdentity = { uid, cloudId }
    unverifiedLinkedUid = undefined
    if (uid !== cloudId)
      safeSessionStorage.setItem(LINKED_FIREBASE_UID_KEY, uid)
    else safeSessionStorage.removeItem(LINKED_FIREBASE_UID_KEY)
  }

  function rememberedUserId(): string | null {
    const uid = firebaseIdentity.currentUser()?.uid
    if (verifiedIdentity && verifiedIdentity.uid === uid) {
      return verifiedIdentity.cloudId
    }
    return uid === unverifiedLinkedUid ? null : (uid ?? null)
  }

  async function verifyRememberedUserId(
    sessionUserId: string | null,
  ): Promise<string | null | undefined> {
    const user = firebaseIdentity.currentUser()
    if (!user) return null
    if (verifiedIdentity?.uid === user.uid) return verifiedIdentity.cloudId
    if (sessionUserId === user.uid) {
      unverifiedLinkedUid = undefined
      return user.uid
    }
    if (
      sessionUserId === null &&
      unverifiedLinkedUid !== user.uid &&
      safeSessionStorage.getItem(LINKED_FIREBASE_UID_KEY) !== user.uid
    ) {
      return user.uid
    }

    const signal = createTimeoutSignal(SESSION_REQUEST_TIMEOUT_MS)
    const verified = await awaitWithAbort(
      user.getIdToken().then((proof) => resolveCloudUser(proof, signal)),
      signal,
    ).catch(() => undefined)
    if (firebaseIdentity.currentUser()?.uid !== user.uid) return undefined
    if (verified && 'id' in verified) {
      rememberVerifiedIdentity(user.uid, verified.id)
      return verified.id
    }
    unverifiedLinkedUid = !verified || verified.retryable ? user.uid : undefined
    return unverifiedLinkedUid === user.uid ? undefined : user.uid
  }

  async function createSession(
    session: WebSessionIdentity,
    signIn: InteractiveSignIn,
  ): Promise<WebSessionResult | null> {
    const pending = (
      needsWorkspaceAccountChoice()
        ? signInWithVerifiedProof(session, signIn)
        : session.signedIn(signIn.getProof)
    ).catch(() => null)
    const creation = { signIn, result: pending }
    creating = creation
    const result = await pending
    if (result?.status === 'ok') {
      if (creating === creation) clearInteractiveSignIn()
      return result
    }
    reportError(new Error('Web session creation failed'), {
      surface: 'auth',
      errorType: 'session_cookie_creation_failure',
      level: 'warning',
    })
    return result
  }

  async function whenSessionCreated() {
    const result = await creating?.result
    return result?.status === 'error' ? result.code : undefined
  }

  async function confirmedInteractiveSignIn(
    firebaseUid: string,
  ): Promise<boolean> {
    const creation = creating
    if (creation?.signIn.uid !== firebaseUid) return false
    const result = await creation.result
    return (
      creating === creation &&
      result?.status === 'ok' &&
      result.session.user.id === signedInUser.value?.id
    )
  }

  async function bootAfter(
    session: WebSessionIdentity,
    signIn: InteractiveSignIn | null,
  ): Promise<void> {
    const user = firebaseIdentity.currentUser()
    const reloaded =
      !signIn &&
      user &&
      takeInteractiveSignIn(user.uid, {
        keepUntilConfirmed: needsWorkspaceAccountChoice(),
      })
    const interactive =
      signIn ??
      (reloaded ? { uid: user.uid, getProof: () => user.getIdToken() } : null)
    if (interactive && interactive.uid === user?.uid) {
      if (reloaded) restoredSignIn = interactive
      await createSession(session, interactive)
    }
    session.boot()
  }

  /** Starts the session for this page load; true on the Cloud build. */
  function start(): boolean {
    if (decided) return identity !== null
    decided = true
    if (!isCloud) return false
    const session = createCloudIdentity(verifyRememberedUserId, (change) => {
      resetForAccountChange(change)
      if (signingOut) return
      if (change.reason === 'signed_out') {
        void signedOutElsewhere.trigger()
      }
    })
    identity = session
    session.subscribe((next) => {
      state.value = next
      if (next.phase === 'restoring') rebuiltFromRememberedLogin = true
      webSessionUser.value =
        next.phase === 'signed_in' ? next.session.user : undefined
      followSsoHint(next)
    })
    const mint = createSessionTokenMint({
      ...sessionOptions(),
      getSession: currentSession,
    })
    const authorize = createRequestAuthorizer({
      getWorkspaceToken: mint.getWorkspaceToken,
      getInstallId: getDesktopInstallId,
    })
    releaseRequests = provideWebSessionRequests({
      refreshSession: async () => {
        await session.refresh()
        await whenDecided()
      },
      scope: requestScope,
      workspaceId: () => (currentSession() ? selectedWorkspaceId() : undefined),
      send: (url, init, scope) => send(url, init, scope, authorize),
      ingestHeaders: async ({ session, workspaceId }, method) => {
        const { headers } = await authorize(
          { kind: 'session', session },
          { target: 'ingest', method, workspaceId },
        )
        return headers
      },
      workspaceToken: async (scope) =>
        settleScopedToken(scope, await mint.mint(scope.workspaceId)),
      remintWorkspaceToken: async (scope) =>
        settleScopedToken(scope, await mint.remint(scope.workspaceId)),
      authorizeResource: async ({ session }) => {
        try {
          const { headers } = await authorize(
            { kind: 'session', session },
            { target: 'resource', method: 'POST' },
          )
          return headers
        } catch (error) {
          if (!(error instanceof SessionTokenError)) throw error
          const { failure } = error
          if (
            failure.httpStatus !== 401 &&
            !LIFECYCLE_RACES.has(failure.code)
          ) {
            reportError(error, {
              surface: 'auth',
              errorType: 'auth_session_token_mint_failure',
              level: 'warning',
              tags: { code: failure.code, http_status: failure.httpStatus },
            })
          }
          if (failure.code === 'SSO_REQUIRED') {
            presentSsoRequired('session_refused', { email: session.user.email })
          }
          throw new WebSessionTokenError(
            error,
            webSessionFailureMessage(failure.code),
          )
        }
      },
    })
    ready = whenSettled(session, BOOTING_PHASES)
    decidedForRequests = whenSettled(session, UNDECIDED_PHASES)
    void bootAfter(session, pendingSignIn)
    pendingSignIn = null
    return true
  }

  function followSsoHint(next: WebSessionIdentityState): void {
    if (next.phase === 'signed_in') {
      signedOutHere = false
      if (useFeatureFlags().flags.ssoEnabled) {
        rememberSignedInSession(next.session.user)
        if (isSsoSession(next.session.user)) {
          trackSsoSignInCompleted()
        }
      }
    } else if (next.phase === 'signed_out' && next.outcome === 'revoked') {
      forgetSsoHint()
    }
  }

  function sessionEnd(): WebSessionEnd | undefined {
    const current = identity?.getState()
    if (current?.phase !== 'signed_out') return undefined
    if (signedOutHere) return 'signed_out_here'
    return current.outcome === 'signed_out' ? 'lapsed' : current.outcome
  }

  /** Only after an interactive sign-in; a token refresh never calls this. */
  function signedInInteractively(user: User): void {
    const signIn = { uid: user.uid, getProof: () => user.getIdToken() }
    endSsoFlow()
    if (isCloud) markInteractiveSignIn(user.uid)
    if (identity) void createSession(identity, signIn)
    else if (!decided) pendingSignIn = signIn
  }

  async function signOut(): Promise<void> {
    creating = undefined
    verifiedIdentity = undefined
    unverifiedLinkedUid = undefined
    restoredSignIn = undefined
    safeSessionStorage.removeItem(LINKED_FIREBASE_UID_KEY)
    pendingSignIn = null
    clearInteractiveSignIn()
    forgetSsoHint()
    signedOutHere = true
    signingOut = true
    const result = await identity?.signOut().finally(() => {
      signingOut = false
    })
    if (result === undefined || result.status === 'ok') return
    const error = new Error(`Session cookie deletion failed: ${result.code}`)
    reportError(error, {
      surface: 'auth',
      errorType: 'auth_session_cookie_delete_failed',
      level: 'error',
      tags: { failure_code: result.code, outcome: 'degraded' },
    })
  }

  async function revokeAllSessions(): Promise<WebSessionCommandResult> {
    const session = currentSession()
    if (!session) {
      return { status: 'error', code: 'NO_SESSION', retryable: false }
    }
    return revokeAllWebSessions(sessionOptions(), session.csrfToken)
  }

  function currentSession(): WebSession | undefined {
    const state = identity?.getState()
    return state?.phase === 'signed_in' ? state.session : undefined
  }

  /** The epoch moves on every account change, so it pins the scope's user. */
  function staleScopeFailure(
    scope: WebSessionRequestScope,
  ): SessionTokenFailure | undefined {
    if (!currentSession()) {
      return { status: 'error', code: 'NO_SESSION', retryable: false }
    }
    if (identity?.getEpoch() === scope.epoch) return undefined
    return { status: 'error', code: 'IDENTITY_CHANGED', retryable: false }
  }

  function settleScopedToken(
    scope: WebSessionRequestScope,
    result: SessionTokenResult,
  ): SessionTokenResult {
    const stale = staleScopeFailure(scope)
    if (stale) return stale
    dropRefusedWorkspace(scope, result)
    return result
  }

  function dropRefusedWorkspace(
    { workspaceId }: WebSessionRequestScope,
    result: SessionTokenResult,
  ): void {
    if (
      workspaceId !== undefined &&
      result.status === 'error' &&
      result.code === 'WORKSPACE_ACCESS_DENIED'
    ) {
      useWorkspaceAuthStore().dropDeniedWorkspace(workspaceId)
    }
  }

  /** Undefined unless this tab is signed in on the session. */
  async function requestScope(): Promise<WebSessionRequestScope | undefined> {
    await decidedForRequests
    const session = currentSession()
    if (!identity || !session) return undefined
    const workspaceId = selectedWorkspaceId()
    return {
      session,
      epoch: identity.getEpoch(),
      ...(workspaceId && { workspaceId }),
    }
  }

  async function refreshFor(
    scope: WebSessionRequestScope,
  ): Promise<WebSessionRequestScope | undefined> {
    const next = await identity?.refresh(scope.session.user.id)
    if (next?.phase !== 'signed_in' || next.session === scope.session) return
    if (identity?.getEpoch() !== scope.epoch) return
    return { ...scope, session: next.session }
  }

  function send(
    url: string,
    init: RequestInit,
    scope: WebSessionRequestScope,
    authorize: RequestAuthorizer,
  ): Promise<Response> {
    return fetchOnWebSession(url, init, scope, {
      authorize,
      refresh: refreshFor,
      workspaceDenied: (workspaceId) =>
        useWorkspaceAuthStore().dropDeniedWorkspace(workspaceId),
      ssoRequired: ({ session }) =>
        presentSsoRequired('session_refused', { email: session.user.email }),
      retriesLapsedSession:
        useFeatureFlags().flags.webSessionLapseRecoveryEnabled,
    })
  }

  async function whenDecided(): Promise<'signed_in' | 'signed_out'> {
    await until(state).toMatch(
      ({ phase }) => phase === 'signed_in' || phase === 'signed_out',
    )
    return state.value.phase === 'signed_in' ? 'signed_in' : 'signed_out'
  }

  return {
    start,
    state,
    signedInUser,
    reconnecting,
    isActive: () => identity !== null,
    sessionEnd,
    whenReady: () => ready,
    whenSessionCreated,
    confirmedInteractiveSignIn,
    confirmedRestoredSignIn: () =>
      restoredSignIn && creating?.signIn === restoredSignIn
        ? confirmedInteractiveSignIn(restoredSignIn.uid)
        : Promise.resolve(false),
    signedInFromSharedCookie: () =>
      signedInUser.value !== undefined &&
      creating === undefined &&
      !rebuiltFromRememberedLogin,
    acceptsRememberedFirebase: () => {
      const cloudId = signedInUser.value?.id
      return cloudId === undefined || rememberedUserId() === cloudId
    },
    rememberedIdentityDiffers: (cloudId: string) => {
      const uid = rememberedUserId()
      return uid !== null && uid !== cloudId
    },
    whenDecided,
    /** The account left this tab without a sign-out here. */
    onSignedOutElsewhere: signedOutElsewhere.on,
    signedInInteractively,
    signOut,
    revokeAllSessions,
  }
})
