import type {
  ScheduledRefreshReport,
  SessionErrorCode,
} from '@comfyorg/account-core/session'
import {
  SESSION_ERROR_CODES,
  createSessionClient,
  isPermanentSessionError,
} from '@comfyorg/account-core/session'
import { createWebCrossTabRefreshPort } from '@comfyorg/account-core/web'
import { classifyWebSessionFailure } from '@comfyorg/account-core/webSession'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import {
  signedInOnWebSession,
  webSessionRequests,
} from '@comfyorg/api-client/webSessionFetch'
import {
  zCurrentWorkspaceResponse,
  zWorkspaceWithRole,
} from '@comfyorg/ingest-types/zod'
import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { UnifiedAuthRefreshOutcome } from '@comfyorg/telemetry/types'
import type { User } from 'firebase/auth'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useAuthStoreAccess } from '@/platform/auth/authStoreAccess'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { ensureSessionCookie } from '@/platform/auth/session/sessionCookieAccess'
import { presentSsoRequired } from '@/platform/auth/sso/ssoRequired'
import { provideUnifiedRemint } from '@/platform/auth/unified/remintRetry'
import { createLegacyWorkspaceTokenRail } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import type { WorkspaceTokenResponse } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import {
  isWorkspaceSelectionDenied,
  WorkspaceAuthError,
} from '@/platform/auth/workspace/workspaceAuthError'
import { isCloud } from '@/platform/distribution/types'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { prepareWorkflowWorkspaceTransition } from '@/platform/workflow/persistence/base/storageIO'
import { useTeamWorkspaceStoreAccess } from '@/platform/workspace/stores/teamWorkspaceStoreAccess'
import {
  MAX_SCHEDULED_REFRESH_RETRIES,
  TOKEN_REFRESH_BUFFER_MS,
  WORKSPACE_STORAGE_KEYS,
} from '@/platform/workspace/workspaceConstants'
import type { WorkspaceIdentity } from '@/platform/workspace/workspaceTypes'

export { WorkspaceAuthError }
// The e2e fixtures import this type from the store path.
export type { WorkspaceTokenResponse }

interface WorkspaceSwitchOptions {
  readonly suppressSsoPrompt?: boolean
}

const UNIFIED_REFRESH_RETRY_BASE_MS = 5000
/** Ceiling on waiting for the identity port before a host mint gives up. */
export const UNIFIED_IDENTITY_SETTLE_TIMEOUT_MS = 15_000

// Retain expired unified-token contexts briefly so a concurrent reactive-401
// replay for the just-rotated token still resolves, then evict them so a
// long-lived session cannot grow the context Map unbounded.
const ISSUED_TOKEN_CONTEXT_GRACE_MS = 5 * 60 * 1000

function isSessionErrorCode(
  code: string | undefined,
): code is SessionErrorCode {
  return code !== undefined && code in SESSION_ERROR_CODES
}

// Exhaustive switch and locale-shaped return: an unmapped code and a renamed
// key are both compile errors here.
type WorkspaceAuthErrorMessageKey =
  `workspaceAuth.errors.${keyof (typeof enMessages)['workspaceAuth']['errors']}`

function sessionErrorMessageKey(
  code: SessionErrorCode,
): WorkspaceAuthErrorMessageKey {
  switch (code) {
    case 'ACCESS_DENIED':
      return 'workspaceAuth.errors.accessDenied'
    case 'WORKSPACE_NOT_FOUND':
      return 'workspaceAuth.errors.workspaceNotFound'
    case 'INVALID_FIREBASE_TOKEN':
      return 'workspaceAuth.errors.invalidFirebaseToken'
    case 'NOT_AUTHENTICATED':
      return 'workspaceAuth.errors.notAuthenticated'
    case 'TOKEN_EXCHANGE_FAILED':
      return 'workspaceAuth.errors.tokenExchangeFailed'
    case 'SSO_REQUIRED':
      return useFeatureFlags().flags.ssoEnabled
        ? 'workspaceAuth.errors.ssoRequired'
        : 'workspaceAuth.errors.accessDenied'
  }
}

