<template>
  <BlankCanvasResultRow
    :active
    :data-testid="`blank-canvas-saved-${row.name}`"
    @select="emit('select')"
  >
    <template #leading>
      <i class="icon-[comfy--workflow]" />
    </template>
    <template #title>{{ row.name }}</template>
    <template #subtitle>{{ editedLabel }}</template>
  </BlankCanvasResultRow>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { recentLabel } from './recentLabel'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

const { row, active = false } = defineProps<{
  row: SavedWorkflowRow
  active?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const editedLabel = computed(() => recentLabel(row))
</script>
