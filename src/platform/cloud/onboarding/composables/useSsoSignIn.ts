import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, readonly, ref } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import {
  discoverSso,
  sendsToSso,
  ssoStartUrl,
} from '@comfyorg/account-core/sso'
import type { SsoSignInVia } from '@comfyorg/account-core/sso'
import type { SsoSurface } from '@comfyorg/account-core/telemetry'

import {
  cancelWorkspaceSignInHandoff,
  needsWorkspaceAccountChoice,
  workspaceSsoReturnTo,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { toSsoReturnPath } from '@/platform/auth/sso/ssoReturnPath'
import {
  trackSsoContinueClicked,
  trackSsoSignInFailed,
} from '@/platform/auth/sso/ssoTelemetry'

import {
  captureOAuthRequestId,
  getOAuthRequestId,
} from '@/platform/cloud/oauth/oauthState'
import type {
  SsoSignInEvent,
  SsoSignInState,
} from '@/platform/cloud/onboarding/sso/ssoSignInState'
import {
  isSsoBusy,
  reduceSsoSignIn,
} from '@/platform/cloud/onboarding/sso/ssoSignInState'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'

const SSO_DEFAULT_RETURN_TO = '/cloud/user-check'

export function resolveSsoReturnTo(
  route: RouteLocationNormalizedLoaded,
  router: Router,
): string {
  const oauthRequestId =
    captureOAuthRequestId(route.query) ?? getOAuthRequestId()
  if (oauthRequestId) {
    return toSsoReturnPath(
      router.resolve({
        name: 'cloud-oauth-consent',
        query: { oauth_request_id: oauthRequestId },
      }).href,
    )
  }
  return getSafePreviousFullPath(route.query) ?? SSO_DEFAULT_RETURN_TO
}

export function useSsoSignIn(surface: SsoSurface) {
  const route = useRoute()
  const router = useRouter()
  const state = ref<SsoSignInState>({ phase: 'idle' })
  const dispatch = (event: SsoSignInEvent) => {
    state.value = reduceSsoSignIn(state.value, event)
  }
  const busy = computed(() => isSsoBusy(state.value))

  const disposal = new AbortController()
  const isDisposed = () => disposal.signal.aborted
  onScopeDispose(() => disposal.abort())

  useEventListener(window, 'pageshow', (event) => {
    if (!event.persisted) return
    if (state.value.phase === 'redirecting') {
      trackSsoSignInFailed('cancelled', surface)
    }
    dispatch({ type: 'restored' })
  })

  async function trySso(
    email: string,
    via: SsoSignInVia = 'sso-entry',
  ): Promise<boolean> {
    if (busy.value) return true
    dispatch({ type: 'submitted' })
    const discovery = await discoverSso(email, {
      fetchImpl: (input, init) => fetch(input, init),
      signal: disposal.signal,
    })
    if (isDisposed()) return true
    dispatch({ type: 'discovered', discovery, via })
    if (!sendsToSso(discovery, via)) return false
    if (needsWorkspaceAccountChoice()) {
      const recoveryAllowed = await cancelWorkspaceSignInHandoff()
      if (isDisposed()) return true
      if (recoveryAllowed === false) {
        await router.replace({
          name: 'cloud-workspace-account',
          query: {
            previousFullPath: encodeURIComponent(
              resolveSsoReturnTo(route, router),
            ),
          },
        })
        return true
      }
    }
    trackSsoContinueClicked(surface)
    window.location.assign(
      ssoStartUrl({
        email,
        returnTo: workspaceSsoReturnTo(
          resolveSsoReturnTo(route, router),
          email,
        ),
        origin: window.location.origin,
      }),
    )
    return true
  }

  return { state: readonly(state), busy, trySso }
}
