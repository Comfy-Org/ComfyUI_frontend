<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type { ComponentPublicInstance } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type { WorkflowHistoryGroup } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryRow from './ChatHistoryRow.vue'

const {
  group,
  expanded,
  contentId,
  loadingId = null,
  failedId = null,
  renamingSessionId = null,
  relativeTimeFor,
  focusInput
} = defineProps<{
  group: WorkflowHistoryGroup
  expanded: boolean
  contentId: string
  loadingId?: string | null
  failedId?: string | null
  renamingSessionId?: string | null
  relativeTimeFor: (session: ChatSession) => string
  focusInput: (el: Element | ComponentPublicInstance | null) => void
}>()

const renameDraft = defineModel<string>('renameDraft', { default: '' })

const emit = defineEmits<{
  toggle: []
  select: [id: string]
  delete: [id: string]
  copyMarkdown: [id: string]
  startRename: [session: ChatSession]
  commitRename: [session: ChatSession]
  cancelRename: []
  menuCloseAutoFocus: [event: Event]
}>()
</script>

<template>
  <div class="flex flex-col gap-0.5">
    <Button
      type="button"
      variant="textonly"
      size="unset"
      :aria-expanded="expanded"
      :aria-controls="contentId"
      :class="
        cn(
          'flex w-full items-center justify-start gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-accent',
          group.isCurrent
            ? 'font-semibold text-foreground'
            : group.isOpen
              ? 'font-medium text-foreground'
              : 'font-normal text-muted-foreground'
        )
      "
      @click="emit('toggle')"
    >
      <span
        class="inline-flex size-4 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <i
          :class="
            cn(
              'icon-[lucide--chevron-down] size-3 text-muted-foreground transition-transform',
              !expanded && '-rotate-90'
            )
          "
        />
      </span>
      <span class="min-w-0 flex-1 truncate">{{ group.workflowName }}</span>
    </Button>
    <div v-if="expanded" :id="contentId" class="flex flex-col gap-0.5">
      <ChatHistoryRow
        v-for="item in group.items"
        :key="item.session.id"
        v-model:rename-draft="renameDraft"
        :item
        :muted="!group.isOpen"
        :loading="loadingId === item.session.id"
        :failed="failedId === item.session.id"
        :renaming="renamingSessionId === item.session.id"
        :relative-time="relativeTimeFor(item.session)"
        :focus-input="focusInput"
        @select="emit('select', item.session.id)"
        @delete="emit('delete', item.session.id)"
        @copy-markdown="emit('copyMarkdown', item.session.id)"
        @start-rename="emit('startRename', item.session)"
        @commit-rename="emit('commitRename', item.session)"
        @cancel-rename="emit('cancelRename')"
        @menu-close-auto-focus="emit('menuCloseAutoFocus', $event)"
      />
    </div>
  </div>
</template>
