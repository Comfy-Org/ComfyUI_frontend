import type { ClassValue } from 'clsx'
import { computed, useAttrs } from 'vue'

export function useAttrsClass() {
  const attrs = useAttrs()
  return {
    attrsClass: computed(() => attrs.class as ClassValue),
    attrsWithoutClass: computed(() => {
      const { class: _class, ...rest } = attrs
      return rest
    }),
  }
}
