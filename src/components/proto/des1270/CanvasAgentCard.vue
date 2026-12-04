<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type {
  CanvasChat,
  ReplyAttachments
} from '@/workbench/extensions/agent/proto/des1270'
import { options } from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentCardComposer from './CanvasAgentCardComposer.vue'

const { chat } = defineProps<{ chat: CanvasChat }>()
const emit = defineEmits<{
  close: []
  openInPanel: []
  reply: [text: string, attachments?: ReplyAttachments]
  stop: []
  collapse: []
}>()

const { t } = useI18n()
const draft = ref('')
const choices = computed(() =>
  chat.status === 'waiting' ? (chat.messages.at(-1)?.choices ?? []) : []
)

const placeholder = computed(() =>
  t(choices.value.length ? 'agent.canvas.orAnswer' : 'agent.canvas.reply')
)

function send(text = draft.value): void {
  if (!text.trim()) return
  emit('reply', text.trim())
  draft.value = ''
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    send()
  } else if (event.key === 'Escape') emit('close')
}
</script>

<template>
  <section
    data-testid="canvas-agent-card"
    :aria-label="chat.title"
    class="pointer-events-auto flex w-99 flex-col gap-3 rounded-xl border border-border bg-background p-3 text-sm text-foreground shadow-lg"
  >
    <header class="flex items-center gap-2">
      <h2 class="m-0 min-w-0 flex-1 truncate text-sm font-medium">
        {{ chat.title }}
      </h2>
      <Button
        v-if="options.threadSurface === 'pills'"
        variant="muted-textonly"
        size="icon-sm"
        :tooltip="t('agent.canvas.collapseChat')"
        :aria-label="t('agent.canvas.collapseChat')"
        @click="emit('collapse')"
      >
        <i aria-hidden="true" class="icon-[lucide--chevron-up]" />
      </Button>
      <Button variant="muted-textonly" size="sm" @click="emit('openInPanel')">
        {{ t('agent.canvas.openInPanel') }}
      </Button>
      <Button
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('agent.canvas.close')"
        @click="emit('close')"
      >
        <i aria-hidden="true" class="icon-[lucide--x]" />
      </Button>
    </header>
    <div
      data-wheel-scroll
      class="flex max-h-72 flex-col gap-3 overflow-y-auto overscroll-contain"
    >
      <template v-for="(message, i) in chat.messages" :key="i">
        <div
          v-if="message.role === 'user'"
          class="flex flex-col items-end gap-1 self-end"
        >
          <ul
            v-if="message.nodeTitles?.length || message.files?.length"
            class="m-0 flex list-none flex-wrap justify-end gap-1 p-0"
          >
            <li
              v-for="title in message.nodeTitles"
              :key="`node:${title}`"
              class="flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground"
            >
              <i aria-hidden="true" class="icon-[comfy--node] size-3" />{{
                title
              }}
            </li>
            <li
              v-for="name in message.files"
              :key="`file:${name}`"
              class="flex items-center gap-1 rounded-md bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground"
            >
              <i aria-hidden="true" class="icon-[lucide--paperclip] size-3" />{{
                name
              }}
            </li>
          </ul>
          <p class="m-0 rounded-lg bg-secondary px-3 py-2">
            {{ message.text }}
          </p>
        </div>
        <p v-else :class="cn('m-0', message.error && 'text-destructive')">
          {{ message.text }}
        </p>
      </template>
      <p
        v-if="chat.status === 'working'"
        role="status"
        class="m-0 flex items-center gap-2 text-muted-foreground"
      >
        <i
          aria-hidden="true"
          class="icon-[lucide--loader-circle] motion-safe:animate-spin"
        />{{ t('agent.canvas.working') }}
      </p>
      <div v-if="choices.length" class="flex flex-col items-start gap-2">
        <Button
          v-for="choice in choices"
          :key="choice"
          variant="secondary"
          size="sm"
          @click="send(choice)"
          >{{ choice }}</Button
        >
      </div>
    </div>
    <CanvasAgentCardComposer
      v-if="options.cardComposer === 'mini'"
      :running="chat.status === 'working'"
      :placeholder
      @send="(text, attachments) => emit('reply', text, attachments)"
      @stop="emit('stop')"
      @close="emit('close')"
    />
    <div
      v-else
      class="flex items-center gap-2 rounded-lg border border-border py-1.5 pr-1.5 pl-3"
    >
      <input
        v-model="draft"
        type="text"
        :aria-label="placeholder"
        :placeholder
        class="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        @keydown="onKeydown"
      />
      <Button
        size="icon"
        variant="inverted"
        :aria-label="t('agent.canvas.send')"
        :disabled="!draft.trim()"
        @click="send()"
      >
        <i aria-hidden="true" class="icon-[lucide--arrow-up]" />
      </Button>
    </div>
  </section>
</template>
