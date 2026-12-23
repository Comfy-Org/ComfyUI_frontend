import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
import { effectScope, shallowRef, watch } from 'vue'
import type { EffectScope } from 'vue'
import type { Router } from 'vue-router'

import { safeSessionStorage } from '@/base/storage/safeStorage'
import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { api } from '@/scripts/api'
import { useDialogService } from '@/services/dialogService'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN
const DESKTOP_LOGIN_CODE_KEY = 'desktop_login_code'

const DESKTOP_LOGIN_CODE_PATTERN = /^dlc_[A-Za-z0-9_-]{20,256}$/

const TERMINAL_REDEEM_STATUSES = new Set([400, 403, 404, 409, 410])

const MAX_REDEEM_ATTEMPTS = 2
const RETRY_DELAY_MS = 5_000

const REDEEM_TIMEOUT_MS = 10_000

interface CodeRedemptionState {
  attempts: number
  approvedUserUid: string | null
  settled: boolean
  forceTokenRefresh: boolean
}

const codeStates = new Map<string, CodeRedemptionState>()

let draining = false
let retriggerRequested = false

let authWatcherInstalled = false

let activeRouter: Router | null = null

function onAuthHandoffRoute(): boolean {
  return (
    activeRouter?.currentRoute.value.meta.defersDesktopLoginRedemption === true
  )
}

function getCodeState(code: string): CodeRedemptionState {
  const existing = codeStates.get(code)
  if (existing) return existing
  const fresh = {
    attempts: 0,
    approvedUserUid: null,
    settled: false,
    forceTokenRefresh: false,
  }
  codeStates.set(code, fresh)
  return fresh
}

function clearStashIfHolds(code: string): void {
  if (getPreservedQueryParam(NAMESPACE, DESKTOP_LOGIN_CODE_KEY) === code) {
    clearPreservedQuery(NAMESPACE)
  }
}

function settle(code: string, state: CodeRedemptionState): void {
  state.settled = true
  clearStashIfHolds(code)
}

function handleTransientFailure(
  code: string,
  state: CodeRedemptionState,
  reason: string,
): void {
  console.warn(`[DesktopLoginRedemption] Redeem request failed: ${reason}`)
  if (state.attempts < MAX_REDEEM_ATTEMPTS) {
    setTimeout(() => {
      void redeemPendingDesktopLoginCode()
    }, RETRY_DELAY_MS)
    return
  }
  settle(code, state)
  reportSettledStatus('failed')
  useToast().error(t('desktopLogin.failedSummary'), {
    description: t('desktopLogin.failedDetail'),
    duration: 6000,
  })
}

async function confirmRedemption(
  code: string,
  state: CodeRedemptionState,
  uid: string,
): Promise<boolean> {
  if (state.approvedUserUid === uid) return true
  desktopLoginRedemptionStatus.value = 'awaiting_approval'
  forgetShownOutcome()
  const confirmed = await useDialogService().confirm({
    key: 'global-desktop-login-confirm',
    type: 'explicitCancel',
    title: t('desktopLogin.confirmSummary'),
    message: t('desktopLogin.confirmMessage'),
  })
  if (confirmed === true) {
    state.approvedUserUid = uid
    return true
  }

  settle(code, state)
  reportSettledStatus('declined')
  if (confirmed === false) void cancelLoginCode(code, uid)
  return false
}

function postLoginCode(
  action: 'redeem' | 'cancel',
  code: string,
  idToken: string,
) {
  return fetch(api.apiURL(`/auth/desktop-login-codes/${action}`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ code }),
    signal: createTimeoutSignal(REDEEM_TIMEOUT_MS),
    ...(action === 'cancel' && { keepalive: true }),
  })
}

async function cancelLoginCode(code: string, uid: string): Promise<void> {
  let forceTokenRefresh = false
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = useAuthStore().currentUser
    if (user?.uid !== uid) return
    try {
      const token = await user.getIdToken(forceTokenRefresh)
      const response = await postLoginCode('cancel', code, token)
      if (response.ok) return
      if (response.status === 401) forceTokenRefresh = true
      else if (response.status < 500) break
    } catch {
      continue
    }
  }
  console.warn(
    '[DesktopLoginRedemption] Could not notify Desktop of cancellation',
  )
}

