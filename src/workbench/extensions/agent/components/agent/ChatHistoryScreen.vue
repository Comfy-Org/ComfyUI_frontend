<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import SearchInput from '@comfyorg/design-system/search-input/SearchInput'
import { useTimestamp } from '@vueuse/core'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import { formatShortMonthDay } from '@/utils/dateTimeUtil'
import { useChatHistorySearch } from '@/workbench/extensions/agent/composables/agent/useChatHistorySearch'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type {
  ChatHistoryItem,
  HistoryGroups,
  WorkflowHistoryGroup,
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import { formatCompactRelativeTime } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryRow from './ChatHistoryRow.vue'
import ChatHistorySearchStatus from './ChatHistorySearchStatus.vue'
import ChatHistoryWorkflowGroup from './ChatHistoryWorkflowGroup.vue'

type HistorySection = 'recent' | 'workflows' | 'results'

const {
  groups,
  workflowNameFor = () => undefined,
  loadingId = null,
  failedId = null,
} = defineProps<{
  groups: HistoryGroups
  workflowNameFor?: (session: { workflowId?: string }) => string | undefined
  loadingId?: string | null
  failedId?: string | null
}>()

const emit = defineEmits<{
  back: []
  select: [id: string]
  delete: [id: string]
  copyMarkdown: [id: string]
  rename: [id: string, title: string]
}>()

const { t, locale } = useI18n()
const now = useTimestamp({ interval: 60_000 })
const recentHeadingId = useId()
const workflowsHeadingId = useId()
const groupIdPrefix = useId()

const allItems = computed<ChatHistoryItem[]>(() => {
  const byId = new Map<string, ChatHistoryItem>()
  for (const group of groups.workflows) {
    for (const item of group.items) byId.set(item.session.id, item)
  }
  for (const item of groups.recent) {
    if (!byId.has(item.session.id)) byId.set(item.session.id, item)
  }
  return [...byId.values()].sort(
    (a, b) => b.session.updatedAt - a.session.updatedAt,
  )
})

const itemsById = computed(
  () => new Map(allItems.value.map((item) => [item.session.id, item])),
)

const currentSessionId = computed(
  () => allItems.value.find((item) => item.isCurrent)?.session.id ?? null,
)

const search = useChatHistorySearch({
  sessions: () => allItems.value.map((item) => item.session),
  currentSessionId: () => currentSessionId.value,
  workflowNameFor: (session) => workflowNameFor(session),
})

const searchRows = computed(() => {
  const results = search.results.value
  if (results === null) return null
  return results.flatMap(({ session, ranges }) => {
    const item = itemsById.value.get(session.id)
    if (!item) return []
    return [
      {
        item,
        searchResult: {
          preview: session.preview,
          date: formatShortMonthDay(session.updatedAt, locale.value),
          workflowName: session.workflowName,
          ranges,
        },
      },
    ]
  })
})

const isEmpty = computed(
  () =>
    !search.isNoResults.value &&
    searchRows.value === null &&
    groups.recent.length === 0 &&
    groups.workflows.length === 0,
)
const showSearchResults = computed(() => (searchRows.value?.length ?? 0) > 0)
const showRecentSection = computed(
  () => searchRows.value === null && groups.recent.length > 0,
)
const showWorkflowsSection = computed(
  () => searchRows.value === null && groups.workflows.length > 0,
)

const searchField =
  useTemplateRef<InstanceType<typeof SearchInput>>('searchField')
const searchContainer = useTemplateRef<HTMLElement>('searchContainer')
const resultsList = useTemplateRef<HTMLElement>('resultsList')

function searchInputElement(): HTMLInputElement | null {
  return searchContainer.value?.querySelector('input') ?? null
}

function focusField(): void {
  searchField.value?.focus()
}

function focusWithinResults(): boolean {
  const active = document.activeElement
  return active !== null && (resultsList.value?.contains(active) ?? false)
}

function focusDroppedToDocument(): boolean {
  const active = document.activeElement
  return active === null || active === document.body
}

function restoreSearchFocus(): void {
  void nextTick(() => {
    if (search.results.value !== null && focusDroppedToDocument()) focusField()
  })
}

function handOffPrintableKey(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const input = searchInputElement()
  const current = search.text.value
  const start = Math.min(
    input?.selectionStart ?? current.length,
    current.length,
  )
  const end = Math.max(
    start,
    Math.min(input?.selectionEnd ?? start, current.length),
  )
  const nextCaret = start + event.key.length
  search.text.value = current.slice(0, start) + event.key + current.slice(end)
  focusField()
  void nextTick(() => {
    if (input && document.activeElement === input)
      input.setSelectionRange(nextCaret, nextCaret)
  })
}

function resultButtons(): HTMLButtonElement[] {
  if (!search.results.value || !resultsList.value) return []
  return Array.from(
    resultsList.value.querySelectorAll<HTMLButtonElement>(
      'button[data-history-result]',
    ),
  ).filter((button) => !button.disabled)
}

function escapeSearch(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  if (search.onEscape() === 'leaveHistory') emit('back')
  else focusField()
}

function onFieldKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape') escapeSearch(event)
  else if (event.key === 'ArrowDown') {
    const [first] = resultButtons()
    if (!first) return
    event.preventDefault()
    event.stopPropagation()
    first.focus()
  }
}

