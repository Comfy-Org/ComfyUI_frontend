<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import type { useChatNode } from '@/composables/node/useChatNode'
import type { ChatMedia } from '@/schemas/chatSchema'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'
import type { ComponentWidget } from '@/types/domWidget'
import { messageParts } from '@/utils/chatUtil'

const { session, widget } = defineProps<{
  session: ReturnType<typeof useChatNode>
  widget: ComponentWidget<object | string>
}>()
const { t } = useI18n()
const dialogStore = useDialogStore()
const { messages, draft, run, error, status, canSend, send, stop, reset } =
  session
const transcript = useTemplateRef<HTMLElement>('transcript')
const content = useTemplateRef<HTMLElement>('content')
const pinned = ref(true)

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

function filename() {
  return widget.node.widgets?.find(({ name }) => name === 'filename')?.value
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
        { escapeParameter: false }
      )
    },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('chat.reset'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: () => {
        dialogStore.closeDialog(dialog)
        if (widget.node.graph && name === filename()) void reset()
      }
    }
  })
}

function mediaURL({ filename, subfolder, type }: ChatMedia) {
  return api.apiURL(
    '/view?' + new URLSearchParams({ filename, subfolder, type })
  )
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
      ref="transcript"
      class="chat-transcript min-h-0 flex-1 overflow-auto p-3 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
      role="log"
      :aria-label="t('chat.conversation')"
      tabindex="0"
      @scroll.passive="onScroll"
    >
      <div ref="content">
        <article
          v-for="message in messages"
          :key="message.message_id"
          class="chat-entry mb-4 border-l-2 border-(--color-border-default) pl-3"
        >
          <div class="text-xs text-muted-foreground">
            {{ message.kind === 'user' ? t('chat.you') : t('chat.assistant') }}
          </div>
          <div class="wrap-anywhere whitespace-pre-wrap">
            <template v-for="part in messageParts(message)" :key="part.key">
              <template v-if="'text' in part">{{ part.text }}</template>
              <div v-else class="chat-media">
                <template v-for="(item, index) in part.items" :key="index">
                  <img
                    v-if="item.kind === 'image'"
                    :src="mediaURL(item)"
                    :alt="t('chat.generatedImage')"
                    class="my-2 block max-w-full"
                    @load="scrollToBottom"
                  />
                  <audio
                    v-else-if="item.kind === 'audio'"
                    :src="mediaURL(item)"
                    class="my-2 block w-full"
                    controls
                    preload="metadata"
                    @loadedmetadata="scrollToBottom"
                  />
                  <video
                    v-else
                    :src="mediaURL(item)"
                    class="my-2 block max-w-full"
                    controls
                    preload="metadata"
                    @loadedmetadata="scrollToBottom"
                  />
                </template>
              </div>
            </template>
          </div>
        </article>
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
          @click="stop"
        >
          {{ t('chat.stop') }}
        </Button>
        <Button type="submit" :disabled="!canSend">{{ t('chat.send') }}</Button>
      </div>
    </form>
  </section>
</template>
