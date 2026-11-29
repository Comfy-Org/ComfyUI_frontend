<template>
  <CompactSlotSurface
    data-testid="compact-slot-inspect-sheet"
    @pointerdown.stop
  >
    <div class="flex justify-between gap-2">
      <div
        v-for="column in columns"
        :key="column.direction"
        :class="
          cn(
            'flex min-w-0 flex-col',
            column.direction === 'output' && 'ml-auto items-end'
          )
        "
      >
        <div
          v-for="row in column.rows"
          :key="row.index"
          :class="
            cn(
              'group/row flex h-5 items-center gap-1 pointer-coarse:h-10',
              column.direction === 'output' && 'flex-row-reverse'
            )
          "
        >
          <component
            :is="column.direction === 'input' ? InputSlot : OutputSlot"
            :class="
              cn('min-w-0', column.direction === 'output' && 'justify-end')
            "
            :slot-data="row.slot"
            :index="row.index"
            :node-id="nodeData.id"
            :node-type="nodeData.type"
            :connected="row.connected"
          />
          <Button
            v-if="row.connected && !readOnly"
            variant="muted-textonly"
            size="icon-sm"
            :data-testid="`compact-slot-disconnect-${column.direction}-${row.index}`"
            :aria-label="
              $t('slotCompaction.disconnect', { slot: slotLabel(row) })
            "
            class="shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100"
            @click.stop="emit('disconnect', column.direction, row.index)"
          >
            <i class="icon-[lucide--unlink] size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  </CompactSlotSurface>
</template>

<script setup lang="ts">
import { onKeyStroke } from '@vueuse/core'
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { CompactSlotRow } from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'
import { inputHasWidget } from '@/renderer/extensions/vueNodes/utils/nodeDataUtils'
import { slotHasLinks } from '@/renderer/extensions/vueNodes/utils/slotLinkActions'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { cn } from '@comfyorg/tailwind-utils'

import CompactSlotSurface from './CompactSlotSurface.vue'
import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

const { nodeData } = defineProps<{
  nodeData: NodeState
  readOnly: boolean
}>()

const emit = defineEmits<{
  disconnect: [direction: SlotDirection, index: number]
  close: []
}>()

onKeyStroke('Escape', () => emit('close'))

const canvasStore = useCanvasStore()

const columns = computed(() => {
  const graph = canvasStore.currentGraph
  const rowsOf = (
    direction: SlotDirection,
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

function slotLabel({ slot, index }: CompactSlotRow): string {
  return slot.label || slot.localized_name || slot.name || String(index)
}
</script>
