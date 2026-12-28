import { createPkceRequest } from '@comfyorg/account-core/oauthPkce'
import type { WebSession } from '@comfyorg/account-core/webSession'
import {
  awaitWithAbort,
  combineAbortSignals,
  createTimeoutSignal,
  throwIfAborted,
} from '@comfyorg/api-client/abortSignal'
import { zDesktopLoginCodeExchangeResponse } from '@comfyorg/ingest-types/zod'
import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'
import { ref } from 'vue'
import { z } from 'zod'

import { getComfyWorkspaceOrigin } from '@/config/comfyApi'
import { clearInteractiveSignIn } from '@/platform/auth/session/interactiveSignInMarker'
import { isSsoSession } from '@/platform/auth/session/ssoReentryStorage'
import { withSafeExtensionBootPath } from '@/platform/customNodes/safeExtensionBoot'
import { api } from '@/scripts/api'

const START_PARAM = 'workspace_sign_in'
const ACCOUNT_CHOICE_KEY = 'Comfy.WorkspaceSignIn.AccountChoice'
const SSO_RETURN_KEY = 'Comfy.WorkspaceSignIn.SsoReturn'
export const WORKSPACE_SSO_RETURN_PARAM = 'workspace_sso_return'
const REQUEST_MESSAGE = 'comfy.workspace-sign-in.request'
const CODE_MESSAGE = 'comfy.workspace-sign-in.code'
const FAILED_MESSAGE = 'comfy.workspace-sign-in.failed'
const REPLY_TIMEOUT_MS = 25_000
const EXCHANGE_TIMEOUT_MS = 10_000
const FIREBASE_TIMEOUT_MS = 10_000

const zWorkspaceReply = z.discriminatedUnion('type', [
  z.object({ type: z.literal(CODE_MESSAGE), code: z.string().min(1) }),
  z.object({ type: z.literal(FAILED_MESSAGE) }),
])

let requested = false
let launchAccountId: string | null = null
interface ActiveHandoff {
  controller: AbortController
  promoting: boolean
  boot?: Promise<void>
}

let activeHandoff: ActiveHandoff | undefined
const accountChoicePending = ref(false)
const promotion = ref<'idle' | 'promoting' | 'stalled'>('idle')

export function isWorkspaceAccountPromotionPending(): boolean {
  return promotion.value !== 'idle'
}

export function isWorkspaceAccountPromotionStalled(): boolean {
  return promotion.value === 'stalled'
}

export function workspaceSsoReturnTo(path: string, email?: string): string {
  const returnPath = withSafeExtensionBootPath(path)
  if (!needsWorkspaceAccountChoice()) return returnPath
  const nonce = globalThis.crypto.randomUUID()
  const result = safeSessionStorage.setItem(
    SSO_RETURN_KEY,
    JSON.stringify({ nonce, email: email?.trim().toLowerCase() }),
  )
  if (result !== 'ok') return returnPath
  const url = new URL(returnPath, globalThis.location.origin)
  url.searchParams.set(WORKSPACE_SSO_RETURN_PARAM, nonce)
  return `${url.pathname}${url.search}${url.hash}`
}

const zSsoReturn = z.object({ nonce: z.string(), email: z.string().optional() })

function matchingWorkspaceSsoReturn(nonce: unknown) {
  if (!needsWorkspaceAccountChoice() || typeof nonce !== 'string') return
  const raw = safeSessionStorage.getItem(SSO_RETURN_KEY)
  if (!raw) return
  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    safeSessionStorage.removeItem(SSO_RETURN_KEY)
    return
  }
  const attempt = zSsoReturn.safeParse(stored)
  return attempt.success && nonce === attempt.data.nonce
    ? attempt.data
    : undefined
}

export function isWorkspaceSsoReturn(nonce: unknown): boolean {
  return matchingWorkspaceSsoReturn(nonce) !== undefined
}

export function settleWorkspaceSsoReturn(
  nonce: unknown,
  ssoError: unknown,
  user: WebSession['user'] | undefined,
): void {
  const attempt = matchingWorkspaceSsoReturn(nonce)
  if (!attempt) return
  safeSessionStorage.removeItem(SSO_RETURN_KEY)
  if (
    !ssoError &&
    user &&
    isSsoSession(user) &&
    user.emailVerified &&
    attempt.email === user.email.toLowerCase()
  ) {
    resolveWorkspaceAccountChoice()
  }
}

