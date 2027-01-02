<template>
  <div
    :class="
      cn(
        'pointer-events-none absolute inset-x-0 z-40 flex',
        direction === 'output' && 'justify-end',
      )
    "
  >
    <CompactSlotSurface data-testid="compact-slot-drop-palette">
      <div
        v-for="row in rows"
        :key="row.index"
        :class="
          cn(
            'lg-slot flex items-center gap-2 rounded-md px-1',
            direction === 'output' && 'flex-row-reverse',
            row.index === aimedIndex && 'bg-primary/20 ring-1 ring-primary',
          )
        "
        :style="{ height: `${rowHeight}px` }"
      >
        <component
          :is="direction === 'input' ? InputSlot : OutputSlot"
          :class="cn('min-w-0 flex-1', direction === 'output' && 'justify-end')"
          :slot-data="row.slot"
          :index="row.index"
          :node-id="nodeId"
          :node-type="nodeType"
          :connected="row.connected"
          compatible
        />
        <span
          v-if="rowHint(row)"
          class="shrink-0 text-2xs text-muted-foreground"
        >
          {{ rowHint(row) }}
        </span>
      </div>
    </CompactSlotSurface>
  </div>
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

import type { CompactSlotRow } from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'

import CompactSlotSurface from './CompactSlotSurface.vue'
import InputSlot from './InputSlot.vue'
import OutputSlot from './OutputSlot.vue'

const { direction, defaultIndex } = defineProps<{
  direction: SlotDirection
  rows: CompactSlotRow[]
  defaultIndex: number | undefined
  aimedIndex: number | undefined
  rowHeight: number
  nodeId: NodeId
  nodeType: string
}>()

const { t } = useI18n()

function rowHint(row: CompactSlotRow): string | undefined {
  if (row.connected && direction === 'input')
    return t('slotCompaction.replaceLink')
  if (row.index === defaultIndex) return t('slotCompaction.defaultTarget')
  return undefined
}
</script>
