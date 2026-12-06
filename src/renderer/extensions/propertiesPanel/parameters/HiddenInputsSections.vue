<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import {
  deriveWidgetVisibility,
  isUserHidden,
  isWidgetHiddenInPanel
} from '@/types/widgetVisibility'

import SectionWidgets from './SectionWidgets.vue'

const { nodes, showLocateButton = false } = defineProps<{
  nodes: LGraphNode[]
  showLocateButton?: boolean
}>()

const { t } = useI18n()

function isSubgraphHost(node: LGraphNode): node is SubgraphNode {
  return node.isSubgraphNode()
}

/** Inputs hidden with Hide input on each selected subgraph node, listed with Show. */
const sections = computed(() =>
  nodes.filter(isSubgraphHost).flatMap((host) => {
    const widgets = (host.widgets ?? [])
      .filter((w) => {
        const visibility = w.visibility ?? deriveWidgetVisibility(w)
        return (
          isUserHidden(visibility) &&
          !visibility.suppression.byExtension &&
          !isWidgetHiddenInPanel(visibility)
        )
      })
      .map((widget) => ({ node: host, widget }))
    return widgets.length > 0 ? [{ host, widgets }] : []
  })
)
</script>

<template>
  <SectionWidgets
    v-for="{ widgets, host } in sections"
    :key="`hidden-${host.id}`"
    :node="host"
    :host
    :label="t('rightSidePanel.hiddenOnThisNode')"
    :widgets
    :show-locate-button
    class="border-b"
  />
</template>
