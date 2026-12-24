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
    @pointerenter="onPointerEnter"
    @pointerleave="onPointerLeave"
    @contextmenu="onContextMenu"
  >
    <span v-if="!effectiveDotOnly" class="truncate" data-part="slot-label">
      {{
        slotData.label ||
        slotData.localized_name ||
        (slotData.name ?? `Output ${index}`)
      }}
    </span>
    <SlotConnectionDot
      :slot-key
      class="w-3 translate-x-1/2"
      :slot-data
      :connected
      @pointerdown="onPointerDown"
    />
  </div>
</template>

<script setup lang="ts">
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, onErrorCaptured, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { outputPreview } from '@/core/graph/preview/outputPreview'
import { previewFunctionFor } from '@/core/graph/preview/previewRegistry'
import type { INodeSlot, LGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import { useNodeTooltips } from '@/renderer/extensions/vueNodes/composables/useNodeTooltips'
import { useSlotContextMenu } from '@/renderer/extensions/vueNodes/composables/useSlotContextMenu'
import { useSlotLinkInteraction } from '@/renderer/extensions/vueNodes/composables/useSlotLinkInteraction'
import { useSlotLinkReveal } from '@/renderer/extensions/vueNodes/composables/useSlotLinkReveal'
import { previewBlockMessages } from '@/renderer/extensions/vueNodes/previewBlockMessages'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'

import SlotConnectionDot from './SlotConnectionDot.vue'

interface OutputSlotProps {
  nodeType?: string
  nodeId?: NodeId
  slotData: INodeSlot
  index: number
  connected?: boolean
  compatible?: boolean
  dotOnly?: boolean
}

const props = defineProps<OutputSlotProps>()

const hasNoLabel = computed(
  () =>
    !props.slotData.label &&
    !props.slotData.localized_name &&
    props.slotData.name === '',
)
const effectiveDotOnly = computed(() => props.dotOnly || hasNoLabel.value)
// Error boundary implementation
const renderError = ref<string | null>(null)

const { toastErrorHandler } = useErrorHandling()

const { getOutputSlotTooltip } = useNodeTooltips(() => props.nodeType || '')
const { t } = useI18n()
const canvasStore = useCanvasStore()
const hovered = ref(false)
const tooltipText = computed(() => {
  const description = getOutputSlotTooltip(props.slotData, props.index)
  if (!description || !hovered.value) return description
  const reason = previewBlockReason()
  return reason
    ? `${description} ${t(previewBlockMessages[reason])}`
    : description
})

function previewBlockReason() {
  if (!props.nodeId || props.dotOnly) return
  const graph = canvasStore.currentGraph
  if (!graph) return
  const name = props.slotData.name
  const node = graph.getNodeById(props.nodeId)
  if (
    !node ||
    node.mode === LGraphEventMode.BYPASS ||
    node.mode === LGraphEventMode.NEVER
  )
    return
  if (!previewFunctionFor(node.type, name)) return
  const hosts = previewHosts(graph)
  if (!hosts) return
  const preview = outputPreview({ node, hosts, name })
  return preview?.kind === 'requiresRun' ? preview.reason : undefined
}

function previewHosts(graph: LGraph) {
  if (graph.isRootGraph) return []
  const path = useSubgraphNavigationStore().currentHostPath
  if (!path) return
  const hosts = []
  let scope = graph.rootGraph
  for (const id of path) {
    const host = scope.getNodeById(id)
    if (!host?.isSubgraphNode()) return
    hosts.push(host)
    scope = host.subgraph
  }
  return scope === graph ? hosts : undefined
}

const { onContextMenu } = useSlotContextMenu({
  nodeId: props.nodeId,
  index: props.index,
  direction: 'output',
})

const { revealLinks, unrevealLinks } = useSlotLinkReveal({
  nodeId: props.nodeId,
  index: props.index,
  type: 'output',
})

function onPointerEnter() {
  hovered.value = true
  revealLinks()
}

function onPointerLeave() {
  hovered.value = false
  unrevealLinks()
}

onErrorCaptured((error) => {
  unrevealLinks()
  renderError.value = error.message
  toastErrorHandler(error)
  return false
})

const { state: dragState } = useSlotLinkDragUIState()
const slotKey = computed(() =>
  props.nodeId ? getSlotKey(props.nodeId, props.index, false) : undefined,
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
      'opacity-40': shouldDim.value,
    },
  ),
)

const { onPointerDown } = useSlotLinkInteraction({
  nodeId: props.nodeId,
  index: props.index,
  type: 'output',
})
</script>