// Workspace auth has no Firebase fallback, so surface permanent failures.
function readTabWorkspaceId(): string | null {
  try {
    const stored = safeSessionStorage.getItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
    )
    if (!stored) return null
    const parsed = zWorkspaceWithRole
      .pick({ id: true })
      .safeParse(JSON.parse(stored))
    return parsed.success ? parsed.data.id : null
  } catch {
    return null
  }
}

/**
 * `stage` names the rail and moment that produced the failure, so stage-based
 * queries can tell a unified login refusal from a legacy recovery one. Omit it
 * where the caller has already reported the same failure itself: this function
 * is shared by paths that do and paths that do not, and reporting here
 * unconditionally emitted two error events for one lost session.
 */
function surfacePermanentAuthError(
  err: WorkspaceAuthError,
  stage?: string,
): void {
  if (
    err.code === 'SSO_REQUIRED' &&
    presentSsoRequired('session_refused', {
      email: useAuthStoreAccess().userEmail ?? undefined,
    })
  ) {
    return
  }
  // Below the early return on purpose: an SSO_REQUIRED that `presentSsoRequired`
  // handled is a normal sign-in prompt the user can complete, not a lost
  // session, so it is not reported. One that nothing handled falls through to
  // here and is, because then nothing surfaced it either.
  if (stage) reportPermanentAuthFailure(err, stage)
  console.error('Unified workspace auth revoked or invalid:', err)
  useToast().error(t('g.error'), {
    description: t(
      sessionErrorMessageKey(
        isSessionErrorCode(err.code) ? err.code : 'TOKEN_EXCHANGE_FAILED',
      ),
    ),
  })
}

/**
 * Reports a PERMANENT workspace auth failure: a revoked or invalid session, a
 * refresh that failed for a reason retrying cannot fix, and a refresh that
 * exhausted its retries without a token left to keep.
 *
 * These were the one class of auth failure with no telemetry. The unified rail
 * already reports refresh-exhausted, refresh-permanent and transient login
 * mints, and #22546 added transient legacy recovery, which left the most
 * actionable failure of all -- the one the user is shown a toast for -- visible
 * only in a console the user's browser never sends anywhere.
 *
 * `level` is `error`, not the transient path's `warning`: retrying does not
 * clear these, so each one is a session a person actually lost. One report per
 * event is enough; every call site is already guarded against firing twice for
 * the same request, so this needs no once-per-streak bounding.
 */
function reportPermanentAuthFailure(err: unknown, stage: string): void {
  // An `SSO_REQUIRED` refusal is routed to the SSO screen wherever SSO is
  // enabled, which makes it a prompt the user can complete rather than a
  // session they lost. `surfacePermanentAuthError` returns before reporting for
  // the same reason, but the legacy refresh path reports without going through
  // it and never asks about SSO, so the rule lives here too. `presentSsoRequired`
  // declines only when the flag is off, so the flag is the whole of that decision.
  if (
    err instanceof WorkspaceAuthError &&
    err.code === 'SSO_REQUIRED' &&
    useFeatureFlags().flags.ssoEnabled
  ) {
    return
  }
  reportError(err, {
    surface: 'auth',
    errorType: 'workspace_auth_permanent_failure',
    level: 'error',
    tags: {
      failure_stage: stage,
      failure_code:
        (err instanceof WorkspaceAuthError && err.code) || 'unclassified',
    },
    logToConsole: false,
  })
}

function reportTransientRecoveryFailure(err: unknown): void {
  reportError(err, {
    surface: 'auth',
    errorType: 'workspace_token_recovery_failure',
    level: 'warning',
    tags: {
      failure_code:
        (err instanceof WorkspaceAuthError && err.code) || 'unclassified',
    },
    logToConsole: false,
  })
}

