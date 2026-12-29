<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkflowTabStatus from '@/platform/workflow/management/components/tabs/WorkflowTabStatus.vue'
import type { ChatHistoryItem } from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import type {
  ChatSearchField,
  ChatSearchRange,
} from '@/workbench/extensions/agent/utils/chatHistorySearch'

import ChatHistorySelectButton from './ChatHistorySelectButton.vue'

interface ChatHistoryRowSearchResult {
  preview?: string
  date: string
  workflowName?: string
  ranges: Partial<Record<ChatSearchField, ChatSearchRange[]>>
}

const MAX_TITLE_LENGTH = 200

const {
  item,
  showWorkflowName = false,
  searchResult,
  loading = false,
  failed = false,
  renaming = false,
  relativeTime = '',
  focusInput,
} = defineProps<{
  item: ChatHistoryItem
  showWorkflowName?: boolean
  searchResult?: ChatHistoryRowSearchResult
  loading?: boolean
  failed?: boolean
  renaming?: boolean
  relativeTime?: string
  focusInput: (el: Element | ComponentPublicInstance | null) => void
}>()

const renameDraft = defineModel<string>('renameDraft', { default: '' })

const emit = defineEmits<{
  select: []
  delete: []
  copyMarkdown: []
  startRename: []
  commitRename: []
  cancelRename: []
  menuCloseAutoFocus: [event: Event]
}>()

const { t } = useI18n()
const menuOpen = ref(false)

const menuItems = computed<MenuItem[]>(() => [
  {
    label: t('g.rename'),
    icon: 'icon-[lucide--pencil]',
    command: () => emit('startRename'),
  },
  { separator: true },
  {
    label: t('g.delete'),
    icon: 'icon-[lucide--trash-2]',
    variant: 'destructive',
    command: () => emit('delete'),
  },
])

const isMultiLineRow = computed(
  () => showWorkflowName || searchResult !== undefined,
)
const buttonSubtitle = computed(() =>
  showWorkflowName && searchResult === undefined
    ? item.workflowName
    : undefined,
)
const isSoftTitle = computed(
  () => !showWorkflowName && searchResult === undefined,
)
const rowAlignClass = computed(() => {
  if (renaming) return 'items-center py-1'
  return isMultiLineRow.value ? 'items-start' : 'items-center'
})
const highlightCurrent = computed(() => item.isCurrent && !renaming)

function onRenameKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('commitRename')
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancelRename')
  }
}

function onRenameBlur(event: FocusEvent): void {
  if (event.target instanceof HTMLElement && !event.target.isConnected) return
  emit('commitRename')
}
</script>

<template>
  <div
    :class="
      cn(
        'group relative flex min-h-8 min-w-0 gap-2 rounded-sm px-2 hover:bg-accent',
        rowAlignClass,
        highlightCurrent && 'bg-foreground/7 hover:bg-foreground/11',
      )
    "
  >
    <div v-if="renaming" class="flex min-w-0 flex-1 items-center gap-2">
      <WorkflowTabStatus :status="item.status" :reserve-space="true" />
      <Input
        :ref="focusInput"
        v-model="renameDraft"
        type="text"
        :aria-label="t('g.rename')"
        :maxlength="MAX_TITLE_LENGTH"
        class="h-6 flex-1 px-2 py-1 text-xs"
        @keydown="onRenameKeydown"
        @blur="onRenameBlur"
      />
    </div>
    <template v-else>
      <ChatHistorySelectButton
        :title="item.session.title"
        :subtitle="buttonSubtitle"
        :preview="searchResult?.preview"
        :date="searchResult?.date"
        :workflow-name="searchResult?.workflowName"
        :ranges="searchResult?.ranges"
        :current="item.isCurrent"
        :status="item.status"
        :loading
        :failed
        :soft="isSoftTitle"
        :class="
          cn(
            'group-focus-within:pr-13 group-hover:pr-13 pointer-coarse:pr-13',
            menuOpen && 'pr-13',
          )
        "
        @select="emit('select')"
      />
      <span
        v-if="relativeTime"
        :class="
          cn(
            'shrink-0 text-xs text-muted-foreground tabular-nums group-focus-within:hidden group-hover:hidden pointer-coarse:hidden',
            showWorkflowName && 'pt-2',
            menuOpen && 'hidden',
          )
        "
      >
        {{ relativeTime }}
      </span>
      <div
        :class="
          cn(
            'absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100',
            menuOpen && 'opacity-100',
          )
        "
      >
        <Button
          :tooltip="t('agent.copyMarkdown')"
          type="button"
          variant="muted-textonly"
          size="icon-sm"
          class="size-6 shrink-0"
          :aria-label="t('agent.copyMarkdown')"
          :disabled="loading"
          @click="emit('copyMarkdown')"
        >
          <i aria-hidden="true" class="icon-[lucide--copy] size-3.5" />
        </Button>
        <Menu
          v-model:open="menuOpen"
          :items="menuItems"
          side="bottom"
          align="end"
          :side-offset="4"
          class="agent-scope"
          @close-auto-focus="emit('menuCloseAutoFocus', $event)"
        >
          <template #trigger>
            <Button
              variant="muted-textonly"
              size="icon-sm"
              class="size-6 shrink-0"
              :aria-label="t('agent.chatOptions')"
              :disabled="loading"
            >
              <i
                aria-hidden="true"
                class="icon-[lucide--chevron-down] size-3"
              />
            </Button>
          </template>
        </Menu>
      </div>
    </template>
  </div>
</template>
