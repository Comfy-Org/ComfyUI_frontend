import { useEventListener } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, shallowRef, watchSyncEffect } from 'vue'

import { trackReplacement } from '@/core/graph/graphNodeAttachments'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useApp } from '@/scripts/appInstance'

/**
 * The node `resolve` returns, resolved again each time the root graph is
 * configured or the node is replaced (see {@link trackReplacement}).
 */
export function useLiveGraphNode(
  resolve: () => LGraphNode | null | undefined,
): ComputedRef<LGraphNode | undefined> {
  const node = shallowRef<LGraphNode>()
  const configurations = shallowRef(0)
  watchSyncEffect(() => {
    void configurations.value
    const resolved = resolve() ?? undefined
    trackReplacement(resolved)
    node.value = resolved
  })
  useEventListener(
    () => useApp().rootGraphOrUndefined?.events,
    'configured',
    () => configurations.value++,
  )
  return computed(() => node.value)
}
