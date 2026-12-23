import { computed } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'

export function useQueueFeatureFlags() {
  const settingStore = useSettingStore()

  const isQueueStatusEnabled = computed(() =>
    settingStore.get('Comfy.Queue.StatusToast'),
  )
  const isQueuePanelV2Enabled = computed(() =>
    settingStore.get('Comfy.Queue.QPOV2'),
  )
  const isRunProgressBarEnabled = computed(() =>
    settingStore.get('Comfy.Queue.ShowRunProgressBar'),
  )

  return {
    isQueueStatusEnabled,
    isQueuePanelV2Enabled,
    isRunProgressBarEnabled,
  }
}
