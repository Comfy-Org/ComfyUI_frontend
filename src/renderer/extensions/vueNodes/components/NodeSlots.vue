<template>
  <div v-if="renderError" class="node-error p-2 text-sm text-destructive">
    {{ st('nodeErrors.slots', 'Node Slots Error') }}
  </div>
  <div
    v-else
    data-part="node-slots"
    :class="
      cn(
        'flex min-w-0 justify-between',
        unified
          ? 'pointer-events-none absolute inset-0 z-30 items-center opacity-0'
          : 'mb-(--node-slot-block-margin-bottom)',
      )
    "
  >
    <div
      v-if="filteredInputs.length"
      :class="cn('flex min-w-0 flex-col', unifiedDotsClass)"
    >
      <InputSlot
        v-for="(input, index) in filteredInputs"
        :key="`input-${input.name}-${getActualInputIndex(input, index)}`"
        :slot-data="input"
        :dot-only="unified"
        :node-type="nodeData?.type || ''"
        :node-id="nodeData.id"
        :has-error="inputHasError(input)"
        :index="getActualInputIndex(input, index)"
        :connected="isInputConnected(getActualInputIndex(input, index))"
      />
    </div>

    <div
      v-if="outputs.length"
      :class="cn('ml-auto flex min-w-0 flex-col', unifiedDotsClass)"
    >
      <OutputSlot
        v-for="{ output, index } in outputSlots"
        :key="`output-${output.name}-${index}`"
        :slot-data="output"
        :dot-only="unified"
        :node-type="nodeData?.type || ''"
        :node-id="nodeData.id"
        :index="index"
        :connected="isOutputConnected(index)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import {
  toOwningGraphId,
  toRootGraphId,
} from '@comfyorg/graph-model/graphScopeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import {
  getInputSlotRecords,
  getOutputSlotRecords,
} from '@comfyorg/graph-model/slotMembership'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, inject, onBeforeUnmount, onErrorCaptured, ref } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { st } from '@/i18n'
import type { INodeSlot, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isHiddenAutogrowGroupInput } from '@/lib/litegraph/src/node/autogrowGroupInput'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { BodyItem } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import { vueNodeBodyKey } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayoutRegistry'
import {
  isAdvancedSocketInput,
  linkedWidgetedInputs,
  nonWidgetedInputs,
} from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import { useApp } from '@/scripts/appInstance'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useLinkStore } from '@/stores/linkStore'
import { getNodeByState, locatorIdFromState } from '@/utils/graphTraversalUtil'

import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

const {
  nodeData,
  unified = false,
  syncLayout = true,
} = defineProps<{
  nodeData: NodeState
  unified?: boolean
  syncLayout?: boolean
}>()
const canvasStore = useCanvasStore()
const executionErrorStore = useExecutionErrorStore()
const linkStore = useLinkStore()
const inputs = computed(() => getInputSlotRecords(nodeData.slots))
const outputs = computed(() => getOutputSlotRecords(nodeData.slots))
const outputSlots = computed(() =>
  outputs.value.flatMap((output, index) => [{ output, index }]),
)
const nodeLocatorId = computed(() =>
  locatorIdFromState(nodeData, canvasStore.rootGraphId),
)
const nodeScope = computed<GraphScope | null>(() => {
  const graph = canvasStore.currentGraph
  return graph
    ? {
        rootGraphId: toRootGraphId(graph.rootGraph.id),
        owningGraphId: toOwningGraphId(nodeData.graphId),
      }
    : null
})

const linkedWidgetInputs = computed(() =>
  unified && nodeScope.value
    ? linkedWidgetedInputs(nodeData.id, inputs.value, nodeScope.value)
    : [],
)

function isInputConnected(index: number): boolean {
  const scope = nodeScope.value
  if (!scope) return false
  return linkStore.isInputSlotConnected(scope, nodeData.id, index)
}

function isOutputConnected(index: number): boolean {
  const scope = nodeScope.value
  if (!scope) return false
  return linkStore.isOutputSlotConnected(scope, nodeData.id, index)
}

const settingStore = useSettingStore()

function isListedInput(node: LGraphNode, input: INodeInputSlot, index: number) {
  if (isHiddenAutogrowGroupInput(node, input)) return false
  return (
    !!nodeData.showAdvanced ||
    settingStore.get('Comfy.Node.AlwaysShowAdvancedWidgets') ||
    isInputConnected(index) ||
    !isAdvancedSocketInput(node, input)
  )
}

const filteredInputs = computed(() => {
  const rootGraph = useApp().rootGraphOrUndefined
  const node = rootGraph ? getNodeByState(rootGraph, nodeData) : null
  const listedInputs =
    unified || !node
      ? inputs.value
      : inputs.value.filter((input, i) => isListedInput(node, input, i))
  return [...nonWidgetedInputs(listedInputs), ...linkedWidgetInputs.value]
})

const body =
  syncLayout && !unified ? inject(vueNodeBodyKey, undefined) : undefined
function slotItems(): BodyItem[] {
  return [
    {
      kind: 'slots',
      inputs: filteredInputs.value.map((input, index) =>
        getActualInputIndex(input, index),
      ),
      outputs: outputSlots.value.map(({ index }) => index),
    },
  ]
}
if (body) body.slotItems.value = slotItems
onBeforeUnmount(() => {
  if (body?.slotItems.value === slotItems) body.slotItems.value = undefined
})

function inputHasError(input: INodeSlot): boolean {
  const locatorId = nodeLocatorId.value
  const diagnostics = executionErrorStore.viewedDiagnostics
  return (
    !!locatorId &&
    !!diagnostics &&
    diagnostics.slotHasError(locatorId, input.name)
  )
}

const unifiedDotsClass = computed((): string =>
  cn(
    unified &&
      'grid grid-cols-1 grid-rows-1 place-items-center gap-0 *:col-span-full *:row-span-full',
  ),
)

function getActualInputIndex(input: INodeSlot, filteredIndex: number): number {
  const actualIndex = inputs.value.findIndex((i) => i === input)
  return actualIndex !== -1 ? actualIndex : filteredIndex
}

// Error boundary implementation
const renderError = ref<string | null>(null)
const { toastErrorHandler } = useErrorHandling()

onErrorCaptured((error) => {
  renderError.value = error.message
  toastErrorHandler(error)
  return false
})
</script>
