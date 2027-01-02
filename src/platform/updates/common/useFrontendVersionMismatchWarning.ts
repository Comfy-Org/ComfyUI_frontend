import { whenever } from '@vueuse/core'
import { computed, nextTick, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'

import { useVersionCompatibilityStore } from './versionCompatibilityStore'

interface UseFrontendVersionMismatchWarningOptions {
  immediate?: boolean
}

export function useFrontendVersionMismatchWarning(
  options: UseFrontendVersionMismatchWarningOptions = {},
) {
  const { immediate = false } = options
  const { t } = useI18n()
  const toast = useToast()
  const versionCompatibilityStore = useVersionCompatibilityStore()

  let hasShownWarning = false

  const emitAlert = (detail: string) => {
    toast.warning(t('g.versionMismatchWarning'), {
      description: t('g.versionMismatchUpdateInstructions', { detail }),
    })
  }

  const showWarning = () => {
    if (hasShownWarning) return

    const message = versionCompatibilityStore.warningMessage
    const packageMessages = versionCompatibilityStore.packageWarningMessages
    if (!message && packageMessages.length === 0) return

    if (message) {
      emitAlert(
        t('g.frontendOutdated', {
          frontendVersion: message.frontendVersion,
          requiredVersion: message.requiredVersion,
        }),
      )
    }

    for (const pkg of packageMessages) {
      emitAlert(
        t('g.comfyPackageOutdated', {
          name: pkg.name,
          installedVersion: pkg.installedVersion,
          requiredVersion: pkg.requiredVersion,
        }),
      )
    }

    hasShownWarning = true

    versionCompatibilityStore.dismissWarning()
  }

  let stopWatcher: (() => void) | null = null

  onMounted(async () => {
    if (!immediate) return
    await nextTick()

    stopWatcher = whenever(
      () => versionCompatibilityStore.shouldShowWarning,
      () => {
        showWarning()
      },
      { immediate: true },
    )
  })

  onUnmounted(() => {
    stopWatcher?.()
    stopWatcher = null
  })

  return {
    showWarning,
    shouldShowWarning: computed(
      () => versionCompatibilityStore.shouldShowWarning,
    ),
    dismissWarning: versionCompatibilityStore.dismissWarning,
    hasVersionMismatch: computed(
      () => versionCompatibilityStore.hasVersionMismatch,
    ),
  }
}
