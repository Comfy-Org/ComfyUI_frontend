<template>
  <section
    class="flex w-full flex-col gap-1"
    data-testid="blank-canvas-agent-start-actions"
  >
    <div class="flex flex-col">
      <!-- A small version of version A's Blank canvas tile, so starting from
           scratch stands apart from the other actions. -->
      <BlankCanvasResultRow
        leading-class="border border-dashed border-border bg-transparent"
        data-testid="blank-canvas-start-blank"
        @select="emit('blank')"
      >
        <template #leading>
          <i class="icon-[lucide--plus]" />
        </template>
        <template #title>{{ t('blankCanvasAgent.startFromScratch') }}</template>
        <template #subtitle>
          {{ t('blankCanvasAgent.doubleClickHint') }}
        </template>
      </BlankCanvasResultRow>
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
        v-if="showAsk"
        :active="composing"
        :aria-pressed="composing"
        data-testid="blank-canvas-start-ask"
        @select="emit('ask')"
      >
        <template #leading>
          <i
            :class="
              composing
                ? 'icon-[comfy--astroid-filled]'
                : 'icon-[lucide--astroid]'
            "
          />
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

/** Version B's Start list: the actions as rows between the search bar and Recent. */
const { composing = false, showAsk = true } = defineProps<{
  composing?: boolean
  /** False while the agent panel is open, so there is one agent composer. */
  showAsk?: boolean
}>()

const emit = defineEmits<{
  templates: []
  openFile: [file: File]
  blank: []
  ask: []
}>()

const { t } = useI18n()
</script>
