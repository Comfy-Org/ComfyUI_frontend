import { shallowReactive, toRaw, watch } from 'vue'
import type { Ref } from 'vue'

/** Start-screen dismissals keyed on the tab object itself, dropped when the tab closes. */
export function createTabDismissals(
  openTabs: Readonly<Ref<readonly object[]>>
) {
  const dismissed = shallowReactive(new Set<object>())

  watch(
    () => openTabs.value.map((tab) => toRaw(tab)),
    (open) => {
      for (const tab of dismissed)
        if (!open.includes(tab)) dismissed.delete(tab)
    }
  )

  return {
    dismiss(tab: object): void {
      dismissed.add(toRaw(tab))
    },
    isDismissed(tab: object | null | undefined): boolean {
      return tab != null && dismissed.has(toRaw(tab))
    }
  }
}
