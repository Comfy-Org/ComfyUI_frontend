<template>
  <section
    class="flex w-full flex-col"
    data-testid="new-tab-start-from-scratch"
  >
    <div class="flex items-center pr-2 pb-1.5 pl-1.5">
      <h2 :class="SECTION_LABEL">{{ t('newTabStart.startFromScratch') }}</h2>
    </div>
    <StartScreenResultRow
      :class="START_SCREEN_INTERACTIVE"
      :show-enter="false"
      leading-class="border border-dashed border-border"
      data-testid="new-tab-start-empty-workflow"
      @select="emit('select')"
    >
      <template #leading>
        <i class="icon-[lucide--plus]" />
      </template>
      <template #title>{{ t('newTabStart.emptyWorkflow') }}</template>
      <template #subtitle>{{ t('newTabStart.addNodeHint') }}</template>
    </StartScreenResultRow>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import StartScreenResultRow from './StartScreenResultRow.vue'
import { SECTION_LABEL, START_SCREEN_INTERACTIVE } from './startScreenStyles'

const emit = defineEmits<{ select: [] }>()

const { t } = useI18n()
</script>
