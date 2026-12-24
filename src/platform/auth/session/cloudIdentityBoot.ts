import { until } from '@vueuse/core'
import { withTimeout } from 'es-toolkit'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  readsSignedInWebSession,
  useCloudWebSessionStore,
} from '@/platform/auth/session/cloudWebSessionStore'
import {
  isWorkspaceAccountPromotionStalled,
  needsWorkspaceAccountChoice,
  redeemSignInHandoff,
  resolveWorkspaceAccountChoice,
  trackWorkspaceSignInBoot,
} from '@/platform/auth/session/workspaceSignInHandoff'
import type { SignInHandoff } from '@/platform/auth/session/workspaceSignInHandoff'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { readOpenCloudLaunch } from '@/platform/workspace/openCloudLaunch'

export type CloudSignIn = 'signed_in' | 'signed_out' | 'pending'

const DIFFERENT_LOGIN_SIGN_OUT_TIMEOUT_MS = 5_000
const LAUNCHED_WORKSPACE_LOOKUP_TIMEOUT_MS = 10_000

const boots = new WeakMap<object, Promise<void>>()

/** With SSO on, a signed-in session outranks a stored key; the key stays the fallback. */
async function storedApiKeyIsTheLogin(): Promise<boolean> {
  if (useApiKeyAuthStore().getApiKey() === null) return false
  const { flags } = useFeatureFlags()
  if (!flags.ssoEnabled) return true
  return !(await readsSignedInWebSession())
}

async function bootIdentity(requireWebSession: boolean): Promise<void> {
  const auth = useAuthStore()
  if (
    !requireWebSession &&
    auth.currentUser === null &&
    (await storedApiKeyIsTheLogin())
  )
    return
  const webSession = useCloudWebSessionStore()
  if (!webSession.start()) return
  await webSession.whenReady()
  const sessionId = webSession.signedInUser?.id
  if (
    sessionId &&
    auth.currentUser &&
    webSession.rememberedIdentityDiffers(sessionId)
  ) {
    await until(() => auth.currentUser === null).toBe(true, {
      timeout: DIFFERENT_LOGIN_SIGN_OUT_TIMEOUT_MS,
    })
  }
}

async function bootOnce(requireWebSession: boolean): Promise<void> {
  const handoff = await redeemSignInHandoff(useAuthStore().loginWithCustomToken)
  if (isWorkspaceAccountPromotionStalled()) return
  await bootIdentity(requireWebSession)
  if (!needsWorkspaceAccountChoice()) return
  if (await confirmsLaunchAccount(handoff)) resolveWorkspaceAccountChoice()
}

async function confirmsLaunchAccount(handoff: SignInHandoff): Promise<boolean> {
  if (handoff.kind === 'signed_in') return confirmedCloudSignIn(handoff.uid)
  const webSession = useCloudWebSessionStore()
  if (await webSession.confirmedRestoredSignIn()) return true
  return (
    handoff.kind === 'no_opener' &&
    webSession.signedInFromSharedCookie() &&
    sessionOpensLaunchedWorkspace()
  )
}

async function sessionOpensLaunchedWorkspace(): Promise<boolean> {
  const signedInUserId = () => useCloudWebSessionStore().signedInUser?.id
  const userId = signedInUserId()
  const targetId = readOpenCloudLaunch(globalThis.location.href)?.targetId
  if (!targetId) return false
  const isListed = await withTimeout(
    () => workspaceApi.list({ skipStatusRetry: true }),
    LAUNCHED_WORKSPACE_LOOKUP_TIMEOUT_MS,
  )
    .then(({ workspaces }) => workspaces.some(({ id }) => id === targetId))
    .catch(() => false)
  return isListed && signedInUserId() === userId
}

/** Checks that the proof from this sign-in opened the active Cloud session. */
export async function confirmedCloudSignIn(
  firebaseUid: string,
): Promise<boolean> {
  const webSession = useCloudWebSessionStore()
  webSession.start()
  return webSession.isActive()
    ? webSession.confirmedInteractiveSignIn(firebaseUid)
    : useAuthStore().currentUser?.uid === firebaseUid
}

/** Starts the web session once Firebase has restored, so it sees the remembered login. */
export function bootCloudIdentity(requireWebSession = false): Promise<void> {
  const webSession = useCloudWebSessionStore()
  const boot =
    boots.get(webSession) ??
    bootOnce(requireWebSession).catch((error: unknown) => {
      boots.delete(webSession)
      throw error
    })
  boots.set(webSession, boot)
  trackWorkspaceSignInBoot(boot)
  return boot
}

export async function cloudSignIn({
  requireWebSession = false,
}: { requireWebSession?: boolean } = {}): Promise<CloudSignIn> {
  const auth = useAuthStore()
  const hasTokenLogin = async () => (await auth.getAuthHeader()) !== null
  await bootCloudIdentity(requireWebSession)
  if (
    isWorkspaceAccountPromotionStalled() ||
    (!requireWebSession && needsWorkspaceAccountChoice())
  )
    return 'signed_out'
  const webSession = useCloudWebSessionStore()
  if (requireWebSession) {
    return webSession.start() ? webSession.whenDecided() : 'signed_out'
  }
  await webSession.whenSessionCreated()
  if (!webSession.isActive()) {
    return (await hasTokenLogin()) ? 'signed_in' : 'signed_out'
  }
  const { state } = webSession
  if (state.phase === 'signed_in') return 'signed_in'
  if (state.phase === 'signed_out' && state.outcome === 'revoked') {
    return 'signed_out'
  }
  if (await hasTokenLogin()) return 'signed_in'
  return state.phase === 'retry_wait' ? 'pending' : 'signed_out'
}
