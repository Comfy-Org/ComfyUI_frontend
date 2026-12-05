import { ref } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { isEmbeddedWebView } from '@comfyorg/account-core/webviewDetection'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useSessionCookie } from '@/platform/auth/session/useSessionCookie'
import { useSocialSignIn } from '@/platform/auth/social/useSocialSignIn'
import { presentSsoRequired } from '@/platform/auth/sso/ssoRequired'
import { useSsoRequiredInlineHost } from '@/platform/auth/sso/ssoRequiredInline'
import { resolveSsoReturnTo } from '@/platform/cloud/onboarding/composables/useSsoSignIn'
import { usePostAuthRedirect } from '@/platform/cloud/onboarding/composables/usePostAuthRedirect'
import { SSO_ENTRY_OPEN_QUERY } from '@/platform/cloud/onboarding/sso/ssoEntryQuery'
import { useAuthStore } from '@/stores/authStore'

type AuthMode = 'social' | 'email' | 'sso'

export function useCloudAuthPage(options: {
  isNewUser?: boolean
  successSummary: string
  defaultRedirect: () => RouteLocationRaw
}) {
  const route = useRoute()
  const router = useRouter()
  const { flags } = useFeatureFlags()
  const { notice: ssoRequiredNotice } = useSsoRequiredInlineHost(
    options.isNewUser ? 'cloud_signup' : 'cloud_login'
  )
  const authError = ref('')
  const authMode = ref<AuthMode>(
    flags.ssoEnabled && route.query.sso === SSO_ENTRY_OPEN_QUERY.sso
      ? 'sso'
      : 'social'
  )

  const { onAuthSuccess: redirectAfterAuth } = usePostAuthRedirect({
    authError,
    successSummary: options.successSummary,
    defaultRedirect: options.defaultRedirect
  })

  async function onAuthSuccess() {
    if (flags.ssoEnabled && (await useSessionCookie().sessionRequiresSso())) {
      const authStore = useAuthStore()
      presentSsoRequired('firebase_sign_in', {
        email: authStore.userEmail ?? undefined,
        returnTo: resolveSsoReturnTo(route, router)
      })
      await authStore.logout()
      return
    }
    await redirectAfterAuth()
  }

  const social = useSocialSignIn({
    isNewUser: () => options.isNewUser,
    onSignedIn: onAuthSuccess
  })

  return {
    authError,
    authMode,
    ssoRequiredNotice,
    onAuthSuccess,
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
    }
  }
}
