<template>
  <StartScreenResultRow
    :active
    :data-testid="`new-tab-start-recent-${row.name}`"
    leading-class="bg-secondary group-hover/row:bg-foreground/10 group-data-active/row:bg-foreground/10"
    @hover="emit('hover')"
    @select="emit('select')"
  >
    <template #leading>
      <i class="icon-[comfy--workflow]" />
    </template>
    <template #title>{{ row.name }}</template>
    <template #subtitle>{{ recentLabel(row) }}</template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import StartScreenResultRow from './StartScreenResultRow.vue'
import { recentLabel } from './recentLabel'
import type { RecentRow } from './search/useRecentWorkflows'

const { row, active = false } = defineProps<{
  row: RecentRow
  active?: boolean
}>()

const emit = defineEmits<{ select: []; hover: [] }>()
</script>
