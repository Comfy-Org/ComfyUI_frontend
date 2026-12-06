<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import {
  isWidgetPromotedOnSubgraphNode,
  reorderSubgraphInputsByWidgetOrder
} from '@/core/graph/subgraph/promotionUtils'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import CollapseToggleButton from '@comfyorg/design-system/accordion/CollapseToggleButton'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface
} from '@/types/widgetVisibility'

import { searchWidgets } from './widgetSearch'
import type { NodeWidgetsList } from './widgetSections'
import PanelSearchHeader from './PanelSearchHeader.vue'
import SectionWidgets from './SectionWidgets.vue'

const { node } = defineProps<{
  node: SubgraphNode
}>()

const { t } = useI18n()
const canvasStore = useCanvasStore()
const propertiesPanelStore = usePropertiesPanelStore()
const widgetValueStore = useWidgetValueStore()
const { focusedSection } = storeToRefs(propertiesPanelStore)
const searchQuery = ref('')

const advancedInputsCollapsed = ref(true)
const firstSectionCollapsed = ref(false)
const isAllCollapsed = computed({
  get() {
    const hasAdvanced = advancedInputsWidgets.value.length > 0
    return hasAdvanced
      ? firstSectionCollapsed.value && advancedInputsCollapsed.value
      : firstSectionCollapsed.value
  },
  set(collapse: boolean) {
    firstSectionCollapsed.value = collapse
    advancedInputsCollapsed.value = collapse
  }
})
const advancedInputsSectionRef = useTemplateRef('advancedInputsSectionRef')

watch(
  focusedSection,
  async (section) => {
    if (section === 'advanced-inputs') {
      advancedInputsCollapsed.value = false
      propertiesPanelStore.clearFocusedSection()

      await nextTick()

      await new Promise((resolve) => setTimeout(resolve, 300))

      const sectionComponent = advancedInputsSectionRef.value
      const sectionElement = sectionComponent?.rootElement
      if (sectionElement) {
        sectionElement.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
  },
  { immediate: true }
)

const promotionVersion = ref(0)
useEventListener(
  () => node.subgraph.events,
  [
    'widget-promoted',
    'widget-demoted',
    'input-added',
    'removing-input',
    'inputs-reordered'
  ],
  () => promotionVersion.value++
)

function isPromotedWidgetVisibleInPanel(widget: IBaseWidget): boolean {
  const visibility = widget.widgetId
    ? widgetValueStore.getWidgetVisibility(widget.widgetId)
    : undefined
  return (
    !visibility ||
    isWidgetVisibleOnSurface(visibility, 'panel', { showAdvanced: true })
  )
}

function isRestorableInPanel(widget: IBaseWidget): boolean {
  const visibility = widget.widgetId
    ? widgetValueStore.getWidgetVisibility(widget.widgetId)
    : undefined
  if (!visibility) return true
  return (
    !visibility.suppression.byExtension && visibility.surfaces.panel !== 'never'
  )
}

function isHiddenPromotedWidget(widget: IBaseWidget): boolean {
  return node.isInputHidden(widget.name)
}

const widgetsList = computed((): NodeWidgetsList => {
  void promotionVersion.value
  return promotedInputWidgets(node)
    .filter((widget) => !isHiddenPromotedWidget(widget))
    .filter(isPromotedWidgetVisibleInPanel)
    .map((widget) => ({ node, widget }))
})

const advancedInputsWidgets = computed((): NodeWidgetsList => {
  void promotionVersion.value
  const interiorNodes = node.subgraph.nodes

  const allInteriorWidgets = interiorNodes.flatMap((interiorNode) => {
    const { widgets = [] } = interiorNode
    return widgets
      .filter((widget) =>
        isWidgetVisibleOnSurface(
          widget.visibility ?? deriveWidgetVisibility(widget),
          'panel',
          { showAdvanced: true }
        )
      )
      .map((widget) => ({ node: interiorNode, widget }))
  })

  const hiddenHostWidgets = promotedInputWidgets(node)
    .filter(isHiddenPromotedWidget)
    .filter(isRestorableInPanel)
    .map((widget) => ({ node, widget }))

  return [
    ...hiddenHostWidgets,
    ...allInteriorWidgets.filter(
      ({ node: interiorNode, widget }) =>
        !isWidgetPromotedOnSubgraphNode(node, {
          sourceNodeId: interiorNode.id,
          sourceWidgetName: widget.name
        })
    )
  ]
})

const searchedWidgetsList = shallowRef<NodeWidgetsList>(widgetsList.value)
const isSearching = ref(false)

async function searcher(query: string) {
  isSearching.value = query.trim() !== ''
  searchedWidgetsList.value = searchWidgets(widgetsList.value, query)
}

function handleReorder({
  fromIndex,
  toIndex
}: {
  fromIndex: number
  toIndex: number
}) {
  const widgets = searchedWidgetsList.value.map((row) => row.widget)
  const [moved] = widgets.splice(fromIndex, 1)
  if (!moved) return
  widgets.splice(toIndex, 0, moved)

  reorderSubgraphInputsByWidgetOrder(node, widgets)
  canvasStore.canvas?.setDirty(true, true)
}

const label = computed(() => {
  return searchedWidgetsList.value.length !== 0
    ? t('rightSidePanel.inputs')
    : t('rightSidePanel.inputsNone')
})
</script>

<template>
  <PanelSearchHeader v-model="searchQuery" :searcher :update-key="widgetsList">
    <CollapseToggleButton
      v-model="isAllCollapsed"
      :expand-label="$t('g.expandAll')"
      :collapse-label="$t('g.collapseAll')"
      :show="!isSearching && advancedInputsWidgets.length > 0"
    />
  </PanelSearchHeader>
  <SectionWidgets
    :collapse="firstSectionCollapsed && !isSearching"
    :node
    :label
    :host="node"
    :widgets="searchedWidgetsList"
    :is-draggable="!isSearching"
    :enable-empty-state="isSearching"
    :tooltip="
      isSearching || searchedWidgetsList.length
        ? ''
        : t('rightSidePanel.inputsNoneTooltip')
    "
    class="border-b"
    @update:collapse="(v) => (firstSectionCollapsed = v)"
    @reorder="handleReorder"
  >
    <template #empty>
      <div class="px-4 pt-5 pb-15 text-center text-sm text-muted-foreground">
        {{ t('rightSidePanel.noneSearchDesc') }}
      </div>
    </template>
  </SectionWidgets>
  <SectionWidgets
    v-if="advancedInputsWidgets.length > 0"
    ref="advancedInputsSectionRef"
    v-model:collapse="advancedInputsCollapsed"
    :label="t('rightSidePanel.advancedInputs')"
    :host="node"
    :widgets="advancedInputsWidgets"
    show-node-name
    class="border-b"
  />
</template>
