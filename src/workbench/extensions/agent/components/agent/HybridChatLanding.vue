<script setup lang="ts">
import { useTimestamp, useTimeout } from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'

import { relativeTime } from '@/components/proto/des1270/chatHistoryMenu'
import type { ChatRowMeta } from '@/components/proto/des1270/chatHistoryMenu'
import type { FollowLanding } from '@/workbench/extensions/agent/composables/agent/useAgentWorkflowChatFollow'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

import ChatTile from './ChatTile.vue'

const LOADING_STATE_DELAY_MS = 120
const SHOWN = 5

const { landing, chats, rowMeta } = defineProps<{
  landing: FollowLanding
  chats?: ChatSession[]
  rowMeta?: (id: string) => ChatRowMeta | undefined
}>()
const emit = defineEmits<{
  select: [id: string]
  archive: [id: string]
  retry: []
  showAll: []
}>()

const { t, locale } = useI18n()
const now = useTimestamp({ interval: 30_000 })
const loadingStateReady = useTimeout(LOADING_STATE_DELAY_MS)
const waitingToShowLoading = computed(
  () => landing.status === 'loading' && !loadingStateReady.value
)

const searching = ref(false)
const query = ref('')
const searchInput = useTemplateRef<InstanceType<typeof Input>>('searchInput')

const allChats = computed(() => chats ?? landing.chats)
const matches = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return allChats.value
  return allChats.value.filter((chat) => {
    const meta = rowMeta?.(chat.id)
    const haystack = [chat.title, ...(meta?.nodeTitles ?? []), meta?.preview]
      .join(' ')
      .toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
})
const shown = computed(() =>
  query.value ? matches.value : matches.value.slice(0, SHOWN)
)
const hasMore = computed(
  () => !query.value && (allChats.value.length > SHOWN || landing.hasMore)
)

async function toggleSearch(): Promise<void> {
  searching.value = !searching.value
  query.value = ''
  if (!searching.value) return
  await nextTick()
  searchInput.value?.focus()
}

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
    :aria-label="
      t('agent.chatTile.heading', { workflowName: landing.workflowName })
    "
    :aria-busy="landing.status === 'loading'"
    class="flex h-full flex-col overflow-y-auto px-2 pt-2 pb-4"
  >
    <div class="flex h-8 shrink-0 items-center gap-2 px-3">
      <h2
        class="m-0 min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground"
      >
        {{
          t('agent.chatTile.heading', { workflowName: landing.workflowName })
        }}
      </h2>
      <Button
        type="button"
        variant="muted-textonly"
        size="icon-sm"
        :tooltip="t('agent.canvas.searchChats')"
        :aria-label="t('agent.canvas.searchChats')"
        :aria-pressed="searching"
        class="size-6"
        @click="toggleSearch"
      >
        <i aria-hidden="true" class="icon-[lucide--search] size-3.5" />
      </Button>
    </div>
    <div v-if="searching" class="shrink-0 px-3 pb-1">
      <Input
        ref="searchInput"
        v-model="query"
        type="search"
        :placeholder="t('agent.canvas.searchChats')"
        :aria-label="t('agent.canvas.searchChats')"
        class="h-8 px-3"
        @keydown.escape="toggleSearch"
      />
    </div>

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
            @archive="emit('archive', chat.id)"
          />
        </li>
      </ul>
      <Button
        v-if="hasMore"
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
