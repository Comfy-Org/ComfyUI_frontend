import { defineStore } from 'pinia'
import { computed, getCurrentScope, onScopeDispose, shallowRef } from 'vue'

export const useOnboardingOverlayStore = defineStore(
  'onboardingOverlay',
  () => {
    const sources = shallowRef(new Set<() => boolean>())

    const active = computed(() =>
      [...sources.value].some((isActive) => isActive()),
    )

    function registerSource(isActive: () => boolean): () => void {
      const source = () => isActive()
      sources.value = new Set(sources.value).add(source)
      const stop = () => {
        const next = new Set(sources.value)
        next.delete(source)
        sources.value = next
      }
      if (getCurrentScope()) onScopeDispose(stop)
      return stop
    }

    return { active, registerSource }
  },
)
