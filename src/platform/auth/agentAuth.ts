import { authCredentialOf } from '@comfyorg/api-client/authCredential'
import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import { webSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { AgentCredentialRail } from '@comfyorg/telemetry/types'

import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import {
  isDesktopHostSignedIn,
  reportDesktopHostWorkspaceTokenRefused,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'

import {
  PARTNER_NODE_TOKEN_HEADER,
  agentPartnerNodeToken,
} from './agentPartnerNodeToken'

type AgentAuthRequestInit = NonNullable<Parameters<typeof api.fetchApi>[1]>

function credentialValue(header: AuthHeader): string {
  return 'X-API-KEY' in header
    ? header['X-API-KEY']
    : header.Authorization.slice('Bearer '.length)
}

let lastAgentCredential: string | null = null

/**
 * The most recent credential a local (non-cloud) agent request actually
 * attached, kept so an account switch can snapshot the outgoing account's
 * value before anything else overwrites it. See `agentOwnerHandoff.ts`.
 */
export function peekLastAgentCredential(): string | null {
  return lastAgentCredential
}

function isApiKeySession(): boolean {
  const authStore = useAuthStore()
  return (
    !isDesktopHostSignedIn() &&
    !authStore.currentUser &&
    !authStore.sessionOnlyUser &&
    useApiKeyAuthStore().isAuthenticated
  )
}

/** Whether the credential itself names the workspace: a Desktop host session or an API key, on every distribution. */
export function isWorkspaceBoundCredential(): boolean {
  return isDesktopHostSignedIn() || isApiKeySession()
}

async function agentAuthHeader(): Promise<AuthHeader | null> {
  if (isApiKeySession()) return useApiKeyAuthStore().getAuthHeader()
  const authStore = useAuthStore()
  if (!authStore.isAuthenticated) return null
  return {
    Authorization: `Bearer ${await authStore.getWorkspaceAuthTokenOrThrow()}`,
  }
}

/** Returns the credential for Agent-owned Global Settings rows. */
export async function agentSettingsAuthHeader(): Promise<AuthHeader | null> {
  try {
    if (isCloud) return await useAuthStore().getWorkspaceAuthHeader()
    return await agentAuthHeader()
  } catch {
    return null
  }
}

/** Which credential source Agent-owned Global Settings rows read from now. */
export type { AgentCredentialRail }

/**
 * Names the source `agentSettingsAuthHeader` asks, so a missing credential can
 * be reported with the rail that produced nothing.
 */
export function agentSettingsCredentialRail(): AgentCredentialRail {
  if (isDesktopHostSignedIn()) return 'desktop_host'
  if (isCloud) return 'workspace_token'
  if (isApiKeySession()) return 'api_key'
  if (!useAuthStore().isAuthenticated) return 'signed_out'
  return webSessionRequests() ? 'web_session' : 'workspace_token'
}

export async function withAgentAuth(
  init: AgentAuthRequestInit,
): Promise<AgentAuthRequestInit> {
  if (isCloud) return init
  const header = await agentAuthHeader()
  if (!header) return init
  const headers = new Headers(init.headers)
  for (const [name, value] of Object.entries(header)) headers.set(name, value)
  const attached = authCredentialOf(header)
  lastAgentCredential = credentialValue(header)
  const partnerNodeToken = await agentPartnerNodeToken(init.signal ?? undefined)
  if (partnerNodeToken) headers.set(PARTNER_NODE_TOKEN_HEADER, partnerNodeToken)
  return {
    ...init,
    headers,
    redirect: 'error',
    onAuthScheme: () => init.onAuthScheme?.('cloud-auth-header'),
    onAuthCredential: () => init.onAuthCredential?.(attached),
  }
}

let lastSocketCredential: string | null = null
let lastSocketCredentialRail: AgentCredentialRail | null = null
let socketAuthReads = 0

function cloudSocketCredentialRail(
  params: URLSearchParams | null,
): AgentCredentialRail {
  if (params?.has('token')) return 'workspace_token'
  return params && webSessionRequests() ? 'web_session' : 'signed_out'
}

export async function agentSocketAuthParams(): Promise<URLSearchParams | null> {
  const read = ++socketAuthReads
  if (isCloud) {
    const cloudParams = await api.socketAuthParams()
    if (read === socketAuthReads)
      lastSocketCredentialRail = cloudSocketCredentialRail(cloudParams)
    return cloudParams
  }
  const params = new URLSearchParams()
  const header = await agentAuthHeader()
  const credential = header ? credentialValue(header) : null
  if (read === socketAuthReads) {
    lastSocketCredential = credential
    lastSocketCredentialRail =
      credential === null ? 'signed_out' : agentSettingsCredentialRail()
  }
  if (credential !== null) params.set('token', credential)
  return params
}

/** The credential rail the events socket last opened with; null before any read. */
export function agentSocketCredentialRail(): AgentCredentialRail | null {
  return lastSocketCredentialRail
}

/**
 * The events socket refused the credential it connected with. On Desktop, the
 * next connect asks Desktop for a new token instead of resending that one.
 */
export function reportAgentSocketCredentialRefused(): void {
  if (lastSocketCredential !== null && isDesktopHostSignedIn())
    reportDesktopHostWorkspaceTokenRefused(lastSocketCredential)
}

export function hasAgentCredential(): boolean {
  // A stored key is only a credential once the store has validated it. Its header
  // is readable the moment a key is on disk, while `isApiKeySession` additionally
  // requires `isAuthenticated`, so accepting the header alone let the send path
  // skip `ensureSignedIn` and then attach nothing: the turn left unauthenticated
  // instead of asking the user to sign in.
  const keys = useApiKeyAuthStore()
  return (
    useAuthStore().isAuthenticated ||
    (keys.isAuthenticated && keys.getAuthHeader() !== null)
  )
}

/**
 * How long the sign-in gate waits for a stored key to finish validating before
 * it asks the user to sign in instead. Matches `ANSWER_ASK_TIMEOUT_MS` in
 * `agentRestClient`: a single POST that has not answered in this long is hung,
 * not slow.
 */
const KEY_VALIDATION_TIMEOUT_MS = 15_000

function devProxySuppliesCredential(): boolean {
  return (
    import.meta.env.MODE === 'development' &&
    import.meta.env.VITE_DEV_AGENT_PROXY_CREDENTIAL === 'true'
  )
}

/**
 * The user credential, read only once any in-flight API-key validation has
 * settled.
 *
 * A stored key is readable the moment it is on disk and `getUserAuthHeader`
 * hands it back as-is, while `agentAuthHeader` attaches it only once the key
 * store reports a session. Waiting makes the two agree: without it the gate
 * reports a credential during validation, the sign-in dialog is skipped, and
 * then nothing is attached. Waiting rather than refusing also keeps a valid
 * stored key from being asked to sign in again over a window it is about to
 * win. It resolves immediately when no validation is in flight.
 *
 * The wait is bounded. `whenValidated` is waiting on `createCustomer`, which
 * goes through `fetchWithUnifiedRemint` with no signal and no timeout, so a
 * validation that hangs would hang the send: no turn, no dialog, no feedback.
 * Before this gate waited at all, a hung validation simply sent
 * unauthenticated, so waiting without a bound would trade one failure for a
 * worse one. On timeout we read the header anyway, and the `isApiKeySession`
 * check below still refuses an unvalidated key, so the user is asked to sign in
 * rather than left waiting.
 */
async function settledUserAuthHeader(): Promise<AuthHeader | null> {
  let expiry: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      useApiKeyAuthStore().whenValidated(),
      new Promise<void>((resolve) => {
        expiry = setTimeout(resolve, KEY_VALIDATION_TIMEOUT_MS)
      }),
    ])
  } finally {
    // The losing branch of a race stays pending; without this a send leaves a
    // live timer behind on every turn.
    if (expiry !== undefined) clearTimeout(expiry)
  }
  const header = await useAuthStore().getUserAuthHeader()
  if (header && 'X-API-KEY' in header && !isApiKeySession()) return null
  return header
}

export async function ensureSignedIn(): Promise<boolean> {
  if (await settledUserAuthHeader()) return true
  if (devProxySuppliesCredential()) return true
  try {
    if (!(await useAuthDialogs().showSignInDialog())) return false
  } catch (error) {
    reportError(error, {
      surface: 'agent',
      errorType: 'failure_opening_agent_sign_in_dialog',
      level: 'warning',
    })
    return false
  }
  // The dialog may have stored a fresh key, whose validation is in flight.
  return hasAgentCredential() || (await settledUserAuthHeader()) !== null
}
