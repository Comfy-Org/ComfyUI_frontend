<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ChatRowPlan } from '@/workbench/extensions/agent/utils/chatHistoryRowText'

import ChatHistoryHighlight from './ChatHistoryHighlight.vue'

const { plan, date, workflowName, current } = defineProps<{
  id: string
  plan: ChatRowPlan
  date: string
  workflowName?: string
  current: boolean
}>()
const { t } = useI18n()

const metaRow = useTemplateRef<HTMLElement>('metaRow')
const workflowTail = useTemplateRef<HTMLElement>('workflowTail')
const workflowTailClipped = ref(false)

function measureWorkflowTail(): void {
  const el = workflowTail.value
  workflowTailClipped.value = el !== null && el.scrollWidth > el.clientWidth
}

useResizeObserver(metaRow, measureWorkflowTail)
useResizeObserver(workflowTail, measureWorkflowTail)
watch(
  () => [plan.workflowParts, date, current],
  () => {
    void nextTick(measureWorkflowTail)
  },
  { immediate: true },
)

const activeMatchLine = computed(
  () =>
    plan.matchLine ??
    (workflowTailClipped.value ? plan.workflowMatchLine : undefined),
)

const matchLabel = computed(() => {
  const field = activeMatchLine.value?.field
  if (field === 'title') return t('agent.historyMatchTitle')
  if (field === 'workflowName') return t('agent.historyMatchWorkflow')
  return t('agent.historyMatchMessage')
})
</script>

<template>
  <span :id class="flex min-w-0 flex-col gap-0.5">
    <span
      v-if="activeMatchLine"
      class="line-clamp-2 text-xs wrap-break-word whitespace-normal text-muted-foreground"
    >
      <span class="mr-1">{{ matchLabel }}</span
      ><ChatHistoryHighlight :parts="activeMatchLine.parts" />
    </span>
    <span
      v-else-if="plan.previewParts"
      class="truncate text-xs text-muted-foreground"
      ><ChatHistoryHighlight :parts="plan.previewParts"
    /></span>
    <span
      ref="metaRow"
      class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
    >
      <span class="shrink-0">{{ date }}</span>
      <span v-if="current" class="shrink-0 rounded-sm bg-muted px-1">{{
        t('agent.historyCurrentChat')
      }}</span>
      <span
        v-if="plan.workflowParts"
        ref="workflowTail"
        :title="workflowName"
        aria-hidden="true"
        class="ml-auto min-w-0 truncate"
        ><ChatHistoryHighlight :parts="plan.workflowParts"
      /></span>
      <span v-if="workflowName" class="sr-only">{{ workflowName }}</span>
    </span>
  </span>
</template>
