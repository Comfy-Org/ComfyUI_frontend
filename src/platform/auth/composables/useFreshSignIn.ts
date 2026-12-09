import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { useDialogService } from '@/services/dialogService'

/**
 * Asks the user to sign in again, then sends them through the cloud login
 * with switchAccount, which signs them out first and returns them to the page
 * they were on. Used when an action needs a recent sign-in.
 */
export function useFreshSignIn() {
  const { t } = useI18n()
  const router = useRouter()
  const dialogService = useDialogService()

  async function askForFreshSignIn(): Promise<void> {
    const confirmed = await dialogService.confirm({
      title: t('auth.reauthRequired.title'),
      message: t('auth.reauthRequired.message')
    })
    if (!confirmed) return
    const { href } = router.resolve({
      name: 'cloud-login',
      query: {
        switchAccount: 'true',
        previousFullPath: encodeURIComponent(router.currentRoute.value.fullPath)
      }
    })
    window.location.assign(href)
  }

  return { askForFreshSignIn }
}
