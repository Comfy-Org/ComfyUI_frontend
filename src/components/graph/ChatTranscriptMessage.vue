<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { ChatMedia } from '@/schemas/chatSchema'
import { api } from '@/scripts/api'
import type { TranscriptMessage } from '@/utils/chatUtil'
import { messageParts } from '@/utils/chatUtil'

const { message } = defineProps<{ message: TranscriptMessage }>()
const emit = defineEmits<{ mediaLoaded: [] }>()
const { t } = useI18n()

function mediaAttributes({ kind, filename, subfolder, type }: ChatMedia) {
  const src = api.apiURL(
    '/view?' + new URLSearchParams({ filename, subfolder, type })
  )
  if (kind === 'image')
    return {
      src,
      alt: t('chat.generatedImage'),
      class: 'my-2 block max-w-full'
    }
  return {
    src,
    controls: true,
    preload: 'metadata',
    class: kind === 'audio' ? 'my-2 block w-full' : 'my-2 block max-w-full'
  }
}
</script>

<template>
  <article
    class="chat-entry mb-4 border-l-2 border-(--color-border-default) pl-3"
  >
    <div class="text-xs text-muted-foreground">
      {{ message.kind === 'user' ? t('chat.you') : t('chat.assistant') }}
    </div>
    <div class="wrap-anywhere whitespace-pre-wrap">
      <template v-for="part in messageParts(message)" :key="part.key">
        <template v-if="'text' in part">{{ part.text }}</template>
        <div v-else class="chat-media">
          <component
            :is="item.kind === 'image' ? 'img' : item.kind"
            v-for="(item, index) in part.items"
            :key="index"
            v-bind="mediaAttributes(item)"
            @load="emit('mediaLoaded')"
            @loadedmetadata="emit('mediaLoaded')"
          />
        </div>
      </template>
    </div>
  </article>
</template>
