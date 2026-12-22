import type { ComputedRef } from 'vue'
import { computed } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

/**
 * The node `resolve` returns, resolved again whenever the graph it was found in
 * changes version (nodes added, removed, replaced or configured).
 */
export function useLiveGraphNode(
  resolve: () => LGraphNode | null | undefined,
): ComputedRef<LGraphNode | undefined> {
  return computed(() => {
    const node = resolve() ?? undefined
    void node?.graph?._version
    return node
  })
}
