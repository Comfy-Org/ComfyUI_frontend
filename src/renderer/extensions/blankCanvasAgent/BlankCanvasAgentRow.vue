<template>
  <BlankCanvasResultRow
    :active
    :busy="disabled"
    plain
    data-testid="blank-canvas-agent-ask-row"
    @select="emit('ask')"
  >
    <template #leading>
      <i class="icon-[lucide--astroid]" />
    </template>
    <template #title>
      <span class="text-muted-foreground group-data-active/row:text-foreground">
        {{ t('blankCanvasAgent.askTheAgent') }}
      </span>
      “{{ query }}”
    </template>
  </BlankCanvasResultRow>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'

const {
  query,
  active = false,
  disabled = false
} = defineProps<{
  query: string
  active?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ ask: [] }>()

const { t } = useI18n()
</script>
