<template>
  <div
    data-testid="compact-slot-drop-palette"
    :data-entry-side="entrySide"
    :class="COMPACT_SLOT_SURFACE_CLASS"
  >
    <div
      v-for="row in rows"
      :key="row.index"
      :class="
        cn(
          'lg-slot relative flex items-center gap-2 rounded-md px-1',
          'after:absolute after:inset-y-0 after:w-(--palette-overshoot)',
          entrySide === 'left' ? 'after:left-full' : 'after:right-full',
          side === 'output' && 'flex-row-reverse',
          row.index === aimedIndex && 'bg-primary/20 ring-1 ring-primary'
        )
      "
      :style="{ height: `${rowHeight}px` }"
    >
      <component
        :is="side === 'input' ? InputSlot : OutputSlot"
        :class="cn('min-w-0 flex-1', side === 'output' && 'justify-end')"
        :slot-data="row.slot"
        :index="row.index"
        :node-id="nodeId"
        :node-type="nodeType"
        :connected="row.connected"
        compatible
      />
      <span v-if="rowHint(row)" class="shrink-0 text-2xs text-muted-foreground">
        {{ rowHint(row) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { COMPACT_SLOT_SURFACE_CLASS } from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type {
  CompactSlotRow,
  SlotSide
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'

import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

const { defaultIndex } = defineProps<{
  side: SlotSide
  rows: CompactSlotRow[]
  defaultIndex: number | undefined
  entrySide: 'left' | 'right'
  aimedIndex: number | undefined
  rowHeight: number
  nodeId: NodeId
  nodeType: string
}>()

const { t } = useI18n()

function rowHint(row: CompactSlotRow): string | undefined {
  if (row.connected) return t('slotCompaction.replaceLink')
  if (row.index === defaultIndex) return t('slotCompaction.defaultTarget')
  return undefined
}
</script>
