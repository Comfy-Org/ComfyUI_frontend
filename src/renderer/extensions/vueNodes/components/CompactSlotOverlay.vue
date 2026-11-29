<template>
  <div ref="bundles" class="contents">
    <button
      v-for="direction in bundleDirections"
      :key="direction"
      type="button"
      :data-testid="`compact-slot-bar-${direction}`"
      :aria-label="
        $t(
          pinned === direction
            ? 'slotCompaction.hideSlots'
            : 'slotCompaction.showSlots'
        )
      "
      :aria-expanded="inspectedDirection === direction"
      :class="
        cn(
          'absolute top-0 z-40 flex h-(--node-header-height) cursor-pointer items-center',
          'pointer-coarse:after:absolute pointer-coarse:after:-inset-3',
          direction === 'input'
            ? 'left-0 -translate-x-1/2'
            : 'right-0 translate-x-1/2'
        )
      "
      @pointerdown.stop
      @pointerenter="trackMouse($event, direction)"
      @pointerleave="trackMouse($event, undefined)"
      @click.stop="togglePin(direction)"
    >
      <SlotConnectionDot multi />
    </button>
  </div>

  <CompactSlotDropPalette
    v-if="palette"
    :direction="palette.direction"
    :rows="palette.rows"
    :default-index="palette.defaultIndex"
    :aimed-index="aimedIndex"
    :row-height="palette.rowHeight"
    :node-id="nodeData.id"
    :node-type="nodeData.type"
    :style="surfaceStyle"
  />
  <CompactSlotInspectSheet
    v-else-if="inspectedColumns.length"
    ref="sheet"
    :node-data
    :columns="inspectedColumns"
    :read-only="canvasStore.isReadOnly"
    :style="surfaceStyle"
    @disconnect="disconnect"
    @close="close"
    @pointerenter="trackMouse($event, inspectedDirection)"
    @pointerleave="trackMouse($event, undefined)"
  />
</template>

<script setup lang="ts">
import {
  onClickOutside,
  unrefElement,
  useMediaQuery,
  useTimeoutFn
} from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import type { ComponentPublicInstance } from 'vue'