export const useWorkspaceAuthStore = defineStore('workspaceAuth', () => {
  // Read before the unified snapshot subscriber below can persist a boot-time
  // personal mint over the workspace this tab was on.
  const bootTabWorkspaceId = readTabWorkspaceId()

  // State
  const currentWorkspace = shallowRef<WorkspaceIdentity | null>(null)
  /** A team workspace the server refused, held until a reload or a new selection so requests never fall back to Personal. */
  const deniedWorkspaceId = shallowRef<string | null>(null)
  const isLoading = ref(false)
  const error = ref<Error | null>(null)
  const accountScheduledForDeletion = ref(false)

  // Unified Cloud-JWT slot. Kept separate from
  // workspaceToken so the legacy and unified refresh lifecycles cannot collide.
  const unifiedToken = ref<string | null>(null)
  const unifiedTokenOwnerUid = ref<string | null>(null)
  const issuedUnifiedTokenContexts = new Map<
    string,
    { ownerUid: string; targetKey: string; expiresAt: number }
  >()

  const {
    workspaceToken,
    initializeFromSession,
    switchLegacyWorkspace,
    refreshToken,
    ensureWorkspaceToken: ensureLegacyWorkspaceToken,
    ensureWorkspaceAuthHeader: ensureLegacyWorkspaceAuthHeader,
    getWorkspaceAuthHeader,
    getWorkspaceToken,
    hasValidWorkspaceToken,
    retireLegacyToken,
    dispose: disposeLegacyTokenRail,
    clearLegacyContext,
  } = createLegacyWorkspaceTokenRail({
    currentWorkspace,
    isLoading,
    error,
    currentUserUid,
    isCurrentUser,
    getIdToken: () => useAuthStoreAccess().getIdToken(),
    hasSignedInUser: () => useAuthStoreAccess().currentUser !== null,
    activeWorkspaceId: () => useTeamWorkspaceStoreAccess().activeWorkspaceId,
    switchWorkspace,
    endWorkspaceSession,
    persistWorkspaceIdentity,
    clearSessionStorage,
    surfacePermanentAuthError,
    reportTransientRecoveryFailure,
    reportPermanentAuthFailure,
  })

  // Getters
  const isAuthenticated = computed(
    () => currentWorkspace.value !== null && hasValidWorkspaceToken(),
  )

  watch([() => currentWorkspace.value?.id, workspaceToken, unifiedToken], () =>
    clearJobsAuthBackoff(),
  )

  function currentUserUid(): string | null {
    return useAuthStoreAccess().currentUser?.uid ?? null
  }

  function isCurrentUser(ownerUid: string): boolean {
    return currentUserUid() === ownerUid
  }

  function persistWorkspaceIdentity(workspace: WorkspaceIdentity): void {
    const result = safeSessionStorage.setItem(
      WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE,
      JSON.stringify(workspace),
    )
    if (result !== 'ok') {
      console.warn('Failed to persist workspace identity to sessionStorage')
    }
  }

  function clearSessionStorage(): void {
    safeSessionStorage.removeItem(WORKSPACE_STORAGE_KEYS.CURRENT_WORKSPACE)
    safeSessionStorage.removeItem(WORKSPACE_STORAGE_KEYS.TOKEN)
    safeSessionStorage.removeItem(WORKSPACE_STORAGE_KEYS.EXPIRES_AT)
    safeSessionStorage.removeItem(WORKSPACE_STORAGE_KEYS.OWNER_UID)
  }

  // Actions
  function init(): void {
    initializeFromSession()
  }

  function destroy(): void {
    disposeLegacyTokenRail()
    unifiedSessionClient.dispose()
    clearUnifiedContext()
    stopUnifiedSnapshot()
  }

  function ensureWorkspaceToken(
    preferredWorkspaceId?: string,
  ): Promise<string | null> {
    return onWebSession(() => ensureLegacyWorkspaceToken(preferredWorkspaceId))
  }

  function ensureWorkspaceAuthHeader(
    preferredWorkspaceId?: string,
  ): Promise<AuthHeader | null> {
    return onWebSession(() =>
      ensureLegacyWorkspaceAuthHeader(preferredWorkspaceId),
    )
  }

  /** The session carries no workspace token, so a token read is null there. */
  function onWebSession<T>(legacy: () => Promise<T>): Promise<T | null> {
    const requests = webSessionRequests()
    if (!requests) return legacy()
    return requests.scope().then((scope) => (scope ? null : legacy()))
  }

  function switchWorkspace(
    workspaceId: string,
    options: WorkspaceSwitchOptions = {},
  ): Promise<void> {
    const requests = webSessionRequests()
    if (requests) return switchSessionWorkspace(requests, workspaceId, options)

    return switchTokenWorkspace(workspaceId, options)
  }

  /** The session selects a workspace by header; the role comes from ingest. */
  async function switchSessionWorkspace(
    requests: WebSessionRequests,
    workspaceId: string,
    options: WorkspaceSwitchOptions,
  ): Promise<void> {
    const scope = await requests.scope()
    if (!scope) return switchTokenWorkspace(workspaceId, options)

    if (currentWorkspace.value?.id !== workspaceId)
      currentWorkspace.value = null
    const response = await requests.send(
      ingestApiUrl('/workspaces/current'),
      { method: 'GET', cache: 'no-store' },
      { ...scope, ...options, workspaceId },
    )
    const body: unknown = await response.json().catch(() => undefined)
    const current = zCurrentWorkspaceResponse.safeParse(
      response.ok ? body : undefined,
    )
    if (!current.success || current.data.id !== workspaceId) {
      const { code } = classifyWebSessionFailure(response.status, body)
      throw new WorkspaceAuthError(
        `Workspace switch refused with ${response.status}`,
        response.status === 404
          ? 'WORKSPACE_NOT_FOUND'
          : code === 'WORKSPACE_ACCESS_DENIED'
            ? 'ACCESS_DENIED'
            : code,
      )
    }
    const { id, name, type, role = 'member' } = current.data
    deniedWorkspaceId.value = null
    currentWorkspace.value = { id, name, type, role }
    persistWorkspaceIdentity(currentWorkspace.value)
  }

  function switchTokenWorkspace(
    workspaceId: string,
    options: WorkspaceSwitchOptions,
  ): Promise<void> {
    if (isCloud) {
      return switchUnifiedWorkspace(workspaceId, options)
    }

    return switchLegacyWorkspace(workspaceId)
  }

  function dropDeniedWorkspace(workspaceId: string): void {
    if (currentWorkspace.value?.id !== workspaceId) return
    endWorkspaceSession(workspaceId)
    deniedWorkspaceId.value = workspaceId
  }

  // --- Unified Cloud-JWT lifecycle ---------------------------------------------
  //
  // The mint/refresh machinery is delegated to @comfyorg/account-core's session
  // client (its scheduler runs the proactive chain; reactive 401 re-mints
  // recover API traffic, and the proactive chain keeps cookie-authenticated
  // <img>/media loads alive past the session cookie expiry, FE-1595). This
  // store keeps the host policies: telemetry, toasts, cookie rotation, the
  // issued-token grace map, and teardown.

  // Mint body the unified session re-mints against: `{}` = personal (resolved
  // server-side from the Firebase identity), `{ workspace_id }` = explicit.
  type UnifiedMintBody = Record<string, never> | { workspace_id: string }

  let unifiedTarget: UnifiedMintBody | null = null
  let unifiedScheduledRetryCount = 0
  let unifiedPermanentFailureSurfaced = false

  function personalWorkspaceTarget(): UnifiedMintBody {
    return {}
  }

  function currentUnifiedTarget(): UnifiedMintBody | null {
    return unifiedTarget
  }

  function unifiedTargetKey(target: UnifiedMintBody): string {
    return 'workspace_id' in target ? target.workspace_id : 'personal'
  }

  function unifiedWorkspaceIdFor(target: UnifiedMintBody): string | undefined {
    return 'workspace_id' in target ? target.workspace_id : undefined
  }

  function getUnifiedSessionClient() {
    return unifiedSessionClient
  }

  // The session client caches per mint target, so a transport minting for any
  // other target than this store's would re-mint on every request.
  function getUnifiedMintWorkspaceId(): string | undefined {
    return unifiedTarget ? unifiedWorkspaceIdFor(unifiedTarget) : undefined
  }

  // Guard the toast on a one-shot flag reset by the next successful mint, so
  // concurrent permanent failures across the proactive + reactive paths alarm
  // the user once, not once per caller.
  function surfaceUnifiedPermanentFailure(
    code: SessionErrorCode,
    stage?: string,
  ): void {
    if (unifiedPermanentFailureSurfaced) return
    unifiedPermanentFailureSurfaced = true
    surfacePermanentAuthError(
      new WorkspaceAuthError(t(sessionErrorMessageKey(code)), code),
      stage,
    )
  }

  function handleScheduledRefreshOutcome(report: ScheduledRefreshReport): void {
    if (report.outcome === 'succeeded') {
      unifiedScheduledRetryCount = 0
      // Only re-mints rotate the session cookie; the initial login mint and
      // workspace switches establish it themselves.
      useAuthStoreAccess().notifyTokenRefreshed()
      trackUnifiedRefresh('succeeded')
      return
    }
    if (report.outcome === 'retry_scheduled') {
      unifiedScheduledRetryCount += 1
      trackUnifiedRefresh('retry_scheduled')
      console.warn('Unified token refresh failed; retrying shortly')
      return
    }
    if (report.outcome === 'retries_exhausted') {
      trackUnifiedRefresh('retries_exhausted')
      // The proactive refresh is the only thing that rotates the session
      // cookie, so this is the moment the cookie rail dies — roughly two hours
      // before the user sees anything, and while every Bearer-authenticated
      // call keeps working. That asymmetry is FE-1595. It belongs in the error
      // tracker, not only in a RUM action: RUM actions cannot raise a Sentry
      // alert, which is why this failure class went unnoticed for weeks.
      reportError(
        new Error(
          'Unified token refresh failed; retries exhausted, the session ends at expiry unless a reactive re-mint lands first',
        ),
        {
          surface: 'auth',
          errorType: 'failure_refreshing_unified_auth_retries_exhausted',
          tags: { retry_count: unifiedScheduledRetryCount },
        },
      )
      return
    }
    if (report.outcome === 'expired') {
      // The legacy rail's clear-at-expiry: nothing refreshed the token in
      // time, so the workspace session ends rather than serving a dead JWT.
      trackUnifiedRefresh('expired')
      endWorkspaceSession()
      return
    }
    trackUnifiedRefresh('permanent_failure')
    const code = report.failure.code
    if (!report.failure.accountScheduledForDeletion) {
      // Terminal: the session is being torn down. The user sees a toast, but
      // nothing reached the error tracker, so a spike in permanent auth failures
      // was only visible to whoever happened to open the RUM explorer.
      reportError(
        new Error(`Unified token refresh failed permanently: ${code}`),
        {
          surface: 'auth',
          errorType: 'failure_refreshing_unified_auth_permanent',
          tags: { failure_code: code, retry_count: unifiedScheduledRetryCount },
          // `surfaceUnifiedPermanentFailure` below already writes the console
          // line via `surfacePermanentAuthError`; without this the same failure
          // prints twice.
          logToConsole: false,
        },
      )
      // No stage: the `failure_refreshing_unified_auth_permanent` report above is
      // this failure's one report. Same reason as `logToConsole: false` there.
      surfaceUnifiedPermanentFailure(code)
    }
    endRefusedSession(code, report.failure.accountScheduledForDeletion)
  }

  // One tab per (uid, workspace) proactively refreshes; the rest adopt its
  // published credential. Undefined where the browser lacks the APIs, which
  // falls back to per-tab refresh.
  const crossTabRefreshPort = createWebCrossTabRefreshPort()

  const unifiedSessionClient = createSessionClient<User>(
    {
      exchangeUrl: ingestApiUrl('/auth/token'),
      autoMint: false,
      // In-memory only: a persisted JWT can outlive its server expiry, so a
      // reload re-mints instead of rehydrating.
      storage: {
        read: () => null,
        write: () => undefined,
        clear: () => undefined,
      },
      refreshScheduler: {
        bufferMs: TOKEN_REFRESH_BUFFER_MS,
        retryBaseMs: UNIFIED_REFRESH_RETRY_BASE_MS,
        maxRetries: MAX_SCHEDULED_REFRESH_RETRIES,
        onScheduledOutcome: handleScheduledRefreshOutcome,
        ...(crossTabRefreshPort && {
          crossTab: {
            port: crossTabRefreshPort,
            // A sibling's rotation is still a rotation for this tab: the
            // session cookie and the onAuthTokenRefreshed hook must see it.
            onCredentialAdopted: () =>
              useAuthStoreAccess().notifyTokenRefreshed(),
          },
        }),
      },
    },
    // Observer order against authStore is not load-bearing: unifiedUser() waits for the port's user and fails closed on the ceiling.
    firebaseIdentity,
  )

  const stopUnifiedSnapshot = unifiedSessionClient.subscribe((snapshot) => {
    if (snapshot.phase === 'authenticated') {
      const target = currentUnifiedTarget() ?? personalWorkspaceTarget()
      unifiedTarget = target
      unifiedToken.value = snapshot.session.token
      unifiedTokenOwnerUid.value = snapshot.session.uid
      unifiedPermanentFailureSurfaced = false
      accountScheduledForDeletion.value = false
      // Any successful mint re-arms the scheduler with a fresh retry budget;
      // this telemetry mirror must follow it or retry_count inflates.
      unifiedScheduledRetryCount = 0
      // A unified mint retires the legacy token so a flag rollback cannot serve
      // a stale legacy session under the workspace unified just minted.
      retireLegacyToken()
      currentWorkspace.value = {
        ...snapshot.session.workspace,
        role: snapshot.session.role,
      }
      persistWorkspaceIdentity(currentWorkspace.value)
      issuedUnifiedTokenContexts.set(snapshot.session.token, {
        ownerUid: snapshot.session.uid,
        targetKey: unifiedTargetKey(target),
        expiresAt: snapshot.session.expiresAt,
      })
      pruneExpiredUnifiedTokenContexts(Date.now())
      return
    }
    unifiedToken.value = null
    unifiedTokenOwnerUid.value = null
  })

  /**
   * The user the port has delivered, once it is the app's current user
   * (both are projections of one Auth instance; the port's user is what
   * mints). Resolves null when nobody is signed in, when a different
   * identity arrives first, or when the port stays silent past the
   * ceiling, so a caller can fail closed instead of hanging.
   */
  function unifiedUser(): Promise<User | null> {
    const expectedUid = useAuthStoreAccess().currentUser?.uid ?? null
    const matches = (user: User | null) => (user?.uid ?? null) === expectedUid
    const current = unifiedSessionClient.getSnapshot().user
    if (matches(current)) return Promise.resolve(current)
    return new Promise((resolve) => {
      // Held in an object: subscribe() replays synchronously, and a settle
      // from that replay must never touch a binding declared after it.
      const subscription = { stop: () => {} }
      const settle = (user: User | null) => {
        clearTimeout(ceiling)
        subscription.stop()
        resolve(user)
      }
      const ceiling = setTimeout(() => {
        console.warn('Unified identity did not settle before the ceiling')
        settle(null)
      }, UNIFIED_IDENTITY_SETTLE_TIMEOUT_MS)
      subscription.stop = unifiedSessionClient.subscribe(({ user }) => {
        if (matches(user)) settle(user)
        else if ((user?.uid ?? null) !== (current?.uid ?? null)) settle(null)
      })
    })
  }

  function pruneExpiredUnifiedTokenContexts(now: number): void {
    for (const [token, context] of issuedUnifiedTokenContexts) {
      if (context.expiresAt + ISSUED_TOKEN_CONTEXT_GRACE_MS < now) {
        issuedUnifiedTokenContexts.delete(token)
      }
    }
  }

  function clearUnifiedContext(): void {
    unifiedScheduledRetryCount = 0
    unifiedPermanentFailureSurfaced = false
    accountScheduledForDeletion.value = false
    issuedUnifiedTokenContexts.clear()
    unifiedTarget = null
    // Fails closed through the client: drops its credential, cancels
    // scheduled work, and blocks in-flight mints from committing.
    unifiedSessionClient.invalidate()
  }

  async function switchUnifiedWorkspace(
    workspaceId: string,
    { suppressSsoPrompt }: WorkspaceSwitchOptions,
  ): Promise<void> {
    clearWorkspaceContext()
    await ensureSessionCookie()
    const authUser = await unifiedUser()
    if (!authUser) {
      throw new WorkspaceAuthError('Workspace identity changed during switch')
    }
    unifiedTarget = { workspace_id: workspaceId }
    const result = await unifiedSessionClient.remint(authUser, { workspaceId })
    if (result?.status === 'ok') return
    // A workspace we could not enter must not become the next login's
    // target, or an unreachable workspace locks the user out of the personal
    // session that would have worked.
    unifiedTarget = null
    if (result === undefined) {
      throw new WorkspaceAuthError('Workspace identity changed during switch')
    }
    if (result.code === 'SSO_REQUIRED' && !suppressSsoPrompt) {
      presentSsoRequired('session_refused', {
        email: authUser.email ?? undefined,
        organizationId: result.organizationId,
      })
    }
    throw new WorkspaceAuthError(
      t(sessionErrorMessageKey(result.code)),
      result.code,
    )
  }

  function trackUnifiedRefresh(outcome: UnifiedAuthRefreshOutcome): void {
    useTelemetry()?.trackUnifiedAuthRefresh({
      outcome,
      ...(outcome !== 'succeeded' && {
        retry_count: unifiedScheduledRetryCount,
      }),
    })
  }

  const mintAtLogin = async (): Promise<boolean> => {
    if (!isCloud) {
      return false
    }
    if (getUnifiedToken()) {
      return true
    }
    if (await signedInOnWebSession()) {
      return false
    }
    const authUser = await unifiedUser()
    if (
      !authUser ||
      (webSessionRequests() !== undefined && (await signedInOnWebSession()))
    ) {
      return false
    }
    const target = currentUnifiedTarget() ?? personalWorkspaceTarget()
    unifiedTarget = target
    const result = await unifiedSessionClient.ensureFresh(authUser, {
      workspaceId: unifiedWorkspaceIdFor(target),
    })
    if (result?.status === 'ok') {
      return true
    }
    if (result?.status === 'error') {
      if (result.accountScheduledForDeletion) {
        accountScheduledForDeletion.value = true
        return false
      }
      if (isPermanentSessionError(result.code)) {
        // The transient branch below reports; this one reported nothing.
        surfaceUnifiedPermanentFailure(result.code, 'unified_login_refused')
      } else {
        reportError(new Error(`Unified login mint failed: ${result.code}`), {
          surface: 'auth',
          errorType: 'unified_login_mint_failure',
          level: 'warning',
          sentryMode: 'once_per_page',
          tags: {
            failure_code: result.code,
            http_status: result.httpStatus ?? 'none',
            failure_reason: result.reason ?? 'none',
            failure_detail: result.detail ?? 'none',
          },
        })
      }
      return false
    }
    return getUnifiedToken() !== undefined
  }

  const remintUnifiedOnce = async (
    expectedToken: string,
  ): Promise<string | null> => {
    if (!isCloud) {
      return null
    }
    const target = currentUnifiedTarget()
    const ownerUid = currentUserUid()
    const currentToken = getUnifiedToken()
    const expectedContext = issuedUnifiedTokenContexts.get(expectedToken)
    if (
      !target ||
      !ownerUid ||
      !currentToken ||
      expectedContext?.ownerUid !== ownerUid ||
      expectedContext.targetKey !== unifiedTargetKey(target)
    ) {
      return null
    }
    if (expectedToken !== currentToken) return currentToken
    const authUser = await unifiedUser()
    if (!authUser) return null
    const result = await unifiedSessionClient.remint(authUser, {
      workspaceId: unifiedWorkspaceIdFor(target),
      preserveCredentialOnTransientFailure: true,
    })
    if (result?.status === 'ok') {
      useAuthStoreAccess().notifyTokenRefreshed()
      return getUnifiedToken() ?? null
    }
    if (result?.status === 'error' && isPermanentSessionError(result.code)) {
      refuseRemintedSession(result.code, result.accountScheduledForDeletion)
    } else if (result?.status === 'error') {
      console.warn('Unified reactive re-mint failed:', result.code)
    }
    return null
  }

  function getUnifiedToken(): string | undefined {
    return unifiedToken.value !== null &&
      unifiedTokenOwnerUid.value !== null &&
      isCurrentUser(unifiedTokenOwnerUid.value)
      ? unifiedToken.value
      : undefined
  }

  function clearWorkspaceContext(): void {
    setSelectedProjectId(undefined)
    deniedWorkspaceId.value = null
    clearLegacyContext()
    error.value = null
    clearSessionStorage()
    clearUnifiedContext()
  }

  function endRefusedSession(
    code: SessionErrorCode,
    accountScheduledForDeletion?: boolean,
  ): void {
    endWorkspaceSession(
      isWorkspaceSelectionDenied(code) && !accountScheduledForDeletion
        ? (currentWorkspace.value?.id ?? undefined)
        : undefined,
      code,
    )
  }

  function refuseRemintedSession(
    code: SessionErrorCode,
    accountScheduledForDeletion?: boolean,
  ): void {
    if (!accountScheduledForDeletion) {
      surfaceUnifiedPermanentFailure(code, 'unified_remint_refused')
    }
    endRefusedSession(code, accountScheduledForDeletion)
  }

  function endWorkspaceSession(
    revokedWorkspaceId?: string,
    refusalCode?: string,
  ): boolean {
    const hadContext = currentWorkspace.value !== null
    const workflowFence =
      isCloud && hadContext ? prepareWorkflowWorkspaceTransition() : undefined
    // A reload would take down the SSO-required screen this refusal opens.
    if (
      refusalCode === 'SSO_REQUIRED' &&
      presentSsoRequired('session_refused', {
        email: useAuthStoreAccess().userEmail ?? undefined,
      })
    ) {
      clearWorkspaceContext()
      workflowFence?.release()
      return false
    }
    const revokedWorkspaceHandled = revokedWorkspaceId
      ? useTeamWorkspaceStoreAccess().forgetRevokedActiveWorkspace(
          revokedWorkspaceId,
        )
      : false
    clearWorkspaceContext()
    const shouldReload = revokedWorkspaceId
      ? !revokedWorkspaceHandled
      : hadContext
    if (isCloud && shouldReload) {
      window.location.reload()
      return false
    }
    workflowFence?.release()
    return !isCloud && revokedWorkspaceHandled
  }

  return {
    // State
    bootTabWorkspaceId,
    currentWorkspace,
    deniedWorkspaceId,
    accountScheduledForDeletion,
    workspaceToken,
    unifiedToken,
    isLoading,
    error,

    // Getters
    isAuthenticated,

    // Actions
    init,
    destroy,
    initializeFromSession,
    switchWorkspace,
    refreshToken,
    mintAtLogin,
    remintUnifiedOnce,
    getWorkspaceAuthHeader,
    ensureWorkspaceAuthHeader,
    ensureWorkspaceToken,
    getWorkspaceToken,
    getUnifiedToken,
    getUnifiedSessionClient,
    getUnifiedMintWorkspaceId,
    clearWorkspaceContext,
    clearUnifiedContext,
    dropDeniedWorkspace,
  }
})

provideUnifiedRemint((expectedToken) =>
  useWorkspaceAuthStore().remintUnifiedOnce(expectedToken),
)