function settledForSsoSession(
  code: string,
  state: CodeRedemptionState,
): boolean {
  const auth = useAuthStore()
  if (auth.currentUser !== null || !auth.signedInWithSso) return false
  settle(code, state)
  reportSettledStatus('sso_unavailable')
  useToast().warning(t('desktopLogin.ssoUnavailableSummary'), {
    description: t('desktopLogin.ssoUnavailableDetail'),
    duration: 8000,
  })
  return true
}

async function redeemCode(code: string): Promise<void> {
  const state = getCodeState(code)
  if (state.settled) {
    clearStashIfHolds(code)
    return
  }

  if (settledForSsoSession(code, state)) return

  const user = useAuthStore().currentUser
  if (!user) return

  if (onAuthHandoffRoute()) return

  if (!(await confirmRedemption(code, state, user.uid))) return

  const approvedUser = useAuthStore().currentUser
  if (!approvedUser || approvedUser.uid !== state.approvedUserUid) {
    desktopLoginRedemptionStatus.value = 'idle'
    return
  }

  desktopLoginRedemptionStatus.value = 'redeeming'
  state.attempts++

  let idToken: string
  try {
    idToken = await approvedUser.getIdToken(state.forceTokenRefresh)
  } catch {
    handleTransientFailure(code, state, 'could not get id token')
    return
  }

  let response: Response
  try {
    response = await postLoginCode('redeem', code, idToken)
  } catch (error) {
    handleTransientFailure(
      code,
      state,
      error instanceof Error && error.name === 'TimeoutError'
        ? 'request timed out'
        : 'network error',
    )
    return
  }

  if (response.ok) {
    settle(code, state)
    reportSettledStatus('redeemed')
    useToast().success(t('desktopLogin.successSummary'), {
      description: t('desktopLogin.successDetail'),
      duration: 4000,
    })
    return
  }

  if (TERMINAL_REDEEM_STATUSES.has(response.status)) {
    settle(code, state)
    reportSettledStatus('expired')
    useToast().error(t('desktopLogin.expiredSummary'), {
      description: t('desktopLogin.expiredDetail'),
      duration: 6000,
    })
    return
  }

  if (response.status === 401) state.forceTokenRefresh = true
  handleTransientFailure(code, state, `status ${response.status}`)
}

type DesktopLoginRedemptionStatus =
  | 'idle'
  | 'awaiting_approval'
  | 'redeeming'
  | 'redeemed'
  | 'failed'
  | 'expired'
  | 'declined'
  | 'sso_unavailable'

export const desktopLoginRedemptionStatus =
  shallowRef<DesktopLoginRedemptionStatus>('idle')

const IN_FLIGHT_STATUSES: ReadonlySet<DesktopLoginRedemptionStatus> = new Set([
  'idle',
  'awaiting_approval',
  'redeeming',
])

const SETTLED_STATUSES: ReadonlySet<string> =
  new Set<DesktopLoginRedemptionStatus>([
    'redeemed',
    'failed',
    'expired',
    'declined',
    'sso_unavailable',
  ])

export function isDesktopLoginRedemptionSettled(
  status: DesktopLoginRedemptionStatus,
): boolean {
  return !IN_FLIGHT_STATUSES.has(status)
}

let pendingStatusRelease: EffectScope | null = null

function cancelStatusRelease(): void {
  pendingStatusRelease?.stop()
  pendingStatusRelease = null
}

let statusClaimed = false

function onApprovalRoute(): boolean {
  return activeRouter?.currentRoute.value.name === 'cloud-desktop-login'
}

const SHOWN_OUTCOME_KEY = 'Comfy.DesktopLogin.ShownOutcome'
const SHOWN_OUTCOME_TTL_MS = 15 * 60_000

