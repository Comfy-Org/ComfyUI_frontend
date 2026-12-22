import { useEventListener } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, shallowRef } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useApp } from '@/scripts/appInstance'

/**
 * The node `resolve` returns, resolved again whenever the graph it was found in
 * changes version and each time the root graph finishes configuring.
 */
export function useLiveGraphNode(
  resolve: () => LGraphNode | null | undefined,
): ComputedRef<LGraphNode | undefined> {
  const configurations = shallowRef(0)
  useEventListener(
    () => useApp().rootGraphOrUndefined?.events,
    'configured',
    () => configurations.value++,
  )
  return computed(() => {
    void configurations.value
    const node = resolve() ?? undefined
    void node?.graph?._version
    return node
  })
}
