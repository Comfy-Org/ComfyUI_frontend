<script setup lang="ts">
import { useTimestamp } from '@vueuse/core'
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type {
  ChatHistoryItem,
  HistoryGroups,
  WorkflowHistoryGroup
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import { formatCompactRelativeTime } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryRow from './ChatHistoryRow.vue'
import ChatHistoryWorkflowGroup from './ChatHistoryWorkflowGroup.vue'

type HistorySection = 'recent' | 'workflows'

type WorkflowSectionEntry =
  | {
      kind: 'single'
      key: string
      isOpen: boolean
      item: ChatHistoryItem
    }
  | {
      kind: 'group'
      key: string
      group: WorkflowHistoryGroup
    }

const {
  groups,
  loadingId = null,
  failedId = null
} = defineProps<{
  groups: HistoryGroups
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

const { t } = useI18n()
const now = useTimestamp({ interval: 60_000 })
const recentHeadingId = useId()
const workflowsHeadingId = useId()
const groupIdPrefix = useId()

const isEmpty = computed(
  () => groups.recent.length === 0 && groups.workflows.length === 0
)

function isCollapsibleGroup(group: WorkflowHistoryGroup): boolean {
  return group.items.length > 1
}

const workflowEntries = computed<WorkflowSectionEntry[]>(() =>
  groups.workflows.map((group) =>
    !isCollapsibleGroup(group) && group.items[0] !== undefined
      ? {
          kind: 'single',
          key: group.key,
          isOpen: group.isOpen,
          item: group.items[0]
        }
      : {
          kind: 'group',
          key: group.key,
          group
        }
  )
)

const expandedOverrides = ref<ReadonlyMap<string, boolean>>(new Map())

function isGroupExpanded(group: WorkflowHistoryGroup): boolean {
  return expandedOverrides.value.get(group.key) ?? group.isOpen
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

const renamingInRecent = computed(
  () =>
    renamingSessionId.value !== null &&
    groups.recent.some(({ session }) => session.id === renamingSessionId.value)
)

const renamingWorkflowGroup = computed(() => {
  const id = renamingSessionId.value
  if (id === null) return undefined
  return groups.workflows.find((group) =>
    group.items.some(({ session }) => session.id === id)
  )
})

const activeRenameSection = computed<HistorySection | null>(() => {
  if (renamingSessionId.value === null) return null
  if (preferredRenameSection.value === 'recent') {
    if (renamingInRecent.value) return 'recent'
    return renamingWorkflowGroup.value ? 'workflows' : null
  }
  if (renamingWorkflowGroup.value) return 'workflows'
  return renamingInRecent.value ? 'recent' : null
})

const renamingWorkflowSessionId = computed(() =>
  activeRenameSection.value === 'workflows' ? renamingSessionId.value : null
)

function isRenaming(section: HistorySection, sessionId: string): boolean {
  return (
    activeRenameSection.value === section &&
    renamingSessionId.value === sessionId
  )
}

watch(
  [
    activeRenameSection,
    () => renamingWorkflowGroup.value?.key ?? null,
    () =>
      renamingWorkflowGroup.value !== undefined &&
      isCollapsibleGroup(renamingWorkflowGroup.value)
  ],
  ([section, groupKey, collapsible]) => {
    if (section === null) {
      if (renamingSessionId.value !== null) renamingSessionId.value = null
      return
    }
    if (section !== 'workflows' || groupKey === null) return
    preferredRenameSection.value = 'workflows'
    const group = renamingWorkflowGroup.value
    if (group && collapsible && !isGroupExpanded(group)) {
      const next = new Map(expandedOverrides.value)
      next.set(groupKey, true)
      expandedOverrides.value = next
    }
  }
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
  renamingSessionId.value = null
}

function commitRename(section: HistorySection, session: ChatSession): void {
  if (!isRenaming(section, session.id)) return
  renamingSessionId.value = null
  const title = renameDraft.value.trim()
  if (title !== '' && title !== session.title.trim())
    emit('rename', session.id, title)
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

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <p
        v-if="isEmpty"
        class="px-2 py-8 text-center text-sm text-muted-foreground"
      >
        {{ t('agent.historyEmpty') }}
      </p>

      <template v-else>
        <section
          v-if="groups.recent.length > 0"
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
          v-if="groups.workflows.length > 0"
          :aria-labelledby="workflowsHeadingId"
        >
          <h3
            :id="workflowsHeadingId"
            class="m-0 px-2 py-1 text-xs font-normal text-muted-foreground"
          >
            {{ t('agent.workflows') }}
          </h3>
          <div class="flex flex-col gap-0.5">
            <template v-for="entry in workflowEntries" :key="entry.key">
              <ChatHistoryRow
                v-if="entry.kind === 'single'"
                v-model:rename-draft="renameDraft"
                :item="entry.item"
                show-workflow-name
                :muted="!entry.isOpen"
                :loading="loadingId === entry.item.session.id"
                :failed="failedId === entry.item.session.id"
                :renaming="isRenaming('workflows', entry.item.session.id)"
                :relative-time="relativeTimeFor(entry.item.session)"
                :focus-input="focusInput"
                @select="emit('select', entry.item.session.id)"
                @delete="emit('delete', entry.item.session.id)"
                @copy-markdown="emit('copyMarkdown', entry.item.session.id)"
                @start-rename="startRename('workflows', entry.item.session)"
                @commit-rename="commitRename('workflows', entry.item.session)"
                @cancel-rename="cancelRename"
                @menu-close-auto-focus="onMenuCloseAutoFocus"
              />
              <ChatHistoryWorkflowGroup
                v-else
                v-model:rename-draft="renameDraft"
                :group="entry.group"
                :expanded="isGroupExpanded(entry.group)"
                :content-id="groupContentId(entry.group.key)"
                :loading-id
                :failed-id
                :renaming-session-id="renamingWorkflowSessionId"
                :relative-time-for="relativeTimeFor"
                :focus-input="focusInput"
                @toggle="toggleGroup(entry.group)"
                @select="emit('select', $event)"
                @delete="emit('delete', $event)"
                @copy-markdown="emit('copyMarkdown', $event)"
                @start-rename="startRename('workflows', $event)"
                @commit-rename="commitRename('workflows', $event)"
                @cancel-rename="cancelRename"
                @menu-close-auto-focus="onMenuCloseAutoFocus"
              />
            </template>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>
