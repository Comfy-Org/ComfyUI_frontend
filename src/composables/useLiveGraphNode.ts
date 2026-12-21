import { useEventListener } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, shallowRef, watchSyncEffect } from 'vue'

import { trackNodeAttachments } from '@/core/graph/graphNodeAttachments'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useApp } from '@/scripts/appInstance'

/**
 * The node `resolve` returns, resolved again each time the root graph is
 * configured or a node is attached under its id (see {@link trackNodeAttachments}).
 */
export function useLiveGraphNode(
  resolve: () => LGraphNode | null | undefined,
): ComputedRef<LGraphNode | undefined> {
  const node = shallowRef<LGraphNode>()
  const configurations = shallowRef(0)
  watchSyncEffect(() => {
    void configurations.value
    const resolved = resolve() ?? undefined
    trackNodeAttachments(resolved)
    node.value = resolved
  })
  useEventListener(
    () => useApp().rootGraphOrUndefined?.events,
    'configured',
    () => configurations.value++,
  )
  return computed(() => node.value)
}
