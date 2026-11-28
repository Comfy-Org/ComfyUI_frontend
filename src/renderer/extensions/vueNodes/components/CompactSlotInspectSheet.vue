<template>
  <div
    ref="sheet"
    data-testid="compact-slot-inspect-sheet"
    :class="cn(COMPACT_SLOT_SURFACE_CLASS, 'py-1')"
    @pointerdown.stop
  >
    <div class="flex justify-between gap-2">
      <div
        v-for="column in columns"
        :key="column.side"
        :class="
          cn(
            'flex min-w-0 flex-col',
            column.side === 'output' && 'ml-auto items-end'
          )
        "
      >
        <div
          v-for="row in column.rows"
          :key="row.index"
          :class="
            cn(
              'group/row flex h-5 items-center gap-1 pointer-coarse:h-10',
              column.side === 'output' && 'flex-row-reverse'
            )
          "
        >
          <component
            :is="column.side === 'input' ? InputSlot : OutputSlot"
            :class="cn('min-w-0', column.side === 'output' && 'justify-end')"
            :slot-data="row.slot"
            :index="row.index"
            :node-id="nodeId"
            :node-type="nodeType"
            :connected="row.connected"
          />
          <Button
            v-if="row.connected && !readOnly"
            variant="muted-textonly"
            size="icon-sm"
            :data-testid="`compact-slot-disconnect-${column.side}-${row.index}`"
            :aria-label="
              $t('slotCompaction.disconnect', { slot: slotLabel(row) })
            "
            class="shrink-0 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:size-10 pointer-coarse:opacity-100"
            @click.stop="emit('disconnect', column.side, row.index)"
          >
            <i class="icon-[lucide--unlink] size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import { useTemplateRef } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import { COMPACT_SLOT_SURFACE_CLASS } from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type {
  CompactSlotRow,
  SlotSide
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'

import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

defineProps<{
  columns: { side: SlotSide; rows: CompactSlotRow[] }[]
  nodeId: NodeId
  nodeType: string
  readOnly: boolean
}>()

const emit = defineEmits<{
  disconnect: [side: SlotSide, index: number]
  close: []
}>()

const sheet = useTemplateRef('sheet')
onClickOutside(sheet, () => emit('close'), {
  ignore: ['[data-testid^="compact-slot-bar-"]']
})

function slotLabel({ slot, index }: CompactSlotRow): string {
  return slot.label || slot.localized_name || slot.name || String(index)
}
</script>
