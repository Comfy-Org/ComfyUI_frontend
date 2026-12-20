import { createSharedComposable } from '@vueuse/core'
import { computed, watch } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'

function useVueFeatureFlagsIndividual() {
  const settingStore = useSettingStore()

  const shouldRenderVueNodes = computed(() => {
    try {
      return settingStore.get('Comfy.VueNodes.Enabled')
    } catch {
      return false
    }
  })

  watch(
    shouldRenderVueNodes,
    () => {
      LiteGraph.vueNodesMode = shouldRenderVueNodes.value
    },
    { immediate: true },
  )

  return {
    shouldRenderVueNodes,
  }
}

export const useVueFeatureFlags = createSharedComposable(
  useVueFeatureFlagsIndividual,
)
