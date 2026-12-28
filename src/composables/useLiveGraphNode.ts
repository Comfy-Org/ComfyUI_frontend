import type { LGraph } from '@comfyorg/litegraph/LGraph'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import { useEventListener } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, shallowRef } from 'vue'

import { useApp } from '@/scripts/appInstance'

/** `resolve()`, re-run when its last graph changes or the root reconfigures. */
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