import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { useCompactSlotDropPalette } from '@/renderer/extensions/vueNodes/interactions/compactSlots/useCompactSlotDropPalette'
import {
  COMPACT_SURFACE_INSET,
  compactSurfaceAnchors
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'
import type {
  CompactSlotColumn,
  CompactSlotRow
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'
import {
  inputHasWidget,
  nonWidgetedInputs
} from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import {
  disconnectSlot,
  slotHasLinks
} from '@/renderer/extensions/vueNodes/utils/slotLinkActions'
import { themePx } from '@comfyorg/theme-core/themePresetSchema'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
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

const canvasStore = useCanvasStore()
const themeStore = useThemeStore()

const HOVER_DELAY_MS = { open: 150, close: 350 } as const
const SHEET_ROW_HEIGHT = { fine: 20, coarse: 40 } as const
const PALETTE_ROW_PADDING_X = 4

const bundles = useTemplateRef<HTMLElement>('bundles')
const sheet = useTemplateRef<ComponentPublicInstance>('sheet')
const sheetElement = computed(() => unrefElement(sheet))
const coarsePointer = useMediaQuery('(pointer: coarse)')

const pinned = ref<SlotDirection>()
const dismissed = ref(false)
const hoverTarget = ref<SlotDirection>()
const hovered = ref<SlotDirection>()
const { start: settleHover, stop: holdHover } = useTimeoutFn(
  () => (hovered.value = hoverTarget.value),
  () => (hoverTarget.value ? HOVER_DELAY_MS.open : HOVER_DELAY_MS.close),
  { immediate: false }
)
const { state: linkDrag } = useSlotLinkDragUIState()
const draggedDirection = computed(() =>
  linkDrag.active && String(linkDrag.source?.nodeId) === String(nodeData.id)
    ? linkDrag.source?.type
    : undefined
)
const inspectedDirection = computed(
  () =>
    draggedDirection.value ??
    pinned.value ??
    (dismissed.value ? undefined : hovered.value)
)

function trackMouse(event: PointerEvent, direction: SlotDirection | undefined) {
  if (event.pointerType !== 'mouse') return
  hoverTarget.value = direction
  if (direction === hovered.value) holdHover()
  else settleHover()
  if (direction) dismissed.value = false
}

function togglePin(direction: SlotDirection) {
  if (pinned.value === direction) close()
  else pinned.value = direction
}

function close() {
  pinned.value = undefined
  dismissed.value = true
}

onClickOutside(sheetElement, close, { ignore: [bundles] })

const columns = computed((): CompactSlotColumn[] => {
  const graph = canvasStore.currentGraph
  const rowsOf = (
    direction: CompactSlotColumn['direction'],
    slots: INodeSlot[]
  ): CompactSlotRow[] =>
    slots.map((slot, index) => ({
      slot,
      index,
      connected: !!graph && slotHasLinks(graph, direction, nodeData.id, index)
    }))
  const inputs = rowsOf('input', nodeData.inputs).filter(
    ({ slot }) => !inputHasWidget(slot)
  )
  const outputs = rowsOf('output', nodeData.outputs)
  return [
    ...(inputs.length ? [{ direction: 'input' as const, rows: inputs }] : []),
    ...(outputs.length ? [{ direction: 'output' as const, rows: outputs }] : [])
  ]
})

const inspectedColumns = computed(() =>
  columns.value.filter(
    ({ direction }) => direction === inspectedDirection.value
  )
)

const bundleDirections = computed((): SlotDirection[] => [
  ...(nonWidgetedInputs(nodeData.inputs).length ? (['input'] as const) : []),
  ...(nodeData.outputs.length ? (['output'] as const) : [])
])

const surfaceStyle = computed(() => ({
  '--node': themeStore.toNodeColor(nodeData.bgcolor),
  top: 'var(--node-header-height)'
}))

const { palette, aimedIndex } = useCompactSlotDropPalette(
  () => nodeData.id,
  () => ({
    x: position.x,
    y: position.y - LiteGraph.NODE_TITLE_HEIGHT,
    width: size.width,
    height: size.height + LiteGraph.NODE_TITLE_HEIGHT
  })
)

const slotInset = computed(() =>
  themePx(themeStore.activeTheme.cssTokens, 'node-slot-inset')
)

const surfaceTop = computed(
  () =>
    themePx(themeStore.activeTheme.cssTokens, 'node-header-height') -
    LiteGraph.NODE_TITLE_HEIGHT +
    COMPACT_SURFACE_INSET
)

const anchors = computed(() => {
  const open = palette.value
  if (open)
    return compactSurfaceAnchors({
      columns: [{ direction: open.direction, rows: open.rows }],
      top: surfaceTop.value,
      rowHeight: open.rowHeight,
      inset: COMPACT_SURFACE_INSET + PALETTE_ROW_PADDING_X + slotInset.value,
      width: size.width
    })
  if (!inspectedColumns.value.length) return undefined
  return compactSurfaceAnchors({
    columns: inspectedColumns.value,
    top: surfaceTop.value,
    rowHeight: coarsePointer.value
      ? SHEET_ROW_HEIGHT.coarse
      : SHEET_ROW_HEIGHT.fine,
    inset: COMPACT_SURFACE_INSET + slotInset.value,
    width: size.width
  })
})

defineExpose({ anchors })

function disconnect(direction: SlotDirection, index: number) {
  if (canvasStore.isReadOnly) return
  const node = canvasStore.currentGraph?.getNodeById(nodeData.id)
  if (!node) return
  disconnectSlot(node, direction, index)
  canvasStore.canvas?.setDirty(true, true)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}
</script>
