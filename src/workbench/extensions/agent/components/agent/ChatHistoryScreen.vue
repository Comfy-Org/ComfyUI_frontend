<script setup lang="ts">
import { useTimestamp } from '@vueuse/core'
import { computed, nextTick, ref } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'

import ChatHistorySelectButton from './ChatHistorySelectButton.vue'
import ChatTile from './ChatTile.vue'
import type { ChatRowMeta } from '@/components/proto/des1270/chatHistoryMenu'
import {
  chatMatchesQuery,
  relativeTime
} from '@/components/proto/des1270/chatHistoryMenu'
import { useChatSearch } from '@/workbench/extensions/agent/composables/agent/useChatSearch'
import ChatSearchButton from './ChatSearchButton.vue'
import ChatSearchField from './ChatSearchField.vue'

import type {
  ChatSession,
  HistoryGroups
} from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'

const {
  groups,
  loadingId = null,
  failedId = null,
  rowMeta,
  tiles = false
} = defineProps<{
  groups: HistoryGroups
  loadingId?: string | null
  failedId?: string | null
  /** Extra row details for chats started from the canvas: the node, and the pin status. */
  rowMeta?: (id: string) => ChatRowMeta | undefined
  tiles?: boolean
}>()
const emit = defineEmits<{
  back: []
  select: [id: string]
  delete: [id: string]
  copyMarkdown: [id: string]
  rename: [id: string, title: string]
}>()

const { t, locale } = useI18n()
const now = useTimestamp({ interval: 30_000 })

function tileNodes(id: string) {
  const meta = rowMeta?.(id)
  return meta
    ? {
        label: meta.subtitle,
        onWorkflow: meta.onWorkflow,
        nodeList: meta.nodeList
      }
    : undefined
}

const {
  searching,
  query,
  toggle: toggleSearch,
  close: closeSearch
} = useChatSearch()

const allSections = computed(
  () =>
    [
      ['current', t('agent.historyCurrent'), groups.current],
      ['today', t('agent.historyToday'), groups.today],
      ['yesterday', t('agent.historyYesterday'), groups.yesterday],
      ['earlier', t('agent.historyEarlier'), groups.earlier]
    ] as const
)
const sections = computed(() =>
  allSections.value
    .map(
      ([key, label, items]) =>
        [
          key,
          label,
          items.filter((session) =>
            chatMatchesQuery(session.title, rowMeta?.(session.id), query.value)
          )
        ] as const
    )
    .filter(([, , items]) => items.length > 0)
)

const isEmpty = computed(() =>
  allSections.value.every(([, , items]) => items.length === 0)
)
const noMatches = computed(() => !isEmpty.value && !sections.value.length)

function pick(session: ChatSession): void {
  emit('select', session.id)
}

const MAX_TITLE_LENGTH = 200

const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const selectOnFocus = ref(false)

function startRename(session: ChatSession): void {
  renamingId.value = session.id
  renameDraft.value = session.title
  selectOnFocus.value = true
}

// Runs on every mount of the editor, so a row that regroups mid-rename gets
// focus back; selecting is confined to the fresh open so a remount cannot
// wipe what the user has already typed.
function focusInput(el: Element | ComponentPublicInstance | null): void {
  const input: unknown = el instanceof Element ? el : el?.$el
  if (!(input instanceof HTMLInputElement)) return
  const shouldSelect = selectOnFocus.value
  selectOnFocus.value = false
  // Deferred because the ref fires before the element is in the document and
  // before v-model has written the draft, so focusing here directly would
  // leave the caret at the end instead of selecting the existing title.
  void nextTick(() => {
    // The row can unmount within the tick (rapid regroup, delete); focusing a
    // detached element is a silent no-op in browsers, but bail explicitly
    // instead of relying on that quirk.
    if (!input.isConnected) return
    input.focus()
    if (shouldSelect) input.select()
  })
}

function cancelRename(): void {
  renamingId.value = null
}

function commitRename(session: ChatSession): void {
  // Idempotence guard: commit is reachable from both Enter and blur, so a
  // second call for an already-ended rename must not emit a duplicate.
  if (renamingId.value !== session.id) return
  renamingId.value = null
  const title = renameDraft.value.trim()
  if (title !== '' && title !== session.title.trim())
    emit('rename', session.id, title)
}

// Fence reka-ui's close focus-restore only when a rename was just started
// (@select fires before this event, so renamingId is already set on that
// path); otherwise let Escape/outside-click return focus to the trigger so
// keyboard users keep their place.
function onMenuCloseAutoFocus(event: Event): void {
  if (renamingId.value !== null) event.preventDefault()
}

function onRenameKeydown(session: ChatSession, event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    commitRename(session)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancelRename()
  }
}

function getSessionMenuItems(session: ChatSession): MenuItem[] {
  return [
    {
      label: t('g.rename'),
      icon: 'icon-[lucide--pencil]',
      command: () => startRename(session)
    },
    { separator: true },
    {
      label: t('g.delete'),
      icon: 'icon-[lucide--trash-2]',
      variant: 'destructive',
      command: () => emit('delete', session.id)
    }
  ]
}
</script>

