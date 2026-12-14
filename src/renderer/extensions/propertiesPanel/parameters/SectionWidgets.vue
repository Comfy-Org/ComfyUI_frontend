<script setup lang="ts">
import { computed, inject, provide, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import type { LGraphGroup, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { useTelemetry } from '@comfyorg/telemetry'
import DraggableList from '@/components/common/DraggableList.vue'
import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { cn } from '@comfyorg/tailwind-utils'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { getWidgetDefaultValue } from '@/utils/widgetUtil'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { setWidgetValue } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import { HideLayoutFieldKey, WidgetHeightKey } from '@/types/widgetTypes'

import { GetNodeParentGroupKey } from '@/renderer/extensions/propertiesPanel/parentGroup'
import WidgetItem from './WidgetItem.vue'
import type { NodeWidgetsList } from './widgetSections'
import { getStableWidgetRenderKey } from '@/core/graph/subgraph/widgetRenderKey'

const {
  label,
  node,
  widgets,
  showLocateButton = false,
  isDraggable = false,
  hiddenFavoriteIndicator = false,
  showNodeName = false,
  host,
  enableEmptyState = false,
  tooltip
} = defineProps<{
  label?: string
  host?: SubgraphNode
  node?: LGraphNode
  widgets: NodeWidgetsList
  showLocateButton?: boolean
  isDraggable?: boolean
  hiddenFavoriteIndicator?: boolean
  showNodeName?: boolean
  enableEmptyState?: boolean
  tooltip?: string
}>()

const collapse = defineModel<boolean>('collapse', { default: false })

const emit = defineEmits<{
  reorder: [widgets: NodeWidgetsList]
}>()

const rootElement = ref<HTMLElement>()

provide(HideLayoutFieldKey, true)
provide(WidgetHeightKey, 'h-7')

const canvasStore = useCanvasStore()
const executionErrorStore = useExecutionErrorStore()
const propertiesPanelStore = usePropertiesPanelStore()
const errorsTabRequestStore = useErrorsTabRequestStore()
const nodeDefStore = useNodeDefStore()
const { t } = useI18n()

const getNodeParentGroup = inject(GetNodeParentGroupKey, null)

const isEmpty = computed(() => widgets.length === 0)

const displayLabel = computed(
  () => label ?? (node ? node.title : t('rightSidePanel.inputs'))
)

const targetNode = computed<LGraphNode | null>(() => {
  if (node) return node
  if (isEmpty.value) return null

  const firstNode = widgets[0].node
  return widgets.every(({ node }) => node.id === firstNode.id)
    ? firstNode
    : null
})

const hasDirectError = computed(() => {
  if (!targetNode.value) return false
  return executionErrorStore.activeGraphErrorNodeIds.has(
    String(targetNode.value.id)
  )
})

const hasContainerInternalError = computed(() => {
  if (!targetNode.value) return false
  if (!(targetNode.value instanceof SubgraphNode)) return false

  return executionErrorStore.isContainerWithInternalError(targetNode.value)
})

const nodeHasError = computed(() => {
  if (!targetNode.value) return false
  if (canvasStore.selectedItems.length === 1) return false
  return hasDirectError.value || hasContainerInternalError.value
})

const showSeeError = computed(
  () =>
    nodeHasError.value &&
    useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
)

const parentGroup = computed<LGraphGroup | null>(() => {
  if (!targetNode.value || !getNodeParentGroup) return null
  return getNodeParentGroup(targetNode.value)
})

const canShowLocateButton = computed(
  () => showLocateButton && targetNode.value !== null
)

const { focusNodeInstance } = useFocusNode()

async function handleLocateNode() {
  if (!targetNode.value) return

  useTelemetry()?.trackUiButtonClicked({
    button_id: 'right_side_panel_locate_node_clicked',
    element_group: 'right_side_panel_nodes'
  })

  await focusNodeInstance(targetNode.value)
}

function navigateToErrorTab() {
  if (!targetNode.value) return
  if (!useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')) return
  if (propertiesPanelStore.openPanel('errors')) {
    errorsTabRequestStore.focusNode(String(targetNode.value.id))
  }
}

function handleResetAllWidgets() {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'right_side_panel_reset_all_parameters_clicked',
    element_group: 'right_side_panel_nodes'
  })

  for (const { widget, node: widgetNode } of widgets) {
    const spec = nodeDefStore.getInputSpecForWidget(widgetNode, widget.name)
    const defaultValue = getWidgetDefaultValue(spec)
    const id = getWidgetIdForNode(widgetNode, widget)
    if (defaultValue !== undefined && id) setWidgetValue(id, defaultValue)
  }
}

defineExpose({ rootElement })
</script>

<template>
  <div ref="rootElement">
    <PropertiesAccordionItem
      v-model:collapse="collapse"
      :enable-empty-state
      :disabled="isEmpty"
      :tooltip
      :size="showSeeError ? 'lg' : 'default'"
    >
      <template #label>
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span class="flex min-w-0 flex-1 items-center gap-2">
            <i
              v-if="nodeHasError"
              class="icon-[comfy--circle-alert-filled] text-destructive"
            />
            <span :class="cn('truncate', nodeHasError && 'text-destructive')">
              {{ displayLabel }}
            </span>
            <span
              v-if="parentGroup"
              class="min-w-11 flex-1 truncate text-right text-xs text-muted-foreground"
              :title="parentGroup.title"
            >
              {{ parentGroup.title }}
            </span>
          </span>
          <Button
            v-if="showSeeError"
            variant="secondary"
            size="sm"
            class="h-8 shrink-0 rounded-lg text-sm"
            @click.stop="navigateToErrorTab"
          >
            {{ t('rightSidePanel.seeError') }}
          </Button>
          <Button
            v-if="!isEmpty"
            variant="muted-textonly"
            size="icon-sm"
            class="subbutton size-8 shrink-0 hover:text-foreground"
            :title="t('rightSidePanel.resetAllParameters')"
            :aria-label="t('rightSidePanel.resetAllParameters')"
            @click.stop="handleResetAllWidgets"
          >
            <i class="icon-[lucide--rotate-ccw]" />
          </Button>
          <Button
            v-if="canShowLocateButton"
            variant="muted-textonly"
            size="icon-sm"
            class="subbutton mr-3 size-8 shrink-0 hover:text-foreground"
            :title="t('rightSidePanel.locateNode')"
            :aria-label="t('rightSidePanel.locateNode')"
            @click.stop="handleLocateNode"
          >
            <i class="icon-[lucide--locate]" />
          </Button>
        </div>
      </template>

      <template #empty><slot name="empty" /></template>

      <DraggableList
        :model-value="widgets"
        data-testid="section-widgets-list"
        class="relative m-0 space-y-2 rounded-lg px-4 pt-1 pb-0"
        @update:model-value="emit('reorder', $event)"
      >
        <WidgetItem
          v-for="{ widget, node: widgetNode } in widgets"
          :key="getStableWidgetRenderKey(widget)"
          :widget
          :node="widgetNode"
          :is-draggable
          :hidden-favorite-indicator
          :show-node-name
          :host
        />
      </DraggableList>
    </PropertiesAccordionItem>
  </div>
</template>
