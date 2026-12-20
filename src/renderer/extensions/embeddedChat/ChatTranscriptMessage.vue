<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'
import { api } from '@/scripts/api'

import type { ChatMedia } from './chatSchema'
import type { TranscriptMessage } from './chatTranscript'
import { messageParts } from './chatTranscript'

const { message } = defineProps<{ message: TranscriptMessage }>()
const emit = defineEmits<{ mediaLoaded: [] }>()
const { t } = useI18n()

function mediaAttributes({ kind, filename, subfolder, type }: ChatMedia) {
  const src = api.apiURL(
    '/view?' + new URLSearchParams({ filename, subfolder, type }),
  )
  if (kind === 'image')
    return {
      src,
      alt: t('chat.generatedImage'),
      class: 'my-2 block max-w-full',
    }
  return {
    src,
    controls: true,
    preload: 'metadata',
    class: kind === 'audio' ? 'my-2 block w-full' : 'my-2 block max-w-full',
  }
}
</script>

<template>
  <article
    :class="
      cn(
        'chat-entry mb-4 flex flex-col',
        message.kind === 'user' && 'ml-12 items-end',
      )
    "
  >
    <div class="sr-only">
      {{ message.kind === 'user' ? t('chat.you') : t('chat.assistant') }}
    </div>
    <div
      :class="
        cn(
          'wrap-anywhere whitespace-pre-wrap',
          message.kind === 'user' &&
            'w-fit max-w-full rounded-lg bg-accent px-3 py-2',
        )
      "
    >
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
