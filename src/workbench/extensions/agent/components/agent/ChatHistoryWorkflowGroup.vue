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
  focusInput,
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
      class="group flex w-full justify-start rounded-sm px-2 py-2 text-left text-xs"
      @click="emit('toggle')"
    >
      <span
        class="relative inline-flex size-4 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <i
          class="icon-[comfy--workflow] size-3.5 text-muted-foreground group-hover:opacity-0 group-focus-visible:opacity-0"
        />
        <i
          data-testid="workflow-group-chevron"
          :class="
            cn(
              'absolute size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
              expanded
                ? 'icon-[lucide--chevron-down]'
                : 'icon-[lucide--chevron-right]',
            )
          "
        />
      </span>
      <span class="min-w-0 flex-1 truncate">{{ group.workflowName }}</span>
    </Button>
    <div v-if="expanded" :id="contentId" class="flex flex-col gap-0">
      <ChatHistoryRow
        v-for="item in group.items"
        :key="item.session.id"
        v-model:rename-draft="renameDraft"
        :item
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
