<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useTimestamp } from '@vueuse/core'
import { computed, nextTick, ref, useId } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type {
  HistoryGroups,
  WorkflowHistoryGroup
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'
import { formatCompactRelativeTime } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import ChatHistoryRow from './ChatHistoryRow.vue'

type HistorySection = 'recent' | 'workflows'

interface RenamingTarget {
  section: HistorySection
  sessionId: string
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

const renamingTarget = ref<RenamingTarget | null>(null)
const renameDraft = ref('')
const selectOnFocus = ref(false)

function isRenaming(section: HistorySection, sessionId: string): boolean {
  return (
    renamingTarget.value?.section === section &&
    renamingTarget.value.sessionId === sessionId
  )
}

function startRename(section: HistorySection, session: ChatSession): void {
  renamingTarget.value = { section, sessionId: session.id }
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
    input.focus()
    if (shouldSelect) input.select()
  })
}

function cancelRename(): void {
  renamingTarget.value = null
}

function commitRename(section: HistorySection, session: ChatSession): void {
  if (!isRenaming(section, session.id)) return
  renamingTarget.value = null
  const title = renameDraft.value.trim()
  if (title !== '' && title !== session.title.trim())
    emit('rename', session.id, title)
}

function onMenuCloseAutoFocus(event: Event): void {
  if (renamingTarget.value !== null) event.preventDefault()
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
          <div class="flex flex-col">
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
          <div class="space-y-3.5">
            <div v-for="group in groups.workflows" :key="group.key">
              <Button
                type="button"
                variant="textonly"
                size="unset"
                :aria-expanded="isGroupExpanded(group)"
                :aria-controls="groupContentId(group.key)"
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
                @click="toggleGroup(group)"
              >
                <span
                  class="inline-flex size-4 shrink-0 items-center justify-center"
                  aria-hidden="true"
                >
                  <i
                    :class="
                      cn(
                        'icon-[lucide--chevron-down] size-3 text-muted-foreground transition-transform',
                        !isGroupExpanded(group) && '-rotate-90'
                      )
                    "
                  />
                </span>
                <span class="min-w-0 flex-1 truncate">{{
                  group.workflowName
                }}</span>
              </Button>
              <div
                v-if="isGroupExpanded(group)"
                :id="groupContentId(group.key)"
                class="flex flex-col"
              >
                <ChatHistoryRow
                  v-for="item in group.items"
                  :key="item.session.id"
                  v-model:rename-draft="renameDraft"
                  :item
                  :muted="!group.isOpen"
                  :loading="loadingId === item.session.id"
                  :failed="failedId === item.session.id"
                  :renaming="isRenaming('workflows', item.session.id)"
                  :relative-time="relativeTimeFor(item.session)"
                  :focus-input="focusInput"
                  @select="emit('select', item.session.id)"
                  @delete="emit('delete', item.session.id)"
                  @copy-markdown="emit('copyMarkdown', item.session.id)"
                  @start-rename="startRename('workflows', item.session)"
                  @commit-rename="commitRename('workflows', item.session)"
                  @cancel-rename="cancelRename"
                  @menu-close-auto-focus="onMenuCloseAutoFocus"
                />
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>
