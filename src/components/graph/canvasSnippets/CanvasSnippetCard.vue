<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import { registerEscapeOverride } from '@/platform/keybindings/escapeOverride'
import type { CanvasSnippet } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import type { AssistantMessage } from '@/workbench/extensions/agent/services/agent/agentMessageParts'

const { snippet, question, reply } = defineProps<{
  snippet: CanvasSnippet
  question: string
  reply?: AssistantMessage
}>()
const emit = defineEmits<{
  close: []
  openInChat: []
  followUp: [text: string]
  answer: [askId: string, optionId: string]
  remove: []
}>()

const { t } = useI18n()
const draft = ref('')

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
const busy = computed(() => snippet.status === 'working' || queued.value)

function send(): void {
  if (!draft.value.trim() || busy.value) return
  emit('followUp', draft.value.trim())
  draft.value = ''
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    send()
  }
}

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
    class="pointer-events-auto flex w-80 flex-col gap-2 rounded-xl border border-border bg-background p-3 text-sm text-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in"
  >
    <header class="flex items-center gap-1">
      <span
        class="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground"
      >
        <i aria-hidden="true" class="icon-[lucide--box] size-3.5" />
        <span class="truncate">{{ nodesLabel }}</span>
      </span>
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

    <p
      data-testid="canvas-snippet-question"
      :class="
        cn(
          'm-0 self-end rounded-lg bg-secondary px-2.5 py-1.5 text-sm',
          queued && 'text-muted-foreground'
        )
      "
    >
      {{ question }}
    </p>

    <div
      v-if="queued"
      data-testid="canvas-snippet-queued"
      class="flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      <i aria-hidden="true" class="icon-[lucide--clock] size-3.5" />
      <span class="flex-1">{{ t('agent.canvasSnippets.queuedNote') }}</span>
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
      class="flex max-h-60 flex-col gap-2 overflow-y-auto"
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

    <div
      class="flex h-8 items-center gap-2 rounded-lg border border-border pl-2"
    >
      <input
        v-model="draft"
        type="text"
        :aria-label="t('agent.canvasSnippets.reply')"
        :placeholder="t('agent.canvasSnippets.reply')"
        class="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        @keydown="onKeydown"
      />
      <Button
        size="icon-sm"
        variant="inverted"
        :aria-label="t('agent.nodeAsk.send')"
        :disabled="!draft.trim() || busy"
        @click="send"
      >
        <i aria-hidden="true" class="icon-[lucide--arrow-up]" />
      </Button>
    </div>
  </section>
</template>