export function needsWorkspaceAccountChoice(): boolean {
  return accountChoicePending.value
}

/** Waits for a promotion and reports whether another sign-in can proceed. */
export function cancelWorkspaceSignInHandoff(): Promise<boolean> | undefined {
  requested = false
  launchAccountId = null
  if (isWorkspaceAccountPromotionStalled()) return Promise.resolve(false)
  if (activeHandoff?.promoting) {
    return activeHandoff.boot?.then(() => !isWorkspaceAccountPromotionStalled())
  }
  activeHandoff?.controller.abort()
}

export function trackWorkspaceSignInBoot(boot: Promise<void>): void {
  const handoff = activeHandoff
  if (!handoff || handoff.boot) return
  const clear = () => {
    if (activeHandoff === handoff) {
      activeHandoff = undefined
      if (promotion.value === 'promoting') promotion.value = 'idle'
    }
  }
  handoff.boot = boot.then(clear, clear)
}

export function resolveWorkspaceAccountChoice(): void {
  void cancelWorkspaceSignInHandoff()
  safeSessionStorage.removeItem(ACCOUNT_CHOICE_KEY)
  safeSessionStorage.removeItem(SSO_RETURN_KEY)
  accountChoicePending.value = false
}

/** Keeps an explicit launch in account recovery until the user confirms an account. */
export function requireWorkspaceAccountChoice(): void {
  clearInteractiveSignIn()
  safeSessionStorage.removeItem(SSO_RETURN_KEY)
  accountChoicePending.value = true
  safeSessionStorage.setItem(ACCOUNT_CHOICE_KEY, '1')
}

/** Whether the Comfy Workspace launch named this Cloud user as the account that started it. */
export function isWorkspaceLaunchAccount(userId: string | undefined): boolean {
  return userId !== undefined && userId === launchAccountId
}

/** Takes the Comfy Workspace sign-in request off the URL before routing. */
export function captureSignInHandoff(): void {
  const url = new URL(globalThis.location.href)
  launchAccountId = url.searchParams.get(START_PARAM)
  const markedLaunch = launchAccountId !== null
  if (markedLaunch) {
    url.searchParams.delete(START_PARAM)
    globalThis.history.replaceState(globalThis.history.state, '', url)
  }
  if (!markedLaunch) {
    accountChoicePending.value ||=
      safeSessionStorage.getItem(ACCOUNT_CHOICE_KEY) === '1'
    return
  }

  requireWorkspaceAccountChoice()
  requested = import.meta.env.VITE_DISABLE_WORKSPACE_SIGN_IN_HANDOFF !== 'true'
}

function requestCode(
  workspace: Window,
  workspaceOrigin: string,
  challenge: string,
  signal: AbortSignal,
): Promise<string | null> {
  return new Promise((resolve) => {
    const finish = (code: string | null) => {
      clearTimeout(timer)
      globalThis.removeEventListener('message', onMessage)
      signal.removeEventListener('abort', onAbort)
      resolve(code)
    }
    const onMessage = (event: MessageEvent) => {
      if (event.source !== workspace || event.origin !== workspaceOrigin) return
      const reply = zWorkspaceReply.safeParse(event.data)
      if (!reply.success) return
      finish(reply.data.type === CODE_MESSAGE ? reply.data.code : null)
    }
    const onAbort = () => finish(null)
    const timer = setTimeout(() => finish(null), REPLY_TIMEOUT_MS)
    globalThis.addEventListener('message', onMessage)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      workspace.postMessage(
        { type: REQUEST_MESSAGE, code_challenge: challenge },
        workspaceOrigin,
      )
    } catch {
      finish(null)
    }
  })
}

