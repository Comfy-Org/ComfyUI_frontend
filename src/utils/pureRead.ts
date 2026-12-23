import { computed } from 'vue'
import type { ComputedRef } from 'vue'

export function pureRead<TRead extends (...args: never[]) => unknown>(
  read: TRead,
): ComputedRef<TRead> {
  return computed(() => read)
}
