import type { MaybeRefOrGetter } from 'vue'
import { useEventListener } from '@vueuse/core'
import { computed, ref, toValue } from 'vue'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { isHiddenOnNode } from '@/renderer/extensions/propertiesPanel/subgraph/userHiddenInputs'

import type { NodeWidgetsList } from './widgetSections'

export type HiddenInputSection = {
  host: SubgraphNode
  widgets: NodeWidgetsList
}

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

/** The "Hidden on this node" rows of each selected subgraph host. */
export function useHiddenInputSections(
  nodes: MaybeRefOrGetter<readonly LGraphNode[]>
) {
  const hosts = computed(() =>
    toValue(nodes).filter((node) => node.isSubgraphNode())
  )
  const promotionVersion = usePromotionVersion(hosts)

  return computed((): HiddenInputSection[] => {
    void promotionVersion.value
    return hosts.value.flatMap((host) => {
      const widgets = promotedInputWidgets(host)
        .filter(({ visibility }) => isHiddenOnNode(visibility))
        .map((widget) => ({ node: host, widget }))
      return widgets.length > 0 ? [{ host, widgets }] : []
    })
  })
}
