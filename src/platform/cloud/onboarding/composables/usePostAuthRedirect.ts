import type { Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RouteLocationRaw } from 'vue-router'
import { useRoute, useRouter } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { useOAuthPostLoginRedirect } from '@/platform/cloud/oauth/useOAuthPostLoginRedirect'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'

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

  async function onAuthSuccess() {
    toast.success(options.successSummary, { duration: 2000 })

    const oauthResume = await resumeOAuthIfNeeded(route.query)
    if (oauthResume.kind === 'error') {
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
      await router.replace(previousFullPath)
      return
    }

    await router.push(options.defaultRedirect())
  }

  return { onAuthSuccess }
}
