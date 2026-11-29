<template>
  <div ref="bundles" class="contents">
    <button
      v-for="direction in bundleDirections"
      :key="direction"
      type="button"
      :data-testid="`compact-slot-bar-${direction}`"
      :aria-label="
        $t(inspecting ? 'slotCompaction.hideSlots' : 'slotCompaction.showSlots')
      "
      :aria-expanded="inspecting"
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
      @click.stop="inspecting = !inspecting"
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
    :style="{ ...surfaceStyle, top: `${palette.top}px` }"
  />
  <CompactSlotInspectSheet
    v-else-if="inspecting"
    ref="sheet"
    :node-data
    :read-only="canvasStore.isReadOnly"
    :style="{ ...surfaceStyle, top: 'var(--node-header-height)' }"
    @disconnect="disconnect"
    @close="inspecting = false"
  />
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCompactSlotDropPalette } from '@/renderer/extensions/vueNodes/interactions/compactSlots/useCompactSlotDropPalette'
import { nonWidgetedInputs } from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import { disconnectSlot } from '@/renderer/extensions/vueNodes/utils/slotLinkActions'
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

const inspecting = ref(false)
onClickOutside(useTemplateRef('sheet'), () => (inspecting.value = false), {
  ignore: [useTemplateRef<HTMLElement>('bundles')]
})

const bundleDirections = computed((): SlotDirection[] => [
  ...(nonWidgetedInputs(nodeData.inputs).length ? (['input'] as const) : []),
  ...(nodeData.outputs.length ? (['output'] as const) : [])
])

const surfaceStyle = computed(() => ({
  '--node': themeStore.toNodeColor(nodeData.bgcolor)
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

function disconnect(direction: SlotDirection, index: number) {
  if (canvasStore.isReadOnly) return
  const node = canvasStore.currentGraph?.getNodeById(nodeData.id)
  if (!node) return
  disconnectSlot(node, direction, index)
  canvasStore.canvas?.setDirty(true, true)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}
</script>
