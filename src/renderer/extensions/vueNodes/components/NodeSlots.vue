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
          : 'mb-(--node-slot-block-margin-bottom)'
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
        :decoration="resolveSlotDecoration('input', input.name)"
      />
    </div>

    <div
      v-if="nodeData.outputs.length"
      :class="cn('ml-auto flex min-w-0 flex-col', unifiedDotsClass)"
    >
      <OutputSlot
        v-for="(output, index) in nodeData.outputs"
        :key="`output-${output.name}-${index}`"
        :slot-data="output"
        :dot-only="unified"
        :node-type="nodeData?.type || ''"
        :node-id="nodeData.id"
        :index="index"
        :connected="isOutputConnected(index)"
        :decoration="resolveSlotDecoration('output', output.name)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onErrorCaptured, ref } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { autogrowInputRole } from '@/core/graph/widgets/dynamicWidgets'
import { st } from '@/i18n'
import type { INodeSlot, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { getEcsSlotDecorations } from '@/platform/extApiEcs/registryAccess'
import type { SlotDecorationSpec } from '@/platform/extApiEcs/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  isAdvancedSocketInput,
  linkedWidgetedInputs,
  nonWidgetedInputs
} from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import type { BodyItem } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import { vueNodeBodyKey } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayoutRegistry'
import { useApp } from '@/scripts/appInstance'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useLinkStore } from '@/stores/linkStore'
import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import {
  toOwningGraphId,
  toRootGraphId
} from '@comfyorg/graph-model/graphScopeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import { getNodeByState, locatorIdFromState } from '@/utils/graphTraversalUtil'
import { cn } from '@comfyorg/tailwind-utils'

import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

const {
  nodeData,
  unified = false,
  syncLayout = true
} = defineProps<{
  nodeData: NodeState
  unified?: boolean
  syncLayout?: boolean
}>()
const canvasStore = useCanvasStore()
const executionErrorStore = useExecutionErrorStore()
const linkStore = useLinkStore()
const nodeLocatorId = computed(() =>
  locatorIdFromState(nodeData, canvasStore.rootGraphId)
)
const nodeScope = computed<GraphScope | null>(() => {
  const graph = canvasStore.currentGraph
  return graph
    ? {
        rootGraphId: toRootGraphId(graph.rootGraph.id),
        owningGraphId: toOwningGraphId(nodeData.graphId)
      }
    : null
})

const linkedWidgetInputs = computed(() =>
  unified && nodeScope.value
    ? linkedWidgetedInputs(nodeData.id, nodeData.inputs, nodeScope.value)
    : []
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
  if (autogrowInputRole(node, input)) return false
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
  const inputs =
    unified || !node
      ? nodeData.inputs
      : nodeData.inputs.filter((input, i) => isListedInput(node, input, i))
  return [...nonWidgetedInputs(inputs), ...linkedWidgetInputs.value]
})

function mergeSlotDecorations(
  decorations: readonly SlotDecorationSpec[]
): SlotDecorationSpec | undefined {
  if (decorations.length === 0) return undefined
  if (decorations.length === 1) return decorations[0]
  return decorations.reduce<SlotDecorationSpec>(
    (acc, item) => ({
      direction: item.direction,
      name: item.name,
      label: item.label ?? acc.label,
      color: item.color ?? acc.color,
      badge: item.badge ?? acc.badge,
      tooltip: item.tooltip ?? acc.tooltip,
      dashed: item.dashed ?? acc.dashed
    }),
    decorations[0]
  )
}

function resolveSlotDecoration(
  direction: 'input' | 'output',
  slotName: string
): SlotDecorationSpec | undefined {
  return mergeSlotDecorations(
    getEcsSlotDecorations(nodeData.id, direction, slotName)
  )
}

const body =
  syncLayout && !unified ? inject(vueNodeBodyKey, undefined) : undefined
function slotItems(): BodyItem[] {
  return [
    {
      kind: 'slots',
      inputs: filteredInputs.value.map((input, index) =>
        getActualInputIndex(input, index)
      ),
      outputs: [...nodeData.outputs.keys()]
    }
  ]
}
if (body) body.slotItems.value = slotItems
onBeforeUnmount(() => {
  if (body?.slotItems.value === slotItems) body.slotItems.value = undefined
})

function inputHasError(input: INodeSlot): boolean {
  const locatorId = nodeLocatorId.value
  if (!locatorId) return false

  return executionErrorStore.slotHasError(locatorId, input.name)
}

const unifiedDotsClass = computed((): string =>
  cn(
    unified &&
      'grid grid-cols-1 grid-rows-1 place-items-center gap-0 *:col-span-full *:row-span-full'
  )
)

// Get the actual index of an input slot in the node's inputs array
// (accounting for filtered widget slots)
function getActualInputIndex(input: INodeSlot, filteredIndex: number): number {
  const actualIndex = nodeData.inputs.findIndex((i) => i === input)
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
