<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { isOverflowingMatch } from '@/workbench/extensions/agent/utils/chatHistoryRowOverflow'
import type { ChatRowPlan } from '@/workbench/extensions/agent/utils/chatHistoryRowText'
import { resolveActiveMatchLine } from '@/workbench/extensions/agent/utils/chatHistoryRowText'

import ChatHistoryHighlight from './ChatHistoryHighlight.vue'

const {
  plan,
  date,
  workflowName,
  current,
  titleClipped = false,
} = defineProps<{
  id: string
  plan: ChatRowPlan
  date: string
  workflowName?: string
  current: boolean
  titleClipped?: boolean
}>()
const { t } = useI18n()

const detailsRoot = useTemplateRef<HTMLElement>('detailsRoot')
const previewEl = useTemplateRef<HTMLElement>('previewEl')
const metaRow = useTemplateRef<HTMLElement>('metaRow')
const workflowTail = useTemplateRef<HTMLElement>('workflowTail')
const workflowTailClipped = ref(false)
const previewClippedWidth = ref<number | null>(null)

const previewClipped = computed(() => previewClippedWidth.value !== null)

function measurePreview(): void {
  const width = detailsRoot.value?.clientWidth ?? 0
  if (previewClippedWidth.value !== null) {
    if (width > previewClippedWidth.value) {
      previewClippedWidth.value = null
      void nextTick(measurePreview)
    }
    return
  }
  if (isOverflowingMatch(previewEl.value)) previewClippedWidth.value = width
}

function measureOverflow(): void {
  workflowTailClipped.value = isOverflowingMatch(workflowTail.value)
  measurePreview()
}

useResizeObserver(detailsRoot, measureOverflow)
useResizeObserver(metaRow, measureOverflow)
useResizeObserver(workflowTail, measureOverflow)
watch(
  () => [plan, date, current],
  () => {
    previewClippedWidth.value = null
    void nextTick(measureOverflow)
  },
  { immediate: true },
)

const activeMatchLine = computed(() =>
  resolveActiveMatchLine(plan, {
    title: titleClipped,
    workflowName: workflowTailClipped.value,
    preview: previewClipped.value,
  }),
)

const matchLabel = computed(() => {
  const field = activeMatchLine.value?.field
  if (field === 'title') return t('agent.historyMatchTitle')
  if (field === 'workflowName') return t('agent.historyMatchWorkflow')
  return t('agent.historyMatchMessage')
})
</script>

<template>
  <span :id ref="detailsRoot" class="flex min-w-0 flex-col gap-0.5">
    <span
      v-if="activeMatchLine"
      class="line-clamp-2 text-xs wrap-break-word whitespace-normal text-muted-foreground"
    >
      <span class="mr-1">{{ matchLabel }}</span
      ><ChatHistoryHighlight :parts="activeMatchLine.parts" />
    </span>
    <span
      v-else-if="plan.previewParts"
      ref="previewEl"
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
