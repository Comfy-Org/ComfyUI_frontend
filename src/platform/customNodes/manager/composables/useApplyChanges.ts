import { createSharedComposable, until, useEventListener } from '@vueuse/core'
import { ref } from 'vue'

import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { useComfyManagerService } from '@/platform/customNodes/manager/services/comfyManagerService'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { serverReportsBootId } from '@/platform/customNodes/serverBootId'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { api } from '@/scripts/api'

export const useApplyChanges = createSharedComposable(() => {
  const comfyManagerStore = useComfyManagerStore()
  const settingStore = useSettingStore()
  const { runFullConflictAnalysis } = useConflictDetection()

  const isRestarting = ref(false)
  const isRestartCompleted = ref(false)

  let flagsArrivedThisConnection = false
  useEventListener(api, 'feature_flags', () => {
    flagsArrivedThisConnection = true
  })
  async function coreOwnsTheRestartRefresh(): Promise<boolean> {
    if (!serverReportsBootId()) return false
    if (!api.serverFeatureFlagsSettled.value) {
      await until(api.serverFeatureFlagsSettled).toBe(true)
    }
    return flagsArrivedThisConnection && serverReportsBootId()
  }

  async function applyChanges(onClose?: () => void) {
    if (isRestarting.value) return

    isRestarting.value = true
    isRestartCompleted.value = false

    const originalToastSetting = settingStore.get(
      'Comfy.Toast.DisableReconnectingToast',
    )
    const onReconnect = async () => {
      try {
        comfyManagerStore.setStale()
        if (!(await coreOwnsTheRestartRefresh())) {
          await useCommandStore().execute('Comfy.RefreshNodeDefinitions')
          await useWorkflowService().reloadCurrentWorkflow()
        }
        runFullConflictAnalysis().catch((err) => {
          console.error('[useApplyChanges] Conflict analysis failed:', err)
        })
      } catch (err) {
        console.error('[useApplyChanges] Post-reconnect tasks failed:', err)
      } finally {
        try {
          await settingStore.set(
            'Comfy.Toast.DisableReconnectingToast',
            originalToastSetting,
          )
        } catch (err) {
          console.error(
            '[useApplyChanges] Failed to restore reconnect toast setting:',
            err,
          )
        }
        isRestarting.value = false
        isRestartCompleted.value = true

        setTimeout(() => {
          onClose?.()
        }, 3000)
      }
    }

    let hasReconnected = false
    const stopReconnectListener = useEventListener(
      api,
      'reconnected',
      () => {
        flagsArrivedThisConnection = false
        clearTimeout(reconnectTimeout)
        hasReconnected = true
        void onReconnect()
      },
      { once: true },
    )

    const RECONNECT_TIMEOUT_MS = 120_000 // 2 minutes
    let reconnectTimeout: ReturnType<typeof setTimeout> | undefined

    try {
      await settingStore.set('Comfy.Toast.DisableReconnectingToast', true)
      await useComfyManagerService().rebootComfyUI()
      reconnectTimeout = setTimeout(async () => {
        if (hasReconnected) return
        stopReconnectListener()
        try {
          await settingStore.set(
            'Comfy.Toast.DisableReconnectingToast',
            originalToastSetting,
          )
        } catch (err) {
          console.error(
            '[useApplyChanges] Failed to restore reconnect toast setting:',
            err,
          )
        }
        isRestarting.value = false
        isRestartCompleted.value = false
        console.error('[useApplyChanges] Reconnect timed out')
      }, RECONNECT_TIMEOUT_MS)
    } catch (error) {
      stopReconnectListener()
      try {
        await settingStore.set(
          'Comfy.Toast.DisableReconnectingToast',
          originalToastSetting,
        )
      } catch (restoreErr) {
        console.error(
          '[useApplyChanges] Failed to restore reconnect toast setting:',
          restoreErr,
        )
      } finally {
        isRestarting.value = false
        isRestartCompleted.value = false
        onClose?.()
      }
      throw error
    }
  }

  return { isRestarting, isRestartCompleted, applyChanges }
})
