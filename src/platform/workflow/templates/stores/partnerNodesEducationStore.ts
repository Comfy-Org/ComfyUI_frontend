import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { reportError } from '@comfyorg/telemetry/reportError'

const DISMISSED_SETTING = 'Comfy.PartnerNodesEducation.Dismissed'

export const usePartnerNodesEducationStore = defineStore(
  'partnerNodesEducation',
  () => {
    const settingStore = useSettingStore()
    const requestedForWorkflowKey = ref<string | undefined>(undefined)

    const isCardRequested = computed(
      () => requestedForWorkflowKey.value !== undefined,
    )

    const requestCard = (workflowKey: string) => {
      if (settingStore.get(DISMISSED_SETTING)) return
      requestedForWorkflowKey.value = workflowKey
    }

    const retireCard = () => {
      requestedForWorkflowKey.value = undefined
    }

    const dismissCard = () => {
      retireCard()
      settingStore.set(DISMISSED_SETTING, true).catch((error: unknown) =>
        reportError(error, {
          errorType: 'partner_nodes_education_dismiss_save_failed',
          surface: 'platform',
          level: 'warning',
        }),
      )
    }

    return {
      requestedForWorkflowKey,
      isCardRequested,
      requestCard,
      retireCard,
      dismissCard,
    }
  },
)
