import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import {
  PUBLISH_PROTOTYPE_KEY,
  resolvePrototypeGate
} from '@/platform/workflow/publish/publishPrototype'

export function usePublishPrototypeGate() {
  const stored = useSafeLocalStorage<string | null>(PUBLISH_PROTOTYPE_KEY, null)
  const gate = resolvePrototypeGate({
    search: window.location.search,
    stored: stored.value,
    isDev: import.meta.env.DEV && import.meta.env.MODE !== 'test'
  })
  if (gate.persist) stored.value = gate.persist
  return gate.enabled
}
