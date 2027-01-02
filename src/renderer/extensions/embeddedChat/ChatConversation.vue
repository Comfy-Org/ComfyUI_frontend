<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { useResizeObserver } from '@vueuse/core'
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

import type { ChatController } from './chatSessionStore'
import ChatTranscriptMessage from './ChatTranscriptMessage.vue'

const { session } = defineProps<{
  session: ChatController
}>()
const { t } = useI18n()
const dialogStore = useDialogStore()
const {
  messages,
  draft,
  run,
  error,
  status,
  canSend,
  filename,
  conversationName,
  chatNames,
  nextChatName,
  selectChat,
  createChat,
  refreshFiles,
  send,
  stop,
  reset,
} = session
const transcript = useTemplateRef<HTMLElement>('transcript')
const content = useTemplateRef<HTMLElement>('content')
const pinned = ref(true)

async function newChat() {
  await refreshFiles()
  const name = await useDialogService().prompt({
    title: t('chat.createNew'),
    message: t('chat.conversationName'),
    defaultValue: nextChatName.value,
  })
  if (name !== null) createChat(name)
}

function scrollToBottom() {
  if (pinned.value && transcript.value)
    transcript.value.scrollTop = transcript.value.scrollHeight
}

function onScroll() {
  const el = transcript.value
  if (el) pinned.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  void send()
}

function confirmReset() {
  const name = filename()
  if (typeof name !== 'string' || !name) return
  const dialog = showConfirmDialog({
    headerProps: { title: t('chat.resetTitle') },
    props: {
      promptText: t(
        'chat.resetMessage',
        { filename: name },
        { escapeParameter: false },
      ),
    },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('chat.reset'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: () => {
        dialogStore.closeDialog(dialog)
        if (name === filename()) void reset()
      },
    },
  })
}

watch(messages, async () => {
  await nextTick()
  scrollToBottom()
})
useResizeObserver(content, scrollToBottom)
</script>

<template>
  <section
    class="comfy-chat-node flex size-full min-h-140 flex-col bg-(--color-base-background) text-(--color-base-foreground)"
    :aria-label="t('chat.title')"
    @pointerdown.stop
    @keydown.stop
    @wheel.stop
  >
    <div
      class="flex items-center gap-2 border-b border-(--color-border-default) p-3"
    >
      <Select
        :model-value="conversationName"
        :disabled="run.phase !== 'idle'"
        @update:model-value="
          (name) => typeof name === 'string' && selectChat(name)
        "
        @update:open="(open) => open && refreshFiles()"
      >
        <SelectTrigger
          class="min-w-0 flex-1"
          :aria-label="t('chat.savedChats')"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="name in chatNames" :key="name" :value="name">
            {{ name }}
          </SelectItem>
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="secondary"
        :disabled="run.phase !== 'idle'"
        @click="newChat"
      >
        {{ t('chat.createNew') }}
      </Button>
    </div>
    <div
      ref="transcript"
      class="chat-transcript min-h-0 flex-1 overflow-auto p-3 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
      role="log"
      :aria-label="t('chat.conversation')"
      tabindex="0"
      @scroll.passive="onScroll"
    >
      <div ref="content">
        <ChatTranscriptMessage
          v-for="message in messages"
          :key="message.message_id"
          :message="message"
          @media-loaded="scrollToBottom"
        />
      </div>
    </div>
    <p
      class="chat-status m-0 px-3 py-1 text-xs"
      role="status"
      :aria-live="error ? 'assertive' : 'polite'"
    >
      {{ status }}
    </p>
    <form
      class="border-t border-(--color-border-default) p-3"
      @submit.prevent="send"
    >
      <Textarea
        v-model="draft"
        class="chat-message min-h-18 resize-y"
        :placeholder="t('chat.messagePlaceholder')"
        :aria-label="t('chat.message')"
        @keydown="onKeydown"
      />
      <div class="mt-2 flex items-center gap-2">
        <span class="flex-1 text-xs text-muted-foreground">{{
          t('chat.keyboardHint')
        }}</span>
        <Button
          type="button"
          variant="secondary"
          :disabled="run.phase !== 'idle'"
          @click="confirmReset"
        >
          {{ t('chat.reset') }}
        </Button>
        <Button
          v-if="run.phase === 'turn'"
          type="button"
          variant="secondary"
          :disabled="run.submission === 'pending' || run.stopping"
          @click="stop"
        >
          {{ t('chat.stop') }}
        </Button>
        <Button type="submit" :disabled="!canSend">{{ t('chat.send') }}</Button>
      </div>
    </form>
  </section>
</template>
