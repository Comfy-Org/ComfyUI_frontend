import { isEmbeddedWebView } from '@comfyorg/account-core/webviewDetection'
import { getAdditionalUserInfo } from 'firebase/auth'
import type { UserCredential } from 'firebase/auth'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { confirmedCloudSignIn } from '@/platform/auth/session/cloudIdentityBoot'
import { useSessionCookie } from '@/platform/auth/session/useSessionCookie'
import {
  needsWorkspaceAccountChoice,
  resolveWorkspaceAccountChoice,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { useSocialSignIn } from '@/platform/auth/social/useSocialSignIn'
import { SSO_ENTRY_OPEN_QUERY } from '@/platform/auth/sso/ssoEntryQuery'
import { presentSsoRequired } from '@/platform/auth/sso/ssoRequired'
import { useSsoRequiredInlineHost } from '@/platform/auth/sso/ssoRequiredInline'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { usePostAuthRedirect } from '@/platform/cloud/onboarding/composables/usePostAuthRedirect'
import { resolveSsoReturnTo } from '@/platform/cloud/onboarding/composables/useSsoSignIn'

type AuthMode = 'social' | 'email' | 'sso'

/**
 * State shared by CloudLoginView and CloudSignupView. Sign-up passes
 * `isNewUser` so the provider reports the right telemetry action; the two pages
 * are otherwise identical.
 */
export function useCloudAuthPage(options: {
  isNewUser?: boolean
  successSummary: string
  defaultRedirect: () => RouteLocationRaw
}) {
  const { t } = useI18n()
  const route = useRoute()
  const router = useRouter()
  const { flags } = useFeatureFlags()
  const { notice: ssoRequiredNotice } = useSsoRequiredInlineHost(
    options.isNewUser ? 'cloud_signup' : 'cloud_login',
  )
  const authError = ref('')
  const authMode = ref<AuthMode>(
    flags.ssoEnabled && route.query.sso === SSO_ENTRY_OPEN_QUERY.sso
      ? 'sso'
      : 'social',
  )

  const { onAuthSuccess: redirectAfterAuth } = usePostAuthRedirect({
    authError,
    successSummary: options.successSummary,
    defaultRedirect: options.defaultRedirect,
  })

  async function newHubUserId(credential: UserCredential) {
    if (!options.isNewUser || route.query.hub_signup !== '1') return
    if (!getAdditionalUserInfo(credential)?.isNewUser) return
    if (!(await confirmedCloudSignIn(credential.user.uid))) return
    return useAuthStore().userId
  }

  /**
   * Firebase accepts an account an SSO organization holds; ingest refuses its
   * session. That account is signed out again and sent to SSO.
   */
  async function onAuthSuccess(credential: UserCredential) {
    if (flags.ssoEnabled && (await useSessionCookie().sessionRequiresSso())) {
      const authStore = useAuthStore()
      presentSsoRequired('firebase_sign_in', {
        email: authStore.userEmail ?? undefined,
        returnTo: resolveSsoReturnTo(route, router),
      })
      await authStore.logout()
      return
    }
    if (needsWorkspaceAccountChoice()) {
      if (!(await confirmedCloudSignIn(credential.user.uid))) {
        authError.value = t('oauth.consent.sessionError')
        return
      }
      resolveWorkspaceAccountChoice()
    }
    const startingQuery = route.query
    const hubUserId = await newHubUserId(credential)
    if (route.query !== startingQuery) return
    await redirectAfterAuth(hubUserId)
  }

  const social = useSocialSignIn({
    isNewUser: () => options.isNewUser,
    onSignedIn: onAuthSuccess,
  })

  return {
    authError,
    authMode,
    ssoRequiredNotice,
    onAuthSuccess,
    /** Snapshots, not refs: neither can change while the page is mounted. */
    isSecureContext: globalThis.isSecureContext,
    showGoogleSsoInAppBrowserNotice: isEmbeddedWebView(),
    switchToEmailForm: () => {
      authMode.value = 'email'
    },
    switchToSsoForm: () => {
      authMode.value = 'sso'
    },
    switchToSocialLogin: () => {
      authMode.value = 'social'
    },
    signInWithGoogle: () => {
      authError.value = ''
      return social.signInWithGoogle()
    },
    signInWithGithub: () => {
      authError.value = ''
      return social.signInWithGithub()
    },
  }
}
