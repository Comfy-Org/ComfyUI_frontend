<template>
  <StartScreenResultRow
    plain
    :active
    :busy
    data-testid="new-tab-start-ask-agent-row"
    @hover="emit('hover')"
    @select="emit('select')"
  >
    <template #leading>
      <i class="icon-[lucide--astroid]" />
    </template>
    <template #title>
      <span class="text-muted-foreground group-data-active/row:text-foreground">
        {{ t('newTabStart.askTheAgent') }}
      </span>
      “{{ query }}”
    </template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import StartScreenResultRow from './StartScreenResultRow.vue'

const {
  query,
  active = false,
  busy = false
} = defineProps<{
  query: string
  active?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{ select: []; hover: [] }>()

const { t } = useI18n()
</script>
