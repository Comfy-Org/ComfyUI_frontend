<template>
  <section
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-agent-start-actions"
  >
    <div class="flex items-center px-2 pb-1">
      <h2 :class="sectionLabelClass">{{ t('blankCanvasAgent.start') }}</h2>
    </div>
    <div class="flex flex-col">
      <BlankCanvasResultRow
        data-testid="blank-canvas-start-templates"
        @select="emit('templates')"
      >
        <template #leading>
          <i class="icon-[lucide--layout-template]" />
        </template>
        <template #title>{{ t('blankCanvasAgent.templates') }}</template>
        <template #subtitle>
          {{ t('blankCanvasAgent.templatesRowHint') }}
        </template>
      </BlankCanvasResultRow>
      <BlankCanvasOpenFile as="row" @open="emit('openFile', $event)" />
      <BlankCanvasResultRow
        data-testid="blank-canvas-start-blank"
        @select="emit('blank')"
      >
        <template #leading>
          <i class="icon-[lucide--square-dashed]" />
        </template>
        <template #title>{{ t('blankCanvasAgent.startFromScratch') }}</template>
        <template #subtitle>
          {{ t('blankCanvasAgent.doubleClickHint') }}
        </template>
      </BlankCanvasResultRow>
      <BlankCanvasResultRow
        data-testid="blank-canvas-start-ask"
        @select="emit('ask')"
      >
        <template #leading>
          <i class="icon-[lucide--astroid]" />
        </template>
        <template #title>{{ t('blankCanvasAgent.askAgentChip') }}</template>
        <template #subtitle>
          {{ t('blankCanvasAgent.askAgentRowHint') }}
        </template>
      </BlankCanvasResultRow>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { useSectionLabelClass } from './sectionLabel'

/** Version B's "Start list" actions: the chips as rows above Recent. */
const emit = defineEmits<{
  templates: []
  openFile: [file: File]
  blank: []
  ask: []
}>()

const { t } = useI18n()
const sectionLabelClass = useSectionLabelClass()
</script>
