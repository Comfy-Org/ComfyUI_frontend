<template>
  <section
    ref="panel"
    :aria-label="copy.assistant"
    class="flex h-full min-h-0 flex-col bg-background text-foreground"
  >
    <header class="flex h-12 shrink-0 items-center gap-2 px-4">
      <i class="icon-[comfy--claude]" aria-hidden="true" />
      <h1 class="m-0 text-sm font-medium">{{ copy.assistant }}</h1>
      <span class="ml-auto text-xs text-muted-foreground">
        {{ connected ? copy.connected : copy.connecting }}
      </span>
    </header>

    <div ref="scroller" class="scrollbar-custom min-h-0 flex-1 px-4 pt-2 pb-6">
      <div
        ref="messages"
        aria-live="polite"
        class="flex min-h-full flex-col gap-4"
      >
        <p
          v-if="story.entries.value.length === 0"
          class="m-auto max-w-64 text-center text-sm text-muted-foreground"
        >
          {{ copy.empty }}
        </p>
        <ChatMessage
          v-for="entry in story.entries.value"
          :key="entry.id"
          :entry
          @open-node="emit('openNode', $event)"
        />
        <div
          v-if="story.isThinking.value"
          class="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <i
            class="icon-[lucide--loader-circle] animate-spin"
            aria-hidden="true"
          />
          {{ copy.thinking }}
        </div>
      </div>
    </div>

    <footer class="flex shrink-0 flex-col gap-2 px-4 pb-4">
      <div v-if="story.replies.value.length" class="flex flex-wrap gap-2">
        <Button
          v-for="option in story.replies.value"
          :key="option.say"
          variant="outline"
          size="md"
          class="px-3"
          @click="story.reply(option)"
        >
          {{ option.say }}
        </Button>
      </div>
      <ApprovalPrompt
        v-if="story.isAskingToEdit.value"
        :workflow="story.scenario.value.workflow"
        :takes-focus="canTakeFocus()"
        @answer="answer"
      />
      <form class="relative" @submit.prevent="send">
        <Textarea
          v-model="draft"
          :aria-label="copy.message"
          :placeholder="copy.message"
          class="min-h-20 resize-none rounded-xl pr-12"
          @keydown.enter.exact.prevent="send"
        />
        <Button
          type="submit"
          variant="inverted"
          size="icon"
          class="absolute right-2 bottom-2"
          :aria-label="copy.send"
          :disabled="!draft.trim()"
        >
          <i class="icon-[lucide--arrow-up]" aria-hidden="true" />
        </Button>
      </form>
    </footer>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { useResizeObserver } from '@vueuse/core'
import { ref, useTemplateRef } from 'vue'

import type { ApprovalAnswer, NodeRef } from '@/prototypes/des1417/story/types'
import type { StoryRunner } from '@/prototypes/des1417/story/useStoryRunner'

import ApprovalPrompt from './ApprovalPrompt.vue'
import ChatMessage from './ChatMessage.vue'
import { copy } from './copy'

const { story } = defineProps<{ story: StoryRunner; connected: boolean }>()
const emit = defineEmits<{ openNode: [node: NodeRef] }>()

const draft = ref('')
const panel = useTemplateRef('panel')
const scroller = useTemplateRef('scroller')
const messages = useTemplateRef('messages')

function send() {
  const text = draft.value.trim()
  if (!text) return
  draft.value = ''
  story.send(text)
}

/** The prompt never takes the keyboard from ComfyUI or from a half-typed text. */
function canTakeFocus(): boolean {
  const { activeElement, body } = document
  return (
    !draft.value &&
    (activeElement === body || !!panel.value?.contains(activeElement))
  )
}

function answer(value: ApprovalAnswer) {
  const hadFocus = panel.value?.contains(document.activeElement)
  story.answerApproval(value)
  if (hadFocus) panel.value?.querySelector('textarea')?.focus()
}

/** The reply buttons and images change the height after a message is added. */
useResizeObserver([scroller, messages], () => {
  const element = scroller.value
  if (element) element.scrollTop = element.scrollHeight
})
</script>
