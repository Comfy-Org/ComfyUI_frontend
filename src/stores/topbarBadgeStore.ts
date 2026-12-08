import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { TopbarBadge } from '@/types/comfy'

import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'

export const useTopbarBadgeStore = defineStore('topbarBadge', () => {
  const extensionStore = useExtensionStore()
  const dynamicBadges = ref<Record<string, TopbarBadge>>({})

  const badges = computed<TopbarBadge[]>(() => [
    ...extensionStore.extensions
      .filter((e) => extensionStore.contributes(e.name))
      .flatMap((e) => e.topbarBadges ?? []),
    ...Object.values(dynamicBadges.value)
  ])

  const registerDynamicBadge = (id: string, badge: TopbarBadge) => {
    dynamicBadges.value = { ...dynamicBadges.value, [id]: badge }
  }

  const updateDynamicBadge = (id: string, patch: Partial<TopbarBadge>) => {
    if (!(id in dynamicBadges.value)) return
    const existing = dynamicBadges.value[id]
    dynamicBadges.value = {
      ...dynamicBadges.value,
      [id]: { ...existing, ...patch }
    }
  }

  const unregisterDynamicBadge = (id: string) => {
    if (!(id in dynamicBadges.value)) return
    const { [id]: _, ...rest } = dynamicBadges.value
    dynamicBadges.value = rest
  }

  return {
    badges,
    registerDynamicBadge,
    updateDynamicBadge,
    unregisterDynamicBadge
  }
})
