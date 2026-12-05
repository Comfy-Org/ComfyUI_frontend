<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  provide,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { registerEscapeOverride } from '@/platform/keybindings/escapeOverride'
import type { CanvasSnippet } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import Composer from '@/workbench/extensions/agent/components/agent/Composer.vue'
import AgentMessage from '@/workbench/extensions/agent/components/agent/message/AgentMessage.vue'
import UserMessage from '@/workbench/extensions/agent/components/agent/message/UserMessage.vue'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import {
  composerStoreKey,
  useCanvasSnippetComposerStore
} from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'

const {
  snippet,
  question,
  reply,
  maxHeight,
  editDraft = ''
} = defineProps<{
  snippet: CanvasSnippet
  question: string
  reply?: AssistantMessage
  maxHeight?: number
  editDraft?: string
}>()
const emit = defineEmits<{
  close: []
  openInChat: []
  followUp: [text: string, attachments: ComposerAttachment[]]
  answer: [askId: string, optionId: string]
  remove: []
  edit: []
  editDraftTaken: []
}>()

const { t } = useI18n()
provide(composerStoreKey, useCanvasSnippetComposerStore)
const draft = useCanvasSnippetComposerStore()
watch(
  () => editDraft,
  (text) => {
    if (!text) return
    draft.setText(text)
    emit('editDraftTaken')
  },
  { immediate: true }
)

const nodesLabel = computed(() =>
  snippet.nodeTitles.length > 1
    ? `${snippet.nodeTitles[0]} +${snippet.nodeTitles.length - 1}`
    : (snippet.nodeTitles[0] ?? '')
)
const text = computed(() =>
  (reply?.parts ?? [])
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n\n')
)
const queued = computed(() => snippet.status === 'queued')

function send(text: string, attachments: ComposerAttachment[]): void {
  if (!text.trim() && !attachments.length) return
  emit('followUp', text.trim(), [...attachments])
  draft.clearDraft()
}

function attachFiles(files: File[]): void {
  for (const file of files)
    draft.addAttachment({
      id: crypto.randomUUID(),
      name: file.name,
      ref: file.name,
      previewUrl: URL.createObjectURL(file)
    })
}

const messages = useTemplateRef<HTMLElement>('messages')
const FOLLOW_SLACK = 8
const QUESTION_OFFSET = 48
let following = true

function onMessagesScroll(): void {
  const el = messages.value
  if (el)
    following = el.scrollTop + el.clientHeight >= el.scrollHeight - FOLLOW_SLACK
}

watch(
  () => [question, text.value, reply?.parts.length, snippet.status],
  async () => {
    await nextTick()
    const el = messages.value
    if (!el) return
    const question =
      snippet.status === 'needsYou'
        ? el.querySelector('[role="radiogroup"], [role="group"]')
        : null
    if (question)
      el.scrollTop +=
        question.getBoundingClientRect().top -
        el.getBoundingClientRect().top -
        QUESTION_OFFSET
    else if (following) el.scrollTop = el.scrollHeight
  },
  { immediate: true }
)

let unregisterEscape: (() => void) | undefined
onMounted(() => {
  unregisterEscape = registerEscapeOverride((event) => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented)
      return false
    event.preventDefault()
    emit('close')
    return true
  })
})
onUnmounted(() => unregisterEscape?.())
</script>

<template>
  <section
    data-testid="canvas-snippet-card"
    :aria-label="t('agent.canvasSnippets.snippet', { nodes: nodesLabel })"
    :style="maxHeight ? { maxHeight: `${maxHeight}px` } : undefined"
    class="pointer-events-auto flex w-93 flex-col floating-panel text-sm text-foreground"
  >
    <header class="flex shrink-0 items-center gap-1 pl-2">
      <h2
        class="m-0 min-w-0 flex-1 truncate text-xs font-normal text-muted-foreground"
      >
        {{ nodesLabel }}
      </h2>
      <Button variant="muted-textonly" size="sm" @click="emit('openInChat')">
        {{ t('agent.canvasSnippets.openInChat') }}
      </Button>
      <Button
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('g.close')"
        @click="emit('close')"
      >
        <i aria-hidden="true" class="icon-[lucide--x]" />
      </Button>
    </header>

    <div
      ref="messages"
      data-testid="canvas-snippet-messages"
      class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2"
      @scroll="onMessagesScroll"
    >
      <UserMessage
        v-if="!snippet.editing"
        data-testid="canvas-snippet-question"
        :text="question"
        :tags="snippet.nodeTitles"
        :class="cn('shrink-0 pl-8', queued && 'opacity-70')"
      />

      <div
        v-if="queued && !snippet.editing"
        data-testid="canvas-snippet-queued"
        class="flex items-center gap-1.5 text-xs text-muted-foreground"
      >
        <i aria-hidden="true" class="icon-[lucide--ellipsis] size-3.5" />
        <span class="flex-1">{{ t('agent.canvasSnippets.queuedNote') }}</span>
        <Button
          type="button"
          variant="muted-textonly"
          size="icon-sm"
          :tooltip="t('agent.queue.edit')"
          :aria-label="t('agent.queue.edit')"
          @click="emit('edit')"
        >
          <i aria-hidden="true" class="icon-[lucide--pencil] size-3.5" />
        </Button>
        <Button
          type="button"
          variant="muted-textonly"
          size="icon-sm"
          :tooltip="t('agent.queue.delete')"
          :aria-label="t('agent.queue.delete')"
          @click="emit('remove')"
        >
          <i aria-hidden="true" class="icon-[lucide--trash-2] size-3.5" />
        </Button>
      </div>

      <AgentMessage
        v-if="!queued && reply"
        data-testid="canvas-snippet-reply"
        :message="reply"
        @answer-ask="
          (askId, answer) => emit('answer', askId, answer.selected[0])
        "
      />
    </div>

    <Composer
      class="shrink-0 border-t border-border pt-1"
      compact
      :placeholder="t('agent.canvasSnippets.reply')"
      has-workflow-target
      can-attach
      @send="send"
      @attach-files="attachFiles"
    />
  </section>
</template>
