<script setup lang="ts">
import { useTimestamp, useTimeout } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'

import {
  chatMatchesQuery,
  relativeTime
} from '@/components/proto/des1270/chatHistoryMenu'
import type { ChatRowMeta } from '@/components/proto/des1270/chatHistoryMenu'
import CanvasAgentRoster from '@/components/proto/des1270/CanvasAgentRoster.vue'
import { subtasksOf } from '@/workbench/extensions/agent/proto/des1270Orchestra'
import type { FollowLanding } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowChatFollow'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

import ChatTile from './ChatTile.vue'

const LOADING_STATE_DELAY_MS = 120
const SHOWN = 5

const {
  landing,
  chats,
  rowMeta,
  query = ''
} = defineProps<{
  landing: FollowLanding
  chats?: ChatSession[]
  rowMeta?: (id: string) => ChatRowMeta | undefined
  query?: string
}>()
const emit = defineEmits<{
  select: [id: string]
  retry: []
  showAll: []
}>()

const { t, locale } = useI18n()
const now = useTimestamp({ interval: 30_000 })
const loadingStateReady = useTimeout(LOADING_STATE_DELAY_MS)
const waitingToShowLoading = computed(
  () => landing.status === 'loading' && !loadingStateReady.value
)

const allChats = computed(() => chats ?? landing.chats)
const matches = computed(() =>
  allChats.value.filter((chat) =>
    chatMatchesQuery(chat.title, rowMeta?.(chat.id), query)
  )
)
const shown = computed(() =>
  query ? matches.value : matches.value.slice(0, SHOWN)
)
const showAllChats = computed(() => !query)

function nodesOf(meta: ChatRowMeta | undefined) {
  return meta
    ? {
        label: meta.subtitle,
        onWorkflow: meta.onWorkflow,
        nodeList: meta.nodeList
      }
    : undefined
}
</script>

<template>
  <section
    v-if="!waitingToShowLoading"
    data-testid="hybrid-chat-landing"
    :aria-label="t('agent.chatTile.heading')"
    :aria-busy="landing.status === 'loading'"
    class="flex h-full flex-col overflow-y-auto px-2 pt-1 pb-4"
  >
    <div
      v-if="landing.status === 'loading'"
      role="status"
      :aria-label="
        t('agent.workflowChats.loading', { workflowName: landing.workflowName })
      "
      class="flex flex-col gap-1"
    >
      <div
        v-for="row in 3"
        :key="row"
        data-testid="chat-tile-placeholder"
        class="flex flex-col gap-1.5 px-3 py-2"
      >
        <Skeleton class="h-4 w-2/3" />
        <Skeleton class="h-3 w-full" />
      </div>
    </div>
    <div
      v-else-if="landing.status === 'failed'"
      role="alert"
      class="flex items-center gap-2 px-3 py-2 text-xs"
    >
      <span class="min-w-0 flex-1 text-destructive">
        {{
          t('agent.workflowChats.loadFailed', {
            workflowName: landing.workflowName
          })
        }}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        :aria-label="
          t('agent.workflowChats.retry', { workflowName: landing.workflowName })
        "
        @click="emit('retry')"
      >
        {{ t('g.retry') }}
      </Button>
    </div>
    <template v-else>
      <p
        v-if="!shown.length"
        class="m-0 px-3 py-6 text-center text-sm text-muted-foreground"
      >
        {{ t('agent.canvas.noChatsMatch') }}
      </p>
      <ul class="m-0 flex list-none flex-col gap-1 p-0">
        <li v-for="chat in shown" :key="chat.id">
          <ChatTile
            :title="chat.title"
            :time="relativeTime(chat.updatedAt, now, locale, 'narrow')"
            :preview="rowMeta?.(chat.id)?.preview"
            :nodes="nodesOf(rowMeta?.(chat.id))"
            :status="rowMeta?.(chat.id)?.status"
            :loading="landing.openingId === chat.id"
            @select="emit('select', chat.id)"
          />
          <CanvasAgentRoster
            v-if="subtasksOf(chat.id).length"
            :lead-id="chat.id"
            @select="emit('select', $event)"
          />
        </li>
      </ul>
      <Button
        v-if="showAllChats"
        type="button"
        variant="muted-textonly"
        size="sm"
        class="mt-1 self-start px-3"
        @click="emit('showAll')"
      >
        {{ t('agent.workflowChats.allChats') }}
      </Button>
    </template>
  </section>
</template>
