<template>
  <div
    data-testid="compact-slot-inspect-sheet"
    class="pointer-events-none absolute inset-x-0 z-40 flex items-start justify-between gap-2"
    @pointerdown.stop
  >
    <CompactSlotSurface
      v-for="column in columns"
      :key="column.direction"
      :class="
        cn(
          'relative before:absolute before:-inset-3 before:-z-10',
          column.direction === 'output' && 'ml-auto',
        )
      "
    >
      <div class="flex flex-col">
        <div
          v-for="row in column.rows"
          :key="row.index"
          :class="
            cn(
              'group/row flex h-5 items-center gap-1 pointer-coarse:h-10',
              column.direction === 'output' && 'flex-row-reverse',
            )
          "
        >
          <component
            :is="column.direction === 'input' ? InputSlot : OutputSlot"
            :class="
              cn(
                'min-w-0 flex-1',
                column.direction === 'output' && 'justify-end',
              )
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
    </CompactSlotSurface>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { cn } from '@comfyorg/tailwind-utils'
import { onKeyStroke } from '@vueuse/core'

import type {
  CompactSlotColumn,
  CompactSlotRow,
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'

import CompactSlotSurface from './CompactSlotSurface.vue'
import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

defineProps<{
  nodeData: NodeState
  columns: CompactSlotColumn[]
  readOnly: boolean
}>()

const emit = defineEmits<{
  disconnect: [direction: SlotDirection, index: number]
  close: []
}>()

onKeyStroke('Escape', () => emit('close'))

function slotLabel({ slot, index }: CompactSlotRow): string {
  return slot.label || slot.localized_name || slot.name || String(index)
}
</script>