function isPlainCharacterKey(event: KeyboardEvent): boolean {
  return (
    event.key.length === 1 &&
    event.key !== ' ' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  )
}

function isResultButton(
  target: EventTarget | null,
): target is HTMLButtonElement {
  return (
    target instanceof HTMLButtonElement &&
    target.hasAttribute('data-history-result')
  )
}

function stepResultFocus(event: KeyboardEvent, from: HTMLButtonElement): void {
  event.preventDefault()
  const buttons = resultButtons()
  const next = buttons.indexOf(from) + (event.key === 'ArrowDown' ? 1 : -1)
  if (next < 0) focusField()
  else buttons[Math.min(next, buttons.length - 1)]?.focus()
}

function onResultsKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.defaultPrevented || !search.results.value)
    return
  if (event.key === 'Escape') {
    escapeSearch(event)
    return
  }
  const target = event.target
  if (!isResultButton(target)) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    stepResultFocus(event, target)
  else if (isPlainCharacterKey(event)) handOffPrintableKey(event)
}

watch(
  searchRows,
  (nextRows) => {
    if (nextRows !== null && focusWithinResults()) restoreSearchFocus()
  },
  { flush: 'pre' },
)

const expandedOverrides = ref<ReadonlyMap<string, boolean>>(new Map())

function isGroupExpanded(group: WorkflowHistoryGroup): boolean {
  return expandedOverrides.value.get(group.key) ?? true
}

function toggleGroup(group: WorkflowHistoryGroup): void {
  const next = new Map(expandedOverrides.value)
  next.set(group.key, !isGroupExpanded(group))
  expandedOverrides.value = next
}

function groupContentId(key: string): string {
  return `${groupIdPrefix}-${key}`
}

function relativeTimeFor(session: ChatSession): string {
  return formatCompactRelativeTime(session.updatedAt, now.value, t)
}

const renamingSessionId = ref<string | null>(null)
const preferredRenameSection = ref<HistorySection>('recent')
const renameDraft = ref('')
const selectOnFocus = ref(false)

const renamingInResults = computed(
  () =>
    renamingSessionId.value !== null &&
    (searchRows.value?.some(
      ({ item }) => item.session.id === renamingSessionId.value,
    ) ??
      false),
)

const renamingInRecent = computed(
  () =>
    renamingSessionId.value !== null &&
    groups.recent.some(({ session }) => session.id === renamingSessionId.value),
)

const renamingWorkflowGroup = computed(() => {
  const id = renamingSessionId.value
  if (id === null) return undefined
  return groups.workflows.find((group) =>
    group.items.some(({ session }) => session.id === id),
  )
})

const activeRenameSection = computed<HistorySection | null>(() => {
  if (renamingSessionId.value === null) return null
  if (searchRows.value !== null)
    return renamingInResults.value ? 'results' : null
  if (preferredRenameSection.value === 'recent') {
    if (renamingInRecent.value) return 'recent'
    return renamingWorkflowGroup.value ? 'workflows' : null
  }
  if (renamingWorkflowGroup.value) return 'workflows'
  return renamingInRecent.value ? 'recent' : null
})

const renamingWorkflowSessionId = computed(() =>
  activeRenameSection.value === 'workflows' ? renamingSessionId.value : null,
)

function isRenaming(section: HistorySection, sessionId: string): boolean {
  return (
    activeRenameSection.value === section &&
    renamingSessionId.value === sessionId
  )
}

watch(
  [activeRenameSection, () => renamingWorkflowGroup.value?.key ?? null],
  ([section, groupKey]) => {
    if (section === null) {
      if (renamingSessionId.value !== null) renamingSessionId.value = null
      return
    }
    if (section !== 'workflows' || groupKey === null) return
    preferredRenameSection.value = 'workflows'
    const group = renamingWorkflowGroup.value
    if (group && !isGroupExpanded(group)) {
      const next = new Map(expandedOverrides.value)
      next.set(groupKey, true)
      expandedOverrides.value = next
    }
  },
)

function startRename(section: HistorySection, session: ChatSession): void {
  preferredRenameSection.value = section
  renamingSessionId.value = session.id
  renameDraft.value = session.title
  selectOnFocus.value = true
}

function focusInput(el: Element | ComponentPublicInstance | null): void {
  const input: unknown = el instanceof Element ? el : el?.$el
  if (!(input instanceof HTMLInputElement)) return
  const shouldSelect = selectOnFocus.value
  selectOnFocus.value = false
  void nextTick(() => {
    if (!input.isConnected) return
    if (document.activeElement === input && !shouldSelect) return
    input.focus()
    if (shouldSelect) input.select()
    else input.setSelectionRange(input.value.length, input.value.length)
  })
}

