<template>
  <div
    :data-node-id="nodeData.id"
    :class="
      cn(
        'lg-node flex w-[350px] touch-none flex-col rounded-2xl border border-solid border-node-border bg-node pb-1 text-xs text-node-foreground outline-2 outline-transparent contain-layout contain-style',
        position,
      )
    "
  >
    <div
      class="pointer-events-none relative flex flex-col items-center justify-center"
    >
      <NodeHeader :node-data="nodeData" />
    </div>
    <div
      class="pointer-events-none flex flex-1 flex-col gap-1 pb-2"
      data-testid="node-preview-body"
    >
      <NodeSlots :node-data="nodeData" :sync-layout="false" />

      <WidgetGrid
        v-if="previewWidgets.length"
        :processed-widgets="previewWidgets"
        :node-type="nodeData.type"
        :node-id="nodeData.id"
        :sync-layout="false"
        class="pointer-events-none"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { toSlotRecordId } from '@comfyorg/graph-model/slotRecordId'
import type {
  InputSlotRecord,
  OutputSlotRecord,
} from '@comfyorg/graph-model/slots'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { ComfyNodeDef as ComfyNodeDefV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, watch } from 'vue'

import { dynamicComboOptionKeys } from '@/core/graph/nodeDef/inputSpecInterpreter'
import { LGraphEventMode, RenderShape } from '@/lib/litegraph/src/litegraph'
import NodeHeader from '@/renderer/extensions/vueNodes/components/NodeHeader.vue'
import NodeSlots from '@/renderer/extensions/vueNodes/components/NodeSlots.vue'
import WidgetGrid from '@/renderer/extensions/vueNodes/components/WidgetGrid.vue'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import WidgetLegacy from '@/renderer/extensions/vueNodes/widgets/components/WidgetLegacy.vue'
import { getComponent } from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import { createSlotMembership } from '@/stores/slotStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createUuidv4 } from '@/utils/uuid'
import { matchesWidgetName } from '@/utils/widgetBinding'
import type { WidgetValueBinding } from '@/utils/widgetBinding'

const {
  nodeDef,
  position = 'absolute',
  widgetValues,
} = defineProps<{
  nodeDef: ComfyNodeDefV2
  position?: 'absolute' | 'relative'
  widgetValues?: readonly WidgetValueBinding[]
}>()

const widgetStore = useWidgetStore()

const previewInputs = computed<InputSlotRecord[]>(() =>
  Object.entries(nodeDef.inputs || {})
    .filter(([, input]) => !widgetStore.inputIsWidget(input))
    .map(([name, input]) => ({
      id: toSlotRecordId(createUuidv4()),
      name,
      type: input.type,
      shape: input.isOptional ? RenderShape.HollowCircle : undefined,
      boundingRect: [0, 0, 0, 0],
    })),
)

const previewOutputs = computed<OutputSlotRecord[]>(() =>
  (nodeDef.outputs || []).map((output) => {
    if (typeof output === 'string') {
      return {
        id: toSlotRecordId(createUuidv4()),
        name: output,
        type: output,
        boundingRect: [0, 0, 0, 0],
      }
    }
    return {
      ...output,
      id: toSlotRecordId(createUuidv4()),
      boundingRect: [0, 0, 0, 0],
    }
  }),
)

const nodeData = computed<NodeState>(() => ({
  id: toNodeId(`preview-${nodeDef.name}`),
  graphId: zeroUuid,
  title: nodeDef.display_name || nodeDef.name,
  type: nodeDef.name,
  mode: LGraphEventMode.ALWAYS,
  flags: {
    collapsed: false,
  },
  slots: createSlotMembership(previewInputs.value, previewOutputs.value),
  properties: {},
}))

const widgetInputs = computed(() =>
  Object.entries(nodeDef.inputs || {}).filter(([, input]) =>
    widgetStore.inputIsWidget(input),
  ),
)

const resolvedWidgetValues = computed(() =>
  Object.fromEntries(
    (widgetValues ?? []).flatMap(({ selector, value }) => {
      const input = widgetInputs.value.find(([name]) =>
        matchesWidgetName(name, selector),
      )
      return input ? [[input[0], value]] : []
    }),
  ),
)

const previewGraphId = createUuidv4()

const previewWidgetEntries = computed(() =>
  widgetInputs.value
    .filter(([, input]) => !input.hidden && !input.advanced)
    .map(([name, input]) => {
      const isDynamicCombo = input.type === 'COMFY_DYNAMICCOMBO_V3'
      const comboValues = isDynamicCombo
        ? dynamicComboOptionKeys(input)
        : input.type === 'COMBO' && Array.isArray(input.options)
          ? input.options
          : undefined
      const leadValue = resolvedWidgetValues.value[name]
      const value = (leadValue ??
        input.default ??
        comboValues?.[0] ??
        '') as WidgetValue
      const type = isDynamicCombo ? 'COMBO' : input.widgetType || input.type
      const values =
        leadValue !== undefined && comboValues
          ? [leadValue, ...comboValues.filter((option) => option !== leadValue)]
          : comboValues
      return {
        id: widgetId(previewGraphId, nodeData.value.id, name),
        name,
        type,
        value,
        values,
        spec: input,
      }
    }),
)

watch(
  previewWidgetEntries,
  (entries, _, onCleanup) => {
    const store = useWidgetValueStore()
    for (const { id, type, value, values, spec } of entries)
      store.registerWidget(id, { type, value, options: { values } }, { spec })
    onCleanup(() => store.clearGraph(previewGraphId))
  },
  { immediate: true },
)

const previewWidgets = computed<WidgetGridItem[]>(() =>
  previewWidgetEntries.value.map(({ id, name, type, value, spec }) => ({
    visible: true,
    renderKey: `preview:${nodeDef.name}:${name}`,
    vueComponent: getComponent(type) ?? WidgetLegacy,
    widgetId: id,
    name,
    type,
    value,
    spec,
  })),
)
</script>
