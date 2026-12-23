import { effectScope } from 'vue'
import type { EffectScope } from 'vue'

export interface LifecycleScope {
  start: (setup: () => void) => void
  stop: () => void
}

export function createLifecycleScope(): LifecycleScope {
  let scope: EffectScope | undefined
  return {
    start(setup) {
      if (scope || typeof window === 'undefined') return
      const created = effectScope(true)
      scope = created
      try {
        created.run(setup)
      } catch (error) {
        created.stop()
        scope = undefined
        throw error
      }
    },
    stop() {
      scope?.stop()
      scope = undefined
    },
  }
}
