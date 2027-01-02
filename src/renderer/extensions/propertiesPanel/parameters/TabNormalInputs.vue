<script setup lang="ts">
import CollapseToggleButton from '@comfyorg/design-system/accordion/CollapseToggleButton'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed, reactive, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import PanelSearchHeader from './PanelSearchHeader.vue'
import SectionWidgets from './SectionWidgets.vue'
import { searchWidgetsAndNodes } from './widgetSearch'
import { computedSectionDataList } from './widgetSections'
import type { NodeWidgetsListList } from './widgetSections'

const { nodes, mustShowNodeTitle } = defineProps<{
  mustShowNodeTitle?: boolean
  nodes: LGraphNode[]
}>()

const { t } = useI18n()

const { widgetsSectionDataList, advancedWidgetsSectionDataList } =
  computedSectionDataList(() => nodes)

const isMultipleNodesSelected = computed(
  () => widgetsSectionDataList.value.length > 1,
)

const searchedWidgetsSectionDataList = shallowRef<NodeWidgetsListList>(
  widgetsSectionDataList.value,
)
const isSearching = ref(false)

const collapseMap = reactive<Record<string, boolean>>({})
const advancedCollapseMap = reactive<Record<string, boolean>>({})

function isSectionCollapsed(nodeId: NodeId): boolean {
  return collapseMap[nodeId] ?? isMultipleNodesSelected.value
}

function setSectionCollapsed(nodeId: NodeId, collapsed: boolean) {
  collapseMap[nodeId] = collapsed
}

function isAdvancedSectionCollapsed(nodeId: NodeId): boolean {
  return advancedCollapseMap[nodeId] ?? true
}

function setAdvancedSectionCollapsed(nodeId: NodeId, collapsed: boolean) {
  advancedCollapseMap[nodeId] = collapsed
}

const isAllCollapsed = computed({
  get() {
    return (
      searchedWidgetsSectionDataList.value.every(({ node }) =>
        isSectionCollapsed(node.id),
      ) &&
      advancedWidgetsSectionDataList.value.every(({ node }) =>
        isAdvancedSectionCollapsed(node.id),
      )
    )
  },
  set(collapse: boolean) {
    for (const { node } of widgetsSectionDataList.value) {
      setSectionCollapsed(node.id, collapse)
    }
    for (const { node } of advancedWidgetsSectionDataList.value) {
      setAdvancedSectionCollapsed(node.id, collapse)
    }
  },
})

async function searcher(query: string) {
  const list = widgetsSectionDataList.value
  const target = searchedWidgetsSectionDataList
  isSearching.value = query.trim() !== ''
  target.value = searchWidgetsAndNodes(list, query)
}

const label = computed(() => {
  const sections = widgetsSectionDataList.value
  return !mustShowNodeTitle && sections.length === 1
    ? sections[0].widgets.length !== 0
      ? t('rightSidePanel.inputs')
      : t('rightSidePanel.inputsNone')
    : undefined
})

const advancedLabel = computed(() => {
  return !mustShowNodeTitle && !isMultipleNodesSelected.value
    ? t('rightSidePanel.advancedInputs')
    : undefined
})
</script>

<template>
  <PanelSearchHeader :searcher :update-key="widgetsSectionDataList">
    <CollapseToggleButton
      v-model="isAllCollapsed"
      :expand-label="$t('g.expandAll')"
      :collapse-label="$t('g.collapseAll')"
      :show="
        !isSearching &&
        widgetsSectionDataList.length + advancedWidgetsSectionDataList.length >
          1
      "
    />
  </PanelSearchHeader>
  <TransitionGroup tag="div" name="list-scale" class="relative">
    <div
      v-if="searchedWidgetsSectionDataList.length === 0"
      class="px-4 py-10 text-center text-sm text-muted-foreground"
    >
      {{
        isSearching
          ? t('rightSidePanel.noneSearchDesc')
          : t('rightSidePanel.nodesNoneDesc')
      }}
    </div>
    <SectionWidgets
      v-for="{ widgets, node } in searchedWidgetsSectionDataList"
      :key="node.id"
      :node
      :label
      :widgets
      :collapse="isSectionCollapsed(node.id) && !isSearching"
      :show-locate-button="isMultipleNodesSelected"
      :tooltip="
        isSearching || widgets.length
          ? ''
          : t('rightSidePanel.inputsNoneTooltip')
      "
      class="border-b"
      @update:collapse="setSectionCollapsed(node.id, $event)"
    />
  </TransitionGroup>
  <template v-if="advancedWidgetsSectionDataList.length > 0 && !isSearching">
    <SectionWidgets
      v-for="{ widgets, node } in advancedWidgetsSectionDataList"
      :key="`advanced-${node.id}`"
      :collapse="isAdvancedSectionCollapsed(node.id)"
      :node
      :label="advancedLabel"
      :widgets
      :show-locate-button="isMultipleNodesSelected"
      class="border-b"
      @update:collapse="setAdvancedSectionCollapsed(node.id, $event)"
    />
  </template>
</template>
