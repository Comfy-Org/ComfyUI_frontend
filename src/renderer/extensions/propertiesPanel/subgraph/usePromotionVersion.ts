import type { MaybeRefOrGetter } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ref, toValue } from 'vue'

import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'

const PROMOTION_EVENTS = [
  'widget-promoted',
  'widget-demoted',
  'input-added',
  'removing-input',
  'inputs-reordered'
] as const

/** Counts promotion-list changes on these hosts' subgraphs. */
export function usePromotionVersion(
  hosts: MaybeRefOrGetter<readonly SubgraphNode[]>
) {
  const version = ref(0)
  useEventListener(
    () => toValue(hosts).map((host) => host.subgraph.events),
    [...PROMOTION_EVENTS],
    () => version.value++
  )
  return version
}
