import { computed, readonly, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

export enum ManagerUIState {
  DISABLED = 'disabled',
  LEGACY_UI = 'legacy',
  NEW_UI = 'new',
  INCOMPATIBLE = 'incompatible',
}

let incompatibleToastShown = false

export const showIncompatibleManagerToast = ({ force = false } = {}): void => {
  if (incompatibleToastShown && !force) return
  incompatibleToastShown = true
  useToast().warning(t('manager.incompatibleVersion.title'), {
    description: t('manager.incompatibleVersion.message'),
    duration: 15000,
  })
}

export function getManagerUIState(): ManagerUIState {
  const systemStatsStore = useSystemStatsStore()
  if (!systemStatsStore.isInitialized) {
    return ManagerUIState.DISABLED
  }

  const clientSupportsV4 =
    api.getClientFeatureFlags().supports_manager_v4_ui === true
  const serverSupportsV4 = api.getServerFeature('extension.manager.supports_v4')
  const supportsCsrfPost = api.getServerFeature(
    'extension.manager.supports_csrf_post',
  )
  const hasEnableManager =
    systemStatsStore.systemStats?.system.argv.includes('--enable-manager')

  if (!hasEnableManager) {
    return ManagerUIState.DISABLED
  }

  if (
    systemStatsStore.systemStats?.system.argv.includes(
      '--enable-manager-legacy-ui',
    )
  ) {
    return ManagerUIState.LEGACY_UI
  }

  if (serverSupportsV4 === true && supportsCsrfPost !== true) {
    return ManagerUIState.INCOMPATIBLE
  }

  if (clientSupportsV4 && serverSupportsV4 === true) {
    return ManagerUIState.NEW_UI
  }

  if (serverSupportsV4 === true && !clientSupportsV4) {
    return ManagerUIState.LEGACY_UI
  }

  if (serverSupportsV4 === false) {
    return ManagerUIState.LEGACY_UI
  }

  if (serverSupportsV4 === undefined) {
    return ManagerUIState.NEW_UI
  }

  return ManagerUIState.DISABLED
}

export function useManagerState() {
  const managerUIState = readonly(computed(getManagerUIState))

  const isManagerEnabled = readonly(
    computed((): boolean => {
      return (
        managerUIState.value !== ManagerUIState.DISABLED &&
        managerUIState.value !== ManagerUIState.INCOMPATIBLE
      )
    }),
  )

  const isNewManagerUI = readonly(
    computed((): boolean => {
      return managerUIState.value === ManagerUIState.NEW_UI
    }),
  )

  const isLegacyManagerUI = readonly(
    computed((): boolean => {
      return managerUIState.value === ManagerUIState.LEGACY_UI
    }),
  )

  const isIncompatibleManager = readonly(
    computed((): boolean => {
      return managerUIState.value === ManagerUIState.INCOMPATIBLE
    }),
  )

  const shouldShowInstallButton = readonly(
    computed((): boolean => {
      return isNewManagerUI.value
    }),
  )

  const shouldShowManagerButtons = readonly(
    computed((): boolean => {
      return isManagerEnabled.value
    }),
  )

  const shouldShowExtensionsButton = readonly(
    computed((): boolean => isCloud || shouldShowManagerButtons.value),
  )

  watch(
    managerUIState,
    (state) => {
      if (state === ManagerUIState.INCOMPATIBLE) {
        showIncompatibleManagerToast()
      }
    },
    { immediate: true },
  )

  return {
    managerUIState,
    isManagerEnabled,
    isNewManagerUI,
    isLegacyManagerUI,
    isIncompatibleManager,
    shouldShowInstallButton,
    shouldShowManagerButtons,
    shouldShowExtensionsButton,
  }
}

export const __resetIncompatibleToastGuard = (): void => {
  incompatibleToastShown = false
}
