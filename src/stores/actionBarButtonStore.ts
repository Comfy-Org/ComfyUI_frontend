import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { ActionBarButton } from '@/types/comfy'

import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'

export const useActionBarButtonStore = defineStore('actionBarButton', () => {
  const extensionStore = useExtensionStore()
  const dynamicButtons = ref<Record<string, ActionBarButton>>({})

  const buttons = computed<ActionBarButton[]>(() => [
    ...extensionStore.extensions
      .filter((e) => extensionStore.contributes(e.name))
      .flatMap((e) => e.actionBarButtons ?? []),
    ...Object.values(dynamicButtons.value)
  ])

  const registerDynamicButton = (id: string, button: ActionBarButton) => {
    dynamicButtons.value = { ...dynamicButtons.value, [id]: button }
  }

  const unregisterDynamicButton = (id: string) => {
    if (!(id in dynamicButtons.value)) return
    const { [id]: _, ...rest } = dynamicButtons.value
    dynamicButtons.value = rest
  }

  return {
    buttons,
    registerDynamicButton,
    unregisterDynamicButton
  }
})
