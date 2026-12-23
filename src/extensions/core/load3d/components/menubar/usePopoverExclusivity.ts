import type { InjectionKey, Ref, WritableComputedRef } from 'vue'
import { computed, inject, provide, ref } from 'vue'

const openPopoverKey: InjectionKey<Ref<string | null>> =
  Symbol('load3dOpenPopover')

export function usePopoverExclusivity() {
  const openPopover = inject(openPopoverKey, null) ?? ref<string | null>(null)
  provide(openPopoverKey, openPopover)
  return function exclusivePopover(id: string): WritableComputedRef<boolean> {
    return computed({
      get: () => openPopover.value === id,
      set: (open) => {
        if (open) openPopover.value = id
        else if (openPopover.value === id) openPopover.value = null
      },
    })
  }
}
