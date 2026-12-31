import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { useDialogService } from '@/services/dialogService'

/** Asks the user to sign in again, then returns them to Settings, Account. */
export function useFreshSignIn() {
  const { t } = useI18n()
  const router = useRouter()
  const dialogService = useDialogService()

  function accountSettingsPath(): string {
    const current = router.currentRoute.value
    return router.resolve({
      path: current.path,
      query: { ...current.query, settings: 'account' },
    }).fullPath
  }

  async function askForFreshSignIn(): Promise<void> {
    const confirmed = await dialogService.confirm({
      title: t('auth.reauthRequired.title'),
      message: t('auth.reauthRequired.message'),
    })
    if (!confirmed) return
    const { href } = router.resolve({
      name: 'cloud-login',
      query: {
        switchAccount: 'true',
        previousFullPath: encodeURIComponent(accountSettingsPath()),
      },
    })
    window.location.assign(href)
  }

  return { askForFreshSignIn }
}
