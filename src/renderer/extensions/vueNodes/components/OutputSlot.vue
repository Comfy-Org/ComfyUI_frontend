<template>
  <div v-if="renderError" class="node-error p-1 text-xs text-destructive">
    ⚠️
  </div>
  <div
    v-else
    :data-node-tooltip="tooltipText || undefined"
    data-node-tooltip-side="right"
    :class="slotWrapperClass"
    :data-slot-type="slotData.type"
    @pointerenter="revealLinks"
    @pointerleave="unrevealLinks"
    @contextmenu="onContextMenu"
  >
    <span
      v-if="!effectiveDotOnly && props.decoration?.badge"
      data-part="slot-badge"
      class="mr-1 shrink-0 rounded-sm bg-secondary px-1 text-2xs text-muted-foreground"
    >
      {{ props.decoration.badge }}
    </span>
    <span v-if="!effectiveDotOnly" class="truncate" data-part="slot-label">
      {{
        props.decoration?.label ||
        slotData.label ||
        slotData.localized_name ||
        (slotData.name ?? `Output ${index}`)
      }}
    </span>
    <SlotConnectionDot
      :slot-key
      :color-override="props.decoration?.color"
      :dashed="props.decoration?.dashed"
      class="w-3 translate-x-1/2"
      :slot-data
      @pointerdown="onPointerDown"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onErrorCaptured, ref } from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import type { SlotDecorationSpec } from '@/platform/extApiEcs/types'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import { useNodeTooltips } from '@/renderer/extensions/vueNodes/composables/useNodeTooltips'
import { useSlotContextMenu } from '@/renderer/extensions/vueNodes/composables/useSlotContextMenu'
import { useSlotLinkInteraction } from '@/renderer/extensions/vueNodes/composables/useSlotLinkInteraction'
import { useSlotLinkReveal } from '@/renderer/extensions/vueNodes/composables/useSlotLinkReveal'
import { cn } from '@comfyorg/tailwind-utils'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import SlotConnectionDot from './SlotConnectionDot.vue'

interface OutputSlotProps {
  nodeType?: string
  nodeId?: NodeId
  slotData: INodeSlot
  index: number
  connected?: boolean
  compatible?: boolean
  dotOnly?: boolean
  decoration?: SlotDecorationSpec
}

const props = defineProps<OutputSlotProps>()

const hasNoLabel = computed(
  () =>
    !props.decoration?.label &&
    !props.slotData.label &&
    !props.slotData.localized_name &&
    props.slotData.name === ''
)
const effectiveDotOnly = computed(() => props.dotOnly || hasNoLabel.value)
// Error boundary implementation
const renderError = ref<string | null>(null)

const { toastErrorHandler } = useErrorHandling()

const { getOutputSlotTooltip } = useNodeTooltips(() => props.nodeType || '')
const tooltipText = computed(() => {
  const base = getOutputSlotTooltip(props.slotData, props.index)
  const extra = props.decoration?.tooltip
  if (!extra) return base
  return base ? `${base} — ${extra}` : extra
})

const { onContextMenu } = useSlotContextMenu({
  nodeId: props.nodeId,
  index: props.index,
  direction: 'output'
})

const { revealLinks, unrevealLinks } = useSlotLinkReveal({
  nodeId: props.nodeId,
  index: props.index,
  type: 'output'
})

onErrorCaptured((error) => {
  unrevealLinks()
  renderError.value = error.message
  toastErrorHandler(error)
  return false
})

const { state: dragState } = useSlotLinkDragUIState()
const slotKey = computed(() =>
  props.nodeId ? getSlotKey(props.nodeId, props.index, false) : undefined
)
const shouldDim = computed(() => {
  if (!dragState.active) return false
  return !slotKey.value || !dragState.compatible.get(slotKey.value)
})

const slotWrapperClass = computed(() =>
  cn(
    'lg-slot lg-slot--output group flex h-5 items-center justify-end rounded-l-lg pr-(--node-slot-inset) group-data-collapsed/node:pr-0',
    'cursor-crosshair',
    effectiveDotOnly.value ? 'lg-slot--dot-only justify-center' : 'pl-2',
    {
      'lg-slot--connected': props.connected,
      'lg-slot--compatible': props.compatible,
      'opacity-40': shouldDim.value
    }
  )
)

const { onPointerDown } = useSlotLinkInteraction({
  nodeId: props.nodeId,
  index: props.index,
  type: 'output'
})
</script>