<template>
  <div class="flex h-full flex-col overflow-hidden">
    <div class="flex h-10 shrink-0 items-center gap-1 px-2">
      <Button
        :tooltip="t('agent.backToPreviousChat')"
        tooltip-side="bottom"
        type="button"
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('agent.backToPreviousChat')"
        class="size-6 shrink-0"
        @click="emit('back')"
      >
        <i aria-hidden="true" class="icon-[lucide--chevron-left]" />
      </Button>
      <h2 class="m-0 text-xs font-normal text-muted-foreground">
        {{ t('agent.history') }}
      </h2>
      <div class="ml-auto flex items-center gap-1">
        <slot name="actions" />
        <ChatSearchButton :pressed="searching" @toggle="toggleSearch" />
      </div>
    </div>
    <div v-if="searching" class="shrink-0 px-4 pb-1">
      <ChatSearchField v-model="query" @close="closeSearch" />
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <p
        v-if="isEmpty"
        class="px-2 py-8 text-center text-sm text-muted-foreground"
      >
        {{ t('agent.historyEmpty') }}
      </p>
      <p
        v-else-if="noMatches"
        data-testid="chat-history-no-match"
        class="px-2 py-8 text-center text-sm text-muted-foreground"
      >
        {{ t('agent.canvas.noChatsMatch') }}
      </p>

      <section v-for="[key, label, items] in sections" :key class="mb-3">
        <p class="my-0 px-2 py-1 text-xs text-muted-foreground">
          {{ label }}
        </p>
        <div v-if="tiles" class="flex flex-col gap-1">
          <template v-for="session in items" :key="session.id">
            <div
              v-if="renamingId === session.id"
              class="flex items-center px-3 py-2"
            >
              <Input
                :ref="focusInput"
                v-model="renameDraft"
                type="text"
                :aria-label="t('g.rename')"
                :maxlength="MAX_TITLE_LENGTH"
                class="h-8 flex-1 px-3"
                @keydown="onRenameKeydown(session, $event)"
                @blur="commitRename(session)"
              />
            </div>
            <ChatTile
              v-else
              :title="session.title"
              :time="relativeTime(session.updatedAt, now, locale, 'narrow')"
              :preview="rowMeta?.(session.id)?.preview"
              :nodes="tileNodes(session.id)"
              :status="rowMeta?.(session.id)?.status"
              :loading="loadingId === session.id"
              @select="pick(session)"
            >
              <template #actions>
                <Menu
                  :items="getSessionMenuItems(session)"
                  side="bottom"
                  align="end"
                  :side-offset="4"
                  class="agent-scope"
                  @close-auto-focus="onMenuCloseAutoFocus"
                >
                  <template #trigger>
                    <Button
                      variant="muted-textonly"
                      size="icon-sm"
                      class="size-6"
                      :aria-label="t('agent.chatOptions')"
                      :disabled="loadingId === session.id"
                    >
                      <i
                        aria-hidden="true"
                        class="icon-[lucide--chevron-down]"
                      />
                    </Button>
                  </template>
                </Menu>
              </template>
            </ChatTile>
          </template>
        </div>
        <div
          v-for="session in tiles ? [] : items"
          :key="session.id"
          class="group flex items-center gap-2 rounded-sm px-2 py-1 hover:bg-accent"
        >
          <div
            v-if="renamingId === session.id"
            class="flex min-w-0 flex-1 items-center"
          >
            <i
              aria-hidden="true"
              class="icon-[lucide--circle-check] text-muted-foreground"
            />
            <Input
              :ref="focusInput"
              v-model="renameDraft"
              type="text"
              :aria-label="t('g.rename')"
              :maxlength="MAX_TITLE_LENGTH"
              class="h-6 flex-1 px-2 py-1 text-xs"
              @keydown="onRenameKeydown(session, $event)"
              @blur="commitRename(session)"
            />
          </div>
          <template v-else>
            <ChatHistorySelectButton
              :title="session.title"
              :loading="loadingId === session.id"
              :failed="failedId === session.id"
              :subtitle="rowMeta?.(session.id)?.subtitle"
              :on-workflow="rowMeta?.(session.id)?.onWorkflow"
              :node-list="rowMeta?.(session.id)?.nodeList"
              :status="rowMeta?.(session.id)?.status"
              @select="pick(session)"
            />
            <Button
              :tooltip="t('agent.copyMarkdown')"
              type="button"
              variant="muted-textonly"
              size="icon-sm"
              class="shrink-0"
              :aria-label="t('agent.copyMarkdown')"
              :disabled="loadingId === session.id"
              @click="emit('copyMarkdown', session.id)"
            >
              <i aria-hidden="true" class="icon-[lucide--copy] size-3.5" />
            </Button>
            <Menu
              :items="getSessionMenuItems(session)"
              side="bottom"
              align="end"
              :side-offset="4"
              class="agent-scope"
              @close-auto-focus="onMenuCloseAutoFocus"
            >
              <template #trigger>
                <Button
                  variant="muted-textonly"
                  size="icon-sm"
                  class="size-6 shrink-0"
                  :aria-label="t('agent.chatOptions')"
                  :disabled="loadingId === session.id"
                >
                  <i
                    aria-hidden="true"
                    class="icon-[lucide--chevron-down] size-3"
                  />
                </Button>
              </template>
            </Menu>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>
