<script setup lang="ts">
import { intersection } from 'es-toolkit'
import { computed, provide } from 'vue'
import { useI18n } from 'vue-i18n'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import { useSetWidgetValue } from '@/composables/graph/widgetValue'
import type { ValueControlMode } from '@/core/graph/widgets/controlWidget'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import ValueControlPicker from '@/renderer/extensions/vueNodes/widgets/components/ValueControlPicker.vue'
import {
  widgetControl,
  widgetLabel,
  widgetName
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { HideLayoutFieldKey, WidgetHeightKey } from '@/types/widgetTypes'
import type { WidgetValue } from '@/utils/widgetUtil'

import type { ValueControlRow } from './useValueControlRows'
import WidgetItem from './WidgetItem.vue'

const { rows, isFiltered = false } = defineProps<{
  rows: ValueControlRow[]
  isFiltered?: boolean
}>()

provide(HideLayoutFieldKey, true)
provide(WidgetHeightKey, 'h-7')

const { t } = useI18n()
const canvasStore = useCanvasStore()
const setWidgetValue = useSetWidgetValue()

const controls = computed(() =>
  rows.flatMap(({ targetId }) => widgetControl(targetId) ?? [])
)

const modesEveryControlOffers = computed(() => {
  const [modes = [], ...otherModes] = controls.value.map(({ modes }) => modes)
  return otherModes.reduce(intersection, modes)
})

const modeOfEveryControl = computed<ValueControlMode | undefined>({
  get: () => {
    const [mode, ...otherModes] = controls.value.map(({ value }) => value)
    return otherModes.every((other) => other === mode) ? mode : undefined
  },
  set: (mode) => {
    if (!mode) return
    for (const control of controls.value) control.update(mode)
    canvasStore.canvas?.setDirty(true)
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }
})

const setModeLabel = computed(() =>
  isFiltered
    ? t('rightSidePanel.valueControls.setTargeted')
    : t('rightSidePanel.valueControls.setAll')
)

function setValue({ node, widget }: ValueControlRow, value: WidgetValue) {
  if (value !== undefined) setWidgetValue(node, widget, value)
}

function rowName({ targetId, nodeTitle }: ValueControlRow) {
  return `${widgetLabel(targetId) || widgetName(targetId)} (${nodeTitle})`
}
</script>

<template>
  <PropertiesAccordionItem
    v-if="rows.length"
    :label="t('rightSidePanel.valueControls.title')"
    data-testid="section-value-controls"
  >
    <div class="flex flex-col gap-2 px-4 pt-1 pb-3">
      <ValueControlPicker
        v-model="modeOfEveryControl"
        :modes="modesEveryControlOffers"
      >
        <Button variant="secondary" size="md" class="self-end">
          {{ setModeLabel }}
          <i aria-hidden="true" class="icon-[lucide--chevron-down]" />
        </Button>
      </ValueControlPicker>
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        <li v-for="row in rows" :key="row.targetId" :aria-label="rowName(row)">
          <WidgetItem
            :widget="row.widget"
            :node="row.node"
            :node-name-override="row.nodeTitle"
            show-node-name
            show-locate-button
            hidden-widget-actions
            @update:widget-value="setValue(row, $event)"
          />
        </li>
      </ul>
    </div>
  </PropertiesAccordionItem>
</template>
