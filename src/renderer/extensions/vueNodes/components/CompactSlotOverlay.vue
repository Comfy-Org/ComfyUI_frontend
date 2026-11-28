<template>
  <button
    v-for="bar in bars"
    :key="bar.side"
    type="button"
    :data-testid="`compact-slot-bar-${bar.side}`"
    :aria-label="
      $t(inspecting ? 'slotCompaction.hideSlots' : 'slotCompaction.showSlots')
    "
    :aria-expanded="inspecting"
    :class="
      cn(
        'absolute top-0 z-40 flex h-(--node-header-height) cursor-pointer items-center',
        'pointer-coarse:after:absolute pointer-coarse:after:-inset-3',
        bar.side === 'input'
          ? 'left-0 -translate-x-1/2'
          : 'right-0 translate-x-1/2'
      )
    "
    @pointerdown.stop
    @click.stop="inspecting = !inspecting"
  >
    <SlotConnectionDot multi />
  </button>

  <CompactSlotDropPalette
    v-if="palette"
    :side="palette.side"
    :rows="palette.rows"
    :default-index="palette.defaultIndex"
    :entry-side="palette.entrySide"
    :aimed-index="aimedIndex"
    :row-height="rowHeight"
    :node-id="nodeData.id"
    :node-type="nodeData.type"
    :style="{ ...surfaceStyle, top: `${palette.top}px` }"
  />
  <CompactSlotInspectSheet
    v-else-if="inspecting"
    :columns="sheetColumns"
    :read-only="canvasStore.isReadOnly"
    :node-id="nodeData.id"
    :node-type="nodeData.type"
    :style="{ ...surfaceStyle, top: 'var(--node-header-height)' }"
    @disconnect="disconnect"
    @close="inspecting = false"
  />
</template>

<script setup lang="ts">
import { useEventListener, useTimeoutFn } from '@vueuse/core'
import { computed, ref, shallowRef, watch } from 'vue'

