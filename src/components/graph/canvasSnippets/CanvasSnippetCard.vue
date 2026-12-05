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
const ask = computed(() => reply?.parts.find((part) => part.type === 'askUser'))
const error = computed(() =>
  reply?.parts.find((part) => part.type === 'notice' && part.level === 'error')
)
const chosen = computed(() => {
  const resolution = ask.value?.type === 'askUser' && ask.value.resolution
  if (!resolution || resolution.status !== 'answered' || !ask.value) return ''
  const options = ask.value.type === 'askUser' ? ask.value.options : []
  return options.find((o) => o.id === resolution.selected[0])?.label ?? ''
})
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
let following = true

function onMessagesScroll(): void {
  const el = messages.value
  if (el)
    following = el.scrollTop + el.clientHeight >= el.scrollHeight - FOLLOW_SLACK
}

watch(
  () => [question, text.value, ask.value, error.value, snippet.status],
  async () => {
    await nextTick()
    const el = messages.value
    if (el && following) el.scrollTop = el.scrollHeight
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
    class="pointer-events-auto flex w-80 flex-col gap-2 rounded-xl border border-border bg-background p-3 text-sm text-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in"
  >
    <header class="flex shrink-0 items-center gap-1">
      <h2 class="m-0 min-w-0 flex-1 truncate text-sm font-medium">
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
      class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto"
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

      <div
        v-if="!queued"
        data-testid="canvas-snippet-reply"
        class="flex flex-col gap-2"
      >
        <p
          v-if="!text && reply?.thinking"
          class="m-0 text-muted-foreground motion-safe:animate-pulse"
        >
          {{ t('agent.canvasSnippets.thinking') }}
        </p>
        <p v-if="text" class="m-0 whitespace-pre-line">
          {{ text
          }}<span
            v-if="reply?.streaming && !ask"
            aria-hidden="true"
            class="ml-0.5 inline-block h-3.5 w-1.5 bg-foreground align-middle motion-safe:animate-pulse"
          />
        </p>
        <template v-if="ask?.type === 'askUser'">
          <p class="m-0 font-medium">{{ ask.prompt }}</p>
          <p v-if="chosen" class="m-0 text-muted-foreground">
            {{ t('agent.canvasSnippets.youChose', { choice: chosen }) }}
          </p>
          <div v-else role="group" :aria-label="ask.prompt" class="flex gap-1">
            <Button
              v-for="(option, index) in ask.options"
              :key="option.id"
              :variant="index === 0 ? 'inverted' : 'secondary'"
              size="sm"
              @click="emit('answer', ask.askId, option.id)"
            >
              {{ option.label }}
            </Button>
          </div>
        </template>
        <p
          v-if="error?.type === 'notice'"
          role="alert"
          class="m-0 text-destructive"
        >
          {{ error.text }}
        </p>
      </div>
    </div>

    <Composer
      class="shrink-0"
      compact
      :placeholder="t('agent.canvasSnippets.reply')"
      has-workflow-target
      can-attach
      @send="send"
      @attach-files="attachFiles"
    />
  </section>
</template>
