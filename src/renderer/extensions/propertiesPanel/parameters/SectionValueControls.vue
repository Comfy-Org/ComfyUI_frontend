<script setup lang="ts">
import { camelCase, uniqBy } from 'es-toolkit'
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
  widgetLabel,
  widgetLive,
  widgetName
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import type { UUID } from '@/utils/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'

import { activeValueControls } from './valueControls'

const { graphId, query = '' } = defineProps<{
  graphId: UUID
  query?: string
}>()

const { t } = useI18n()
const canvasStore = useCanvasStore()
const nodeStore = useNodeDataStore()
const { focusNodeInstance } = useFocusNode()

const controls = computed(() => {
  const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
  return activeValueControls(graphId).flatMap(({ targetId }) => {
    const control = widgetControl(targetId)
    if (!control) return []
    const { nodeId } = parseWidgetId(targetId)
    const title = resolveNodeDisplayName(nodeStore.getNode(graphId, nodeId), {
      emptyLabel: fallbackNodeTitle,
      untitledLabel: fallbackNodeTitle
    })
    return [{ targetId, control, nodeId, title }]
  })
})

const titlesSharedByNodes = computed(() => {
  const titles = uniqBy(controls.value, ({ nodeId }) => nodeId).map(
    ({ title }) => title
  )
  return new Set(
    titles.filter((title, index) => titles.indexOf(title) !== index)
  )
})

const allRows = computed(() =>
  controls.value.map(({ targetId, control, nodeId, title }) => ({
    targetId,
    label: widgetLabel(targetId) || widgetName(targetId),
    nodeTitle: titlesSharedByNodes.value.has(title)
      ? t(
          'rightSidePanel.valueControls.nodeWithId',
          { title, id: nodeId },
          { escapeParameter: false }
        )
      : title,
    mode: control.value,
    modeOptions: control.modes.map((mode) => ({
      value: mode,
      name: t(`widgets.valueControl.${camelCase(mode)}`)
    }))
  }))
)

const rows = computed(() => {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return allRows.value
  return allRows.value.filter(({ label, nodeTitle }) =>
    `${label} ${nodeTitle}`.toLocaleLowerCase().includes(needle)
  )
})

const isAllFixed = computed(() =>
  rows.value.every(({ mode }) => mode === 'fixed')
)

const fixLabel = computed(() =>
  rows.value.length < allRows.value.length
    ? t('rightSidePanel.valueControls.setTargetedFixed')
    : t('rightSidePanel.valueControls.setAllFixed')
)

function setMode(targetId: WidgetId, mode: string | number | undefined) {
  widgetControl(targetId)?.update(mode)
  canvasStore.canvas?.setDirty(true)
}

function fixAll() {
  for (const { targetId } of rows.value)
    widgetControl(targetId)?.update('fixed')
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