function rememberShownOutcome(status: DesktopLoginRedemptionStatus): void {
  safeSessionStorage.setItem(
    SHOWN_OUTCOME_KEY,
    JSON.stringify({ status, at: Date.now() }),
  )
}

function forgetShownOutcome(): void {
  safeSessionStorage.removeItem(SHOWN_OUTCOME_KEY)
}

function readShownOutcome(): DesktopLoginRedemptionStatus | null {
  const raw = safeSessionStorage.getItem(SHOWN_OUTCOME_KEY)
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { status, at } = parsed as { status?: unknown; at?: unknown }
    const age = typeof at === 'number' ? Date.now() - at : Infinity
    if (
      typeof status !== 'string' ||
      !SETTLED_STATUSES.has(status) ||
      age < 0 ||
      age > SHOWN_OUTCOME_TTL_MS
    ) {
      return null
    }
    return status as DesktopLoginRedemptionStatus
  } catch {
    return null
  }
}

function reportSettledStatus(status: DesktopLoginRedemptionStatus): void {
  if (statusClaimed || onApprovalRoute()) {
    desktopLoginRedemptionStatus.value = status
    rememberShownOutcome(status)
    return
  }
  cancelStatusRelease()
  desktopLoginRedemptionStatus.value = 'idle'
}

export function claimDesktopLoginRedemptionStatus(): void {
  cancelStatusRelease()
  statusClaimed = true
}

export function restoreShownDesktopLoginRedemptionStatus(): boolean {
  const status = readShownOutcome()
  if (!status) {
    forgetShownOutcome()
    return false
  }
  desktopLoginRedemptionStatus.value = status
  return true
}

export function releaseDesktopLoginRedemptionStatus(): void {
  cancelStatusRelease()
  statusClaimed = false
  forgetShownOutcome()
  if (isDesktopLoginRedemptionSettled(desktopLoginRedemptionStatus.value)) {
    desktopLoginRedemptionStatus.value = 'idle'
    return
  }
  const scope = effectScope(true)
  pendingStatusRelease = scope
  scope.run(() =>
    watch(
      desktopLoginRedemptionStatus,
      (status) => {
        if (!isDesktopLoginRedemptionSettled(status)) return
        cancelStatusRelease()
        desktopLoginRedemptionStatus.value = 'idle'
      },
      { flush: 'sync' },
    ),
  )
}

export function hasPendingDesktopLoginCode(): boolean {
  const code = getPreservedQueryParam(NAMESPACE, DESKTOP_LOGIN_CODE_KEY)
  return code !== undefined && DESKTOP_LOGIN_CODE_PATTERN.test(code)
}

async function redeemPendingDesktopLoginCode(): Promise<void> {
  if (draining) {
    retriggerRequested = true
    return
  }
  draining = true
  try {
    do {
      retriggerRequested = false
      const code = getPreservedQueryParam(NAMESPACE, DESKTOP_LOGIN_CODE_KEY)
      if (!code) continue
      if (!DESKTOP_LOGIN_CODE_PATTERN.test(code)) {
        clearPreservedQuery(NAMESPACE)
        continue
      }
      await redeemCode(code)
      if (code !== getPreservedQueryParam(NAMESPACE, DESKTOP_LOGIN_CODE_KEY))
        retriggerRequested = true
    } while (retriggerRequested)
  } catch (error) {
    console.error('[DesktopLoginRedemption] Redemption failed:', error)
    clearPreservedQuery(NAMESPACE)
    reportSettledStatus('failed')
  } finally {
    draining = false
  }
}

function installAuthWatcherOnce(): void {
  if (authWatcherInstalled) return
  authWatcherInstalled = true
  watch(
    () => useAuthStore().currentUser,
    () => {
      void redeemPendingDesktopLoginCode()
    },
  )
}

export function installDesktopLoginRedemption(router: Router): void {
  activeRouter = router
  router.afterEach(() => {
    installAuthWatcherOnce()
    void redeemPendingDesktopLoginCode()
  })
}
