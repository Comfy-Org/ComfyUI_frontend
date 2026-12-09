import type { MaybeRefOrGetter } from 'vue'
import { computed, ref, toValue, watchEffect } from 'vue'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { isRestorableInPanel } from '@/types/widgetVisibility'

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

function isSubgraphHost(node: LGraphNode): node is SubgraphNode {
  return node.isSubgraphNode()
}

/** The "Hidden on this node" rows of each selected subgraph host. */
export function useHiddenInputSections(
  nodes: MaybeRefOrGetter<readonly LGraphNode[]>
) {
  const widgetValueStore = useWidgetValueStore()
  const hosts = computed(() => toValue(nodes).filter(isSubgraphHost))
  const promotionVersion = ref(0)

  watchEffect((onCleanup) => {
    const controller = new AbortController()
    for (const host of hosts.value) {
      for (const type of PROMOTION_EVENTS) {
        host.subgraph.events.addEventListener(
          type,
          () => promotionVersion.value++,
          { signal: controller.signal }
        )
      }
    }
    onCleanup(() => controller.abort())
  })

  return computed((): HiddenInputSection[] => {
    void promotionVersion.value
    return hosts.value.flatMap((host) => {
      const widgets = promotedInputWidgets(host)
        .filter((widget) => {
          if (!host.isInputHidden(widget.name)) return false
          const visibility = widget.widgetId
            ? widgetValueStore.getWidgetVisibility(widget.widgetId)
            : undefined
          return !visibility || isRestorableInPanel(visibility)
        })
        .map((widget) => ({ node: host, widget }))
      return widgets.length > 0 ? [{ host, widgets }] : []
    })
  })
}
