<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import Button from '@comfyorg/design-system/button/Button'
import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { WidgetInputBaseClass } from '@/renderer/extensions/vueNodes/widgets/components/layout'
import {
  widgetControl,
  widgetLive
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'

import type { ValueControlRow } from './useValueControlRows'

const { rows, isFiltered = false } = defineProps<{
  rows: ValueControlRow[]
  isFiltered?: boolean
}>()

const { t } = useI18n()
const canvasStore = useCanvasStore()
const { focusNodeInstance } = useFocusNode()

const isAllFixed = computed(() => rows.every(({ mode }) => mode === 'fixed'))

const fixLabel = computed(() =>
  isFiltered
    ? t('rightSidePanel.valueControls.setTargetedFixed')
    : t('rightSidePanel.valueControls.setAllFixed')
)

function setMode(targetId: WidgetId, mode: string | number | undefined) {
  widgetControl(targetId)?.update(mode)
  canvasStore.canvas?.setDirty(true)
}

function fixAll() {
  for (const { targetId } of rows) widgetControl(targetId)?.update('fixed')
  canvasStore.canvas?.setDirty(true)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

async function locate(targetId: WidgetId) {
  const live = widgetLive(targetId)
  if (live) await focusNodeInstance(live.node)
}
</script>

<template>
  <PropertiesAccordionItem
    v-if="rows.length"
    :label="t('rightSidePanel.valueControls.title')"
    data-testid="section-value-controls"
  >
    <div class="flex flex-col gap-2 px-4 pt-1 pb-3">
      <Button
        variant="secondary"
        size="md"
        class="self-end"
        :disabled="isAllFixed"
        @click="fixAll"
      >
        <i aria-hidden="true" class="icon-[lucide--pencil-off]" />
        {{ fixLabel }}
      </Button>
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        <li
          v-for="row in rows"
          :key="row.targetId"
          class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 gap-y-1.5"
        >
          <div class="flex min-w-0 items-baseline gap-2">
            <span class="truncate text-sm">{{ row.label }}</span>
            <span
              class="min-w-10 flex-1 truncate text-right text-xs text-muted-foreground"
              :title="row.nodeTitle"
            >
              {{ row.nodeTitle }}
            </span>
          </div>
          <Button
            variant="muted-textonly"
            size="icon"
            class="shrink-0 hover:text-foreground"
            :title="t('rightSidePanel.locateNode')"
            :aria-label="
              t(
                'rightSidePanel.locateNodeFor',
                { item: `${row.label} (${row.nodeTitle})` },
                { escapeParameter: false }
              )
            "
            @click="locate(row.targetId)"
          >
            <i aria-hidden="true" class="icon-[lucide--locate]" />
          </Button>
          <AppSingleSelect
            :model-value="row.mode"
            :options="row.modeOptions"
            :label="
              t(
                'rightSidePanel.valueControls.modeFor',
                { item: `${row.label} (${row.nodeTitle})` },
                { escapeParameter: false }
              )
            "
            :class="cn(WidgetInputBaseClass, 'col-span-full w-full text-xs')"
            size="md"
            data-capture-wheel="true"
            @update:model-value="setMode(row.targetId, $event)"
          />
        </li>
      </ul>
    </div>
  </PropertiesAccordionItem>
</template>
