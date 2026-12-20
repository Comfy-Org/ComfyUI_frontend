import { onMounted, readonly, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { isInChina } from './regionProbe'

export type RegionGateStatus = 'pending' | 'blocked' | 'allowed'

export function useRegionGate(enabled: Readonly<Ref<boolean>> = ref(true)): {
  status: Readonly<Ref<RegionGateStatus>>
} {
  const status = ref<RegionGateStatus>('pending')
  let generation = 0

  onMounted(() => {
    watch(
      enabled,
      async (on) => {
        const probeGeneration = ++generation
        if (!on) {
          status.value = 'pending'
          return
        }
        const blocked = await isInChina().catch(() => false)
        if (probeGeneration !== generation) return
        status.value = blocked ? 'blocked' : 'allowed'
      },
      { immediate: true },
    )
  })

  return { status: readonly(status) }
}
