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
import { useI18n } from 'vue-i18n'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { formatEditedAgo } from './recentWorkflows'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'

const { row, active = false } = defineProps<{
  row: SavedWorkflowRow
  active?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const { t, locale } = useI18n()

const editedLabel = computed(() =>
  t('blankCanvasAgent.editedAgo', {
    time: formatEditedAgo(row.editedAt, {
      now: Date.now(),
      justNow: t('blankCanvasAgent.justNow'),
      locale: locale.value
    })
  })
)
</script>
