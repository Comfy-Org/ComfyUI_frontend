<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { cn } from '@comfyorg/tailwind-utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ResolvedTabPrimaryStatus } from '@/platform/workflow/management/components/tabs/workflowTabStatus'
import WorkflowTabStatus from '@/platform/workflow/management/components/tabs/WorkflowTabStatus.vue'
import { isOverflowingMatch } from '@/workbench/extensions/agent/utils/chatHistoryRowOverflow'
import { planChatRow } from '@/workbench/extensions/agent/utils/chatHistoryRowText'
import type {
  ChatSearchField,
  ChatSearchRange,
} from '@/workbench/extensions/agent/utils/chatHistorySearch'

import ChatHistoryHighlight from './ChatHistoryHighlight.vue'
import ChatHistoryRowDetails from './ChatHistoryRowDetails.vue'

const {
  title,
  subtitle,
  status,
  preview,
  date,
  workflowName,
  ranges = {},
  current = false,
  loading = false,
  failed = false,
  soft = false,
} = defineProps<{
  title: string
  subtitle?: string
  status?: ResolvedTabPrimaryStatus
  preview?: string
  date?: string
  workflowName?: string
  ranges?: Partial<Record<ChatSearchField, ChatSearchRange[]>>
  current?: boolean
  loading?: boolean
  failed?: boolean
  soft?: boolean
}>()
const emit = defineEmits<{ select: [] }>()
const { t } = useI18n()
const displayTitle = computed(() => title.trim() || t('agent.untitledChat'))
const errorId = useId()
const detailsId = useId()
const isSearchResult = computed(() => date !== undefined)
const hasSecondaryLine = computed(
  () => Boolean(subtitle) || isSearchResult.value,
)
const describedBy = computed(
  () =>
    [isSearchResult.value ? detailsId : undefined, failed ? errorId : undefined]
      .filter(Boolean)
      .join(' ') || undefined,
)

const plan = computed(() =>
  isSearchResult.value
    ? planChatRow({ title, preview, workflowName, ranges, current })
    : undefined,
)
const titleParts = computed(() =>
  plan.value?.titleParts.length
    ? plan.value.titleParts
    : [{ text: displayTitle.value, highlighted: false }],
)

const titleEl = useTemplateRef<HTMLElement>('titleEl')
const titleClipped = ref(false)

function measureTitleOverflow(): void {
  titleClipped.value = isOverflowingMatch(titleEl.value)
}

useResizeObserver(titleEl, measureTitleOverflow)
watch(
  titleParts,
  () => {
    void nextTick(measureTitleOverflow)
  },
  { immediate: true },
)
</script>

<template>
  <div class="flex min-w-0 flex-1 flex-col">
    <Button
      type="button"
      variant="textonly"
      size="unset"
      :aria-busy="loading"
      :aria-label="displayTitle"
      :aria-describedby="describedBy"
      :disabled="loading"
      :data-history-result="isSearchResult ? '' : undefined"
      :class="
        cn(
          'min-w-0 justify-start gap-2 py-2 text-left text-xs font-normal hover:bg-transparent',
          hasSecondaryLine ? 'items-start' : 'items-center',
          soft ? 'text-foreground/85' : 'text-foreground',
        )
      "
      @click="emit('select')"
    >
      <span
        v-if="loading"
        :class="
          cn(
            'inline-flex size-4 shrink-0 items-center justify-center',
            hasSecondaryLine && 'mt-px',
          )
        "
      >
        <i
          aria-hidden="true"
          class="icon-[lucide--loader-circle] size-3.5 animate-spin text-muted-foreground"
        />
      </span>
      <WorkflowTabStatus
        v-else
        :status
        :reserve-space="true"
        :class="hasSecondaryLine ? 'mt-px' : undefined"
      />
      <span
        v-if="plan && date !== undefined"
        class="flex min-w-0 flex-1 flex-col gap-0.5"
      >
        <span ref="titleEl" class="truncate font-medium text-foreground"
          ><ChatHistoryHighlight :parts="titleParts"
        /></span>
        <ChatHistoryRowDetails
          :id="detailsId"
          :plan
          :date
          :workflow-name
          :current
          :title-clipped
        />
      </span>
      <span v-else class="flex min-w-0 flex-1 flex-col">
        <span class="truncate">{{ displayTitle }}</span>
        <span v-if="subtitle" class="truncate text-xs text-muted-foreground">{{
          subtitle
        }}</span>
      </span>
    </Button>
    <span v-if="loading" role="status" class="sr-only">{{
      t('g.loading')
    }}</span>
    <Message
      v-if="failed"
      :id="errorId"
      severity="error"
      class="mt-1 whitespace-normal"
    >
      {{ t('agent.historyOpenFailed') }}
    </Message>
  </div>
</template>
