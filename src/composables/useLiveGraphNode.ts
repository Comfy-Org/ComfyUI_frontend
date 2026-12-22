import { useEventListener } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, shallowRef } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useApp } from '@/scripts/appInstance'

/**
 * The node `resolve` returns, resolved again whenever the graph it was last
 * found in changes version (even while it is missing or detached there) and
 * each time the root graph finishes configuring.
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
  let lastGraph: LGraph | undefined
  return computed(() => {
    void configurations.value
    const node = resolve() ?? undefined
    lastGraph = node?.graph ?? lastGraph
    void lastGraph?._version
    return node
  })
}
