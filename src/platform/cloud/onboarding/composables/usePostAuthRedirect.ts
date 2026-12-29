import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useOAuthPostLoginRedirect } from '@/platform/cloud/oauth/useOAuthPostLoginRedirect'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'
import {
  canReturnFromHub,
  rememberHubReturn,
} from '@/platform/cloud/signedOutPreview/guestReturn'

/**
 * Shared post-authentication redirect logic used by both CloudLoginView and
 * CloudSignupView. Handles OAuth resume, previousFullPath redirect, and
 * default redirect after successful sign-in or sign-up.
 */
export function usePostAuthRedirect(options: {
  authError: Ref<string>
  successSummary: string
  defaultRedirect: () => RouteLocationRaw
}) {
  const { t } = useI18n()
  const router = useRouter()
  const route = useRoute()
  const toast = useToast()
  const { resumeOAuthIfNeeded } = useOAuthPostLoginRedirect()

  async function onAuthSuccess(newHubUserId?: string) {
    toast.success(options.successSummary, { duration: 2000 })

    const startingQuery = route.query
    const oauthResume = await resumeOAuthIfNeeded(route.query)
    if (oauthResume.kind === 'error') {
      // authError renders only in email-form mode; surface the failure via
      // a toast so social-login users (Google / GitHub) can see it too.
      options.authError.value = oauthResume.message
      toast.error(t('oauth.consent.sessionErrorToastSummary'), {
        description: oauthResume.message,
        duration: 4000,
      })
      return
    }
    if (oauthResume.kind === 'resumed') return

    const previousFullPath = getSafePreviousFullPath(route.query)
    if (previousFullPath) {
      if (newHubUserId) {
        const allowed = await canReturnFromHub(startingQuery, previousFullPath)
        if (route.query !== startingQuery) return
        if (allowed) rememberHubReturn(newHubUserId)
      }
      await router.replace(previousFullPath)
      return
    }

    await router.push(options.defaultRedirect())
  }

  return { onAuthSuccess }
}