import type { INodeSlot, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { LinkConnectorAdapter } from '@/renderer/core/canvas/links/linkConnectorAdapter'
import { createLinkConnectorAdapter } from '@/renderer/core/canvas/links/linkConnectorAdapter'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import {
  DROP_PALETTE_TIMING,
  dropPaletteTop,
  nextDropPaletteState
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type {
  CanvasRect,
  CompactSlotRow,
  DropPaletteState,
  SlotSide
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import { VUE_NODE_BODY } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import { nonWidgetedInputs } from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import { useLinkStore } from '@/stores/linkStore'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { Point2D, Size2D } from '@comfyorg/shared-frontend-utils/geometry'
import { cn } from '@comfyorg/tailwind-utils'

import CompactSlotDropPalette from './CompactSlotDropPalette.vue'
import CompactSlotInspectSheet from './CompactSlotInspectSheet.vue'
import SlotConnectionDot from './SlotConnectionDot.vue'

const { nodeData, position, size } = defineProps<{
  nodeData: NodeState
  position: Point2D
  size: Size2D
}>()

const PALETTE_PADDING = 4
const OVERSHOOT_PX = 16
const POINTER_METRICS = {
  fine: {
    rowHeight: VUE_NODE_BODY.slotRowHeight + 4,
    closeMarginPx: 32,
    liftPx: 0
  },
  touch: { rowHeight: 40, closeMarginPx: 48, liftPx: 56 }
} as const

const canvasStore = useCanvasStore()
const linkStore = useLinkStore()
const themeStore = useThemeStore()
const { state: dragState } = useSlotLinkDragUIState()

const inspecting = ref(false)
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape') inspecting.value = false
})

const touchGesture = ref(false)
useEventListener(
  window,
  'pointerdown',
  (event: PointerEvent) => (touchGesture.value = event.pointerType === 'touch'),
  { capture: true, passive: true }
)
const metrics = computed(() =>
  touchGesture.value ? POINTER_METRICS.touch : POINTER_METRICS.fine
)
const rowHeight = computed(() => metrics.value.rowHeight)
const canvasScale = () => canvasStore.canvas?.ds.scale ?? 1

const bars = computed(() => [
  ...(nodeData.inputs.length ? [{ side: 'input' as const }] : []),
  ...(nodeData.outputs.length ? [{ side: 'output' as const }] : [])
])

const surfaceStyle = computed(() => ({
  '--node': themeStore.toNodeColor(nodeData.bgcolor),
  '--palette-overshoot': `${OVERSHOOT_PX}px`,
  padding: `${PALETTE_PADDING}px`
}))

interface DropOffer {
  side: SlotSide
  rows: CompactSlotRow[]
  defaultIndex: number | undefined
}

const SIDE_ACCESS: Record<
  SlotSide,
  {
    slots: (node: LGraphNode) => INodeSlot[]
    isValidDrop: (adapter: LinkConnectorAdapter, index: number) => boolean
    preferredIndex: (
      node: LGraphNode,
      type: INodeSlot['type']
    ) => number | undefined
  }
> = {
  input: {
    slots: (node) => node.inputs,
    isValidDrop: (adapter, index) =>
      adapter.isInputValidDrop(nodeData.id, index),
    preferredIndex: (node, type) => node.findInputByType(type)?.index
  },
  output: {
    slots: (node) => node.outputs,
    isValidDrop: (adapter, index) =>
      adapter.isOutputValidDrop(nodeData.id, index),
    preferredIndex: (node, type) => node.findOutputByType(type)?.index
  }
}

const sheetColumns = computed(() => {
  const toRow =
    (side: SlotSide) =>
    (slot: INodeSlot, index: number): CompactSlotRow => ({
      slot,
      index,
      connected: isConnected(side, index)
    })
  const slotOnly = new Set(
    nonWidgetedInputs(nodeData.inputs).map((s) => s.name)
  )
  const inputs = nodeData.inputs
    .map(toRow('input'))
    .filter((row) => slotOnly.has(row.slot.name) || row.connected)
  const outputs = nodeData.outputs.map(toRow('output'))
  return [
    ...(inputs.length ? [{ side: 'input' as const, rows: inputs }] : []),
    ...(outputs.length ? [{ side: 'output' as const, rows: outputs }] : [])
  ]
})

function disconnect(side: SlotSide, index: number) {
  if (canvasStore.isReadOnly) return
  const node = canvasStore.currentGraph?.getNodeById(nodeData.id)
  if (!node) return
  if (side === 'input') node.disconnectInput(index, true)
  else node.disconnectOutput(index)
  canvasStore.canvas?.setDirty(true, true)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function isConnected(side: SlotSide, index: number): boolean {
  const graph = canvasStore.currentGraph
  if (!graph) return false
  const scope = graphScopeOf(graph)
  return side === 'input'
    ? linkStore.isInputSlotConnected(scope, nodeData.id, index)
    : linkStore.isOutputSlotConnected(scope, nodeData.id, index)
}

const offer = computed<DropOffer | undefined>(() => {
  const source = dragState.source
  if (!dragState.active || !source || source.nodeId === nodeData.id)
    return undefined
  const adapter = createLinkConnectorAdapter()
  const node = canvasStore.currentGraph?.getNodeById(nodeData.id)
  const fromType = adapter?.renderLinks.at(0)?.fromSlot.type
  const side = adapter?.linkConnector.state.connectingTo
  if (!adapter || !node || fromType === undefined || !side) return undefined
  const access = SIDE_ACCESS[side]
  const rows = access
    .slots(node)
    .flatMap((slot, index) =>
      access.isValidDrop(adapter, index)
        ? [{ slot, index, connected: isConnected(side, index) }]
        : []
    )
  if (rows.length < 2) return undefined
  return { side, rows, defaultIndex: access.preferredIndex(node, fromType) }
})

const dropState = shallowRef<DropPaletteState>({ phase: 'closed' })

const nodeTop = computed(() => position.y - LiteGraph.NODE_TITLE_HEIGHT)

function paletteTopFor(entryY: number, current: DropOffer): number {
  const defaultRow = Math.max(
    0,
    current.rows.findIndex((row) => row.index === current.defaultIndex)
  )
  return dropPaletteTop({
    entryY,
    nodeTop: nodeTop.value,
    defaultRow,
    rowHeight: rowHeight.value,
    padding: PALETTE_PADDING,
    lift: metrics.value.liftPx / canvasScale()
  })
}

function paletteHeight(current: DropOffer): number {
  return current.rows.length * rowHeight.value + 2 * PALETTE_PADDING
}

const palette = computed(() => {
  const current = offer.value
  const state = dropState.value
  if (!current || state.phase !== 'open') return undefined
  return {
    ...current,
    entrySide: state.entrySide,
    top: paletteTopFor(state.entryY, current)
  }
})

const aimedIndex = computed(() => {
  const layout = dragState.candidate?.layout
  if (!layout || layout.nodeId !== nodeData.id) return undefined
  return layout.type === palette.value?.side ? layout.index : undefined
})

let lastSample: { x: number; y: number; t: number } | undefined
let velocity: Point2D = { x: 0, y: 0 }

function resetGesture() {
  dropState.value = { phase: 'closed' }
  lastSample = undefined
  velocity = { x: 0, y: 0 }
}

function smoothedVelocity(x: number, y: number, now: number): Point2D {
  if (!lastSample || now <= lastSample.t) return velocity
  const dt = now - lastSample.t
  return {
    x: 0.5 * velocity.x + (0.5 * (x - lastSample.x)) / dt,
    y: 0.5 * velocity.y + (0.5 * (y - lastSample.y)) / dt
  }
}

function keepArea(current: DropOffer, node: CanvasRect): CanvasRect {
  const margin = metrics.value.closeMarginPx / canvasScale()
  const state = dropState.value
  const paletteTop =
    state.phase === 'open'
      ? nodeTop.value + paletteTopFor(state.entryY, current)
      : node.y
  const top = Math.min(node.y, paletteTop)
  const bottom = Math.max(
    node.y + node.height,
    paletteTop + paletteHeight(current)
  )
  return {
    x: node.x - margin,
    y: top - margin,
    width: node.width + 2 * margin,
    height: bottom - top + 2 * margin
  }
}

function sampleGesture(
  current: DropOffer,
  pointer: Point2D,
  pointerVelocity: Point2D
) {
  const node = {
    x: position.x,
    y: nodeTop.value,
    width: size.width,
    height: size.height + LiteGraph.NODE_TITLE_HEIGHT
  }
  dropState.value = nextDropPaletteState(dropState.value, {
    pointer,
    velocity: pointerVelocity,
    now: performance.now(),
    node,
    keep: keepArea(current, node)
  })
  const state = dropState.value
  const leaving = state.phase === 'open' && state.leftAt !== undefined
  if (!leaving) graceExpiry.stop()
  else if (!graceExpiry.isPending.value) graceExpiry.start()
}

const graceExpiry = useTimeoutFn(
  () => {
    const current = offer.value
    if (current && lastSample)
      sampleGesture(current, lastSample, { x: 0, y: 0 })
  },
  DROP_PALETTE_TIMING.graceMs,
  { immediate: false }
)

watch(
  () =>
    offer.value && {
      current: offer.value,
      x: dragState.pointer.canvas.x,
      y: dragState.pointer.canvas.y
    },
  (frame) => {
    if (!frame) {
      graceExpiry.stop()
      return resetGesture()
    }
    const { current, x, y } = frame
    const now = performance.now()
    velocity = smoothedVelocity(x, y, now)
    lastSample = { x, y, t: now }
    sampleGesture(current, { x, y }, velocity)
  }
)
</script>
