import type { User } from 'firebase/auth'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import type {
  ScheduledRefreshReport,
  SessionErrorCode,
} from '@comfyorg/account-core/session'
import { createWebCrossTabRefreshPort } from '@comfyorg/account-core/web'
import { classifyWebSessionFailure } from '@comfyorg/account-core/webSession'
import {
  SESSION_ERROR_CODES,
  createSessionClient,
  isPermanentSessionError,
} from '@comfyorg/account-core/session'

import {
  zCurrentWorkspaceResponse,
  zWorkspaceWithRole,
} from '@comfyorg/ingest-types/zod'

import { t } from '@/i18n'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import type { WebSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import {
  signedInOnWebSession,
  webSessionRequests,
} from '@comfyorg/api-client/webSessionFetch'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { UnifiedAuthRefreshOutcome } from '@comfyorg/telemetry/types'
import { safeSessionStorage } from '@/base/storage/safeStorage'
import { prepareWorkflowWorkspaceTransition } from '@/platform/workflow/persistence/base/storageIO'
import {
  MAX_SCHEDULED_REFRESH_RETRIES,
  TOKEN_REFRESH_BUFFER_MS,
  WORKSPACE_STORAGE_KEYS,
} from '@/platform/workspace/workspaceConstants'
import { createLegacyWorkspaceTokenRail } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import type { WorkspaceTokenResponse } from '@/platform/auth/workspace/legacyWorkspaceTokenRail'
import {
  isWorkspaceSelectionDenied,
  WorkspaceAuthError,
} from '@/platform/auth/workspace/workspaceAuthError'
import { useTeamWorkspaceStoreAccess } from '@/platform/workspace/stores/teamWorkspaceStoreAccess'
import { presentSsoRequired } from '@/platform/auth/sso/ssoRequired'
import { ensureSessionCookie } from '@/platform/auth/session/sessionCookieAccess'
import { provideUnifiedRemint } from '@/platform/auth/unified/remintRetry'
import { useToast } from '@/components/ui/toast/toastStore'
import { useAuthStoreAccess } from '@/platform/auth/authStoreAccess'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { WorkspaceIdentity } from '@/platform/workspace/workspaceTypes'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud } from '@/platform/distribution/types'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'

export { WorkspaceAuthError }
export type { WorkspaceTokenResponse }

interface WorkspaceSwitchOptions {
  readonly suppressSsoPrompt?: boolean
}

const UNIFIED_REFRESH_RETRY_BASE_MS = 5000
export const UNIFIED_IDENTITY_SETTLE_TIMEOUT_MS = 15_000

const ISSUED_TOKEN_CONTEXT_GRACE_MS = 5 * 60 * 1000

function isSessionErrorCode(
  code: string | undefined,
): code is SessionErrorCode {
  return code !== undefined && code in SESSION_ERROR_CODES
}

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

function reportPermanentAuthFailure(err: unknown, stage: string): void {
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
  const bootTabWorkspaceId = readTabWorkspaceId()

  const currentWorkspace = shallowRef<WorkspaceIdentity | null>(null)
  const deniedWorkspaceId = shallowRef<string | null>(null)
  const isLoading = ref(false)
  const error = ref<Error | null>(null)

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

  function getUnifiedMintWorkspaceId(): string | undefined {
    return unifiedTarget ? unifiedWorkspaceIdFor(unifiedTarget) : undefined
  }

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
      trackUnifiedRefresh('expired')
      endWorkspaceSession()
      return
    }
    trackUnifiedRefresh('permanent_failure')
    const code = report.failure.code
    reportError(
      new Error(`Unified token refresh failed permanently: ${code}`),
      {
        surface: 'auth',
        errorType: 'failure_refreshing_unified_auth_permanent',
        tags: { failure_code: code, retry_count: unifiedScheduledRetryCount },
        logToConsole: false,
      },
    )
    surfaceUnifiedPermanentFailure(code)
    endWorkspaceSession(
      isWorkspaceSelectionDenied(code)
        ? (currentWorkspace.value?.id ?? undefined)
        : undefined,
      code,
    )
  }

  const crossTabRefreshPort = createWebCrossTabRefreshPort()

  const unifiedSessionClient = createSessionClient<User>(
    {
      exchangeUrl: ingestApiUrl('/auth/token'),
      autoMint: false,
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
            onCredentialAdopted: () =>
              useAuthStoreAccess().notifyTokenRefreshed(),
          },
        }),
      },
    },
    firebaseIdentity,
  )

  const stopUnifiedSnapshot = unifiedSessionClient.subscribe((snapshot) => {
    if (snapshot.phase === 'authenticated') {
      const target = currentUnifiedTarget() ?? personalWorkspaceTarget()
      unifiedTarget = target
      unifiedToken.value = snapshot.session.token
      unifiedTokenOwnerUid.value = snapshot.session.uid
      unifiedPermanentFailureSurfaced = false
      unifiedScheduledRetryCount = 0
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

  function unifiedUser(): Promise<User | null> {
    const expectedUid = useAuthStoreAccess().currentUser?.uid ?? null
    const matches = (user: User | null) => (user?.uid ?? null) === expectedUid
    const current = unifiedSessionClient.getSnapshot().user
    if (matches(current)) return Promise.resolve(current)
    return new Promise((resolve) => {
      const stopHeldForSyncReplay = { stop: () => {} }
      const settle = (user: User | null) => {
        clearTimeout(ceiling)
        stopHeldForSyncReplay.stop()
        resolve(user)
      }
      const ceiling = setTimeout(() => {
        console.warn('Unified identity did not settle before the ceiling')
        settle(null)
      }, UNIFIED_IDENTITY_SETTLE_TIMEOUT_MS)
      stopHeldForSyncReplay.stop = unifiedSessionClient.subscribe(
        ({ user }) => {
          if (matches(user)) settle(user)
          else if ((user?.uid ?? null) !== (current?.uid ?? null)) settle(null)
        },
      )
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
    issuedUnifiedTokenContexts.clear()
    unifiedTarget = null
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
      if (isPermanentSessionError(result.code)) {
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
      surfaceUnifiedPermanentFailure(result.code, 'unified_remint_refused')
      endWorkspaceSession(
        isWorkspaceSelectionDenied(result.code)
          ? (currentWorkspace.value?.id ?? undefined)
          : undefined,
        result.code,
      )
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

  function endWorkspaceSession(
    revokedWorkspaceId?: string,
    refusalCode?: string,
  ): boolean {
    const hadContext = currentWorkspace.value !== null
    const workflowFence =
      isCloud && hadContext ? prepareWorkflowWorkspaceTransition() : undefined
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
    bootTabWorkspaceId,
    currentWorkspace,
    deniedWorkspaceId,
    workspaceToken,
    unifiedToken,
    isLoading,
    error,

    isAuthenticated,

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
