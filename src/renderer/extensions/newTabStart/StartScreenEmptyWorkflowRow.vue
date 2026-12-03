<template>
  <StartScreenResultRow
    :show-enter="false"
    leading-class="border border-dashed border-border"
    data-testid="new-tab-start-empty-workflow"
    @select="emit('select')"
  >
    <template #leading>
      <i class="icon-[lucide--plus]" />
    </template>
    <template #title>{{ t('newTabStart.startEmptyWorkflow') }}</template>
    <template #subtitle>{{ t('newTabStart.addNodeHint') }}</template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import StartScreenResultRow from './StartScreenResultRow.vue'

const emit = defineEmits<{ select: [] }>()

const { t } = useI18n()
</script>