function cancelRename(): void {
  const restore = activeRenameSection.value === 'results'
  renamingSessionId.value = null
  if (restore) restoreSearchFocus()
}

function commitRename(section: HistorySection, session: ChatSession): void {
  if (!isRenaming(section, session.id)) return
  const restore = section === 'results' && focusWithinResults()
  renamingSessionId.value = null
  const title = renameDraft.value.trim()
  if (title !== '' && title !== session.title.trim())
    emit('rename', session.id, title)
  if (restore) restoreSearchFocus()
}

function onMenuCloseAutoFocus(event: Event): void {
  if (renamingSessionId.value !== null) event.preventDefault()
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
    </div>

    <div ref="searchContainer" class="shrink-0 px-2 pb-1">
      <SearchInput
        ref="searchField"
        v-model="search.text.value"
        :placeholder="t('agent.historySearchPlaceholder')"
        :accessible-label="t('agent.historySearchLabel')"
        :clear-label="t('agent.historySearchClear')"
        size="md"
        @keydown.capture="onFieldKeydown"
      />
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <ChatHistorySearchStatus
        :query="search.text.value.trim()"
        :count="search.results.value?.length"
      />
      <p
        v-if="isEmpty"
        class="px-2 py-8 text-center text-sm text-muted-foreground"
      >
        {{ t('agent.historyEmpty') }}
      </p>

      <section
        v-if="showSearchResults"
        ref="resultsList"
        role="list"
        :aria-label="t('agent.historyResultsLabel')"
        class="flex flex-col gap-0.5"
        @keydown="onResultsKeydown"
      >
        <ChatHistoryRow
          v-for="{ item, searchResult } in searchRows"
          :key="item.session.id"
          v-model:rename-draft="renameDraft"
          role="listitem"
          :item
          :search-result
          :loading="loadingId === item.session.id"
          :failed="failedId === item.session.id"
          :renaming="isRenaming('results', item.session.id)"
          :focus-input="focusInput"
          @select="emit('select', item.session.id)"
          @delete="emit('delete', item.session.id)"
          @copy-markdown="emit('copyMarkdown', item.session.id)"
          @start-rename="startRename('results', item.session)"
          @commit-rename="commitRename('results', item.session)"
          @cancel-rename="cancelRename"
          @menu-close-auto-focus="onMenuCloseAutoFocus"
        />
      </section>

      <section
        v-if="showRecentSection"
        :aria-labelledby="recentHeadingId"
        class="mb-4"
      >
        <h3
          :id="recentHeadingId"
          class="m-0 px-2 py-1 text-xs font-normal text-muted-foreground"
        >
          {{ t('agent.historyRecent') }}
        </h3>
        <div class="flex flex-col gap-0.5">
          <ChatHistoryRow
            v-for="item in groups.recent"
            :key="item.session.id"
            v-model:rename-draft="renameDraft"
            :item
            show-workflow-name
            :loading="loadingId === item.session.id"
            :failed="failedId === item.session.id"
            :renaming="isRenaming('recent', item.session.id)"
            :relative-time="relativeTimeFor(item.session)"
            :focus-input="focusInput"
            @select="emit('select', item.session.id)"
            @delete="emit('delete', item.session.id)"
            @copy-markdown="emit('copyMarkdown', item.session.id)"
            @start-rename="startRename('recent', item.session)"
            @commit-rename="commitRename('recent', item.session)"
            @cancel-rename="cancelRename"
            @menu-close-auto-focus="onMenuCloseAutoFocus"
          />
        </div>
      </section>

      <section
        v-if="showWorkflowsSection"
        :aria-labelledby="workflowsHeadingId"
      >
        <h3
          :id="workflowsHeadingId"
          class="m-0 px-2 py-1 text-xs font-normal text-muted-foreground"
        >
          {{ t('agent.workflows') }}
        </h3>
        <div class="space-y-2">
          <ChatHistoryWorkflowGroup
            v-for="group in groups.workflows"
            :key="group.key"
            v-model:rename-draft="renameDraft"
            :group
            :expanded="isGroupExpanded(group)"
            :content-id="groupContentId(group.key)"
            :loading-id
            :failed-id
            :renaming-session-id="renamingWorkflowSessionId"
            :relative-time-for="relativeTimeFor"
            :focus-input="focusInput"
            @toggle="toggleGroup(group)"
            @select="emit('select', $event)"
            @delete="emit('delete', $event)"
            @copy-markdown="emit('copyMarkdown', $event)"
            @start-rename="startRename('workflows', $event)"
            @commit-rename="commitRename('workflows', $event)"
            @cancel-rename="cancelRename"
            @menu-close-auto-focus="onMenuCloseAutoFocus"
          />
        </div>
      </section>
    </div>
  </div>
</template>
