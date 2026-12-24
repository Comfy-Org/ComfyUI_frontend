import {
  safeLocalStorage,
  safeSessionStorage,
} from '@comfyorg/shared-frontend-utils/safeStorage'
import { useStorage } from '@vueuse/core'
import type { RemovableRef, Serializer, UseStorageOptions } from '@vueuse/core'
import type { MaybeRefOrGetter } from 'vue'

/** VueUse `useStorage` bound to `safeLocalStorage`; never throws when storage is blocked. */
export function useSafeLocalStorage<T>(
  key: MaybeRefOrGetter<string>,
  defaults: MaybeRefOrGetter<T>,
  options?: UseStorageOptions<T>,
): RemovableRef<T> {
  return useStorage(key, defaults, safeLocalStorage.asStorage(), options)
}

export function useSafeSessionStorage<T>(
  key: MaybeRefOrGetter<string>,
  defaults: MaybeRefOrGetter<T>,
  options?: UseStorageOptions<T>,
): RemovableRef<T> {
  return useStorage(key, defaults, safeSessionStorage.asStorage(), options)
}

/**
 * JSON serializer that reads an unparseable stored value, or one `isValid`
 * rejects, as `fallback` instead of throwing.
 */
export function lenientJsonSerializer<T>(
  fallback: T,
  isValid: (value: unknown) => boolean = () => true,
): Serializer<T> {
  return {
    read: (raw) => {
      try {
        const parsed: unknown = JSON.parse(raw)
        return isValid(parsed) ? (parsed as T) : fallback
      } catch {
        return fallback
      }
    },
    write: (value) => JSON.stringify(value),
  }
}
