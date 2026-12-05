import { createSharedComposable } from '@vueuse/core'
import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'

/** Whether Vue nodes call custom nodes' canvas draw hooks, shared by every node. */
export const useNodeDrawHooksEnabled = createSharedComposable(() => {
  const { flags } = useFeatureFlags()
  return computed(() => flags.vueNodeDrawHooksEnabled)
})
