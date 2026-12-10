import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { isHiddenOnNode } from '@/renderer/extensions/propertiesPanel/subgraph/userHiddenInputs'
import { usePromotionVersion } from '@/renderer/extensions/propertiesPanel/subgraph/usePromotionVersion'

import type { NodeWidgetsList } from './widgetSections'

export type HiddenInputSection = {
  host: SubgraphNode
  widgets: NodeWidgetsList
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
