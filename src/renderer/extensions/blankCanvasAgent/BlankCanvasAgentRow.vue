<template>
  <BlankCanvasResultRow
    :active
    :busy="disabled"
    :hint="t('blankCanvasAgent.askAgent')"
    data-testid="blank-canvas-agent-ask-row"
    @select="emit('ask')"
  >
    <template #leading>
      <i class="icon-[lucide--astroid] text-foreground" />
    </template>
    <template #title>
      {{
        afterMatch
          ? t('blankCanvasAgent.notQuiteIt')
          : t('blankCanvasAgent.askTheAgent')
      }}
      <span class="text-muted-foreground">“{{ query }}”</span>
    </template>
  </BlankCanvasResultRow>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'

const {
  query,
  afterMatch = false,
  active = false,
  disabled = false
} = defineProps<{
  query: string
  afterMatch?: boolean
  active?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{ ask: [] }>()

const { t } = useI18n()
</script>