async function exchangeForCustomToken(
  code: string,
  verifier: string,
  signal: AbortSignal,
): Promise<string | null> {
  const timeout = createTimeoutSignal(EXCHANGE_TIMEOUT_MS)
  const reportFailure = (reason: 'network' | 'server') => {
    if (signal.aborted) return
    reportError(new Error('Workspace sign-in code exchange failed'), {
      surface: 'auth',
      errorType: 'auth_workspace_handoff_exchange_failed',
      level: 'warning',
      tags: { reason },
    })
  }
  const response = await fetch(
    api.apiURL('/auth/desktop-login-codes/exchange'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier }),
      signal: combineAbortSignals([signal, timeout]),
    },
  ).catch(() => null)
  if (!response?.ok) {
    if (!response || response.status >= 500) {
      reportFailure(response ? 'server' : 'network')
    }
    return null
  }
  const body: unknown = await response.json().catch(() => {
    if (timeout.aborted) reportFailure('network')
    return undefined
  })
  const parsed = zDesktopLoginCodeExchangeResponse.safeParse(body)
  if (!parsed.success || parsed.data.status !== 'complete') return null
  return parsed.data.custom_token ?? null
}

type CustomTokenLogin = (
  token: string,
  signal: AbortSignal,
  onPromoting: () => void,
) => Promise<{ user: { uid: string } }>

async function signInWith(
  login: CustomTokenLogin,
  token: string,
  handoff: ActiveHandoff,
): Promise<string | null> {
  const handoffSignal = handoff.controller.signal
  const deadline = new AbortController()
  const timer = setTimeout(() => {
    if (handoff.promoting) promotion.value = 'stalled'
    deadline.abort(
      new DOMException('Firebase sign-in timed out', 'TimeoutError'),
    )
  }, FIREBASE_TIMEOUT_MS)
  const signal = combineAbortSignals([handoffSignal, deadline.signal])
  try {
    const onPromoting = () => {
      handoff.promoting = true
      promotion.value = 'promoting'
    }
    const { user } = await awaitWithAbort(
      login(token, signal, onPromoting),
      signal,
    )
    return user.uid
  } catch (error) {
    if (handoffSignal.aborted) return null
    reportError(error, {
      surface: 'auth',
      errorType: 'auth_workspace_handoff_sign_in_failed',
      level: 'warning',
    })
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function signInFromWorkspace(
  login: CustomTokenLogin,
  handoff: ActiveHandoff,
): Promise<string | null> {
  const { signal } = handoff.controller
  const workspace: Window | null = globalThis.opener
  try {
    const workspaceOrigin = getComfyWorkspaceOrigin()
    if (!workspace || workspace.closed || !workspaceOrigin) return null

    const pkce = await createPkceRequest()
    throwIfAborted(signal)
    const code = await requestCode(
      workspace,
      workspaceOrigin,
      pkce.challenge,
      signal,
    )
    const token =
      code && (await exchangeForCustomToken(code, pkce.verifier, signal))
    return token && !signal.aborted
      ? await signInWith(login, token, handoff)
      : null
  } finally {
    globalThis.opener = null
  }
}

/** The outcome of a Comfy Workspace sign-in handoff, checked once Cloud's sign-in has settled. */
export type SignInHandoff =
  | { kind: 'none' }
  | { kind: 'failed' }
  | { kind: 'signed_in'; uid: string }

/**
 * Signs this tab in as the Comfy Workspace account that opened it. Only the
 * opening tab, on the configured Workspace origin, can answer.
 */
export async function redeemSignInHandoff(
  login: CustomTokenLogin,
): Promise<SignInHandoff> {
  if (!requested) return { kind: 'none' }
  requested = false
  const handoff: ActiveHandoff = {
    controller: new AbortController(),
    promoting: false,
  }
  activeHandoff = handoff
  const { signal } = handoff.controller
  try {
    const uid = await awaitWithAbort(
      signInFromWorkspace(login, handoff),
      signal,
    )
    return uid && !signal.aborted
      ? { kind: 'signed_in', uid }
      : { kind: 'failed' }
  } catch (error) {
    if (!signal.aborted) {
      reportError(error, {
        surface: 'auth',
        errorType: 'auth_workspace_handoff_failed',
        level: 'warning',
      })
    }
    return { kind: 'failed' }
  } finally {
    if (activeHandoff === handoff && (!handoff.promoting || !handoff.boot)) {
      activeHandoff = undefined
      if (promotion.value === 'promoting') promotion.value = 'idle'
    }
  }
}
