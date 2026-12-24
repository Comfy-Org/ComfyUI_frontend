<template>
  <div
    ref="root"
    role="group"
    :aria-labelledby="titleId"
    class="flex flex-col rounded-xl bg-secondary p-1"
    @keydown="onKeydown"
  >
    <p :id="titleId" class="m-0 px-3 py-2 text-sm">{{ question }}</p>
    <Button
      v-for="(option, index) in options"
      :key="option.say"
      variant="textonly"
      size="unset"
      :class="
        cn(
          'w-full items-start justify-start gap-3 rounded-lg p-2 text-left font-normal whitespace-normal',
          current === index && 'bg-accent',
        )
      "
      :tabindex="current === index ? 0 : -1"
      data-option
      @focus="current = index"
      @mouseenter="current = index"
      @click="choose(index)"
    >
      <span :class="LETTER_CLASS" aria-hidden="true">{{ LETTERS[index] }}</span>
      <span class="flex min-w-0 flex-col gap-0.5">
        <span>{{ option.title ?? option.say }}</span>
        <span v-if="option.detail" class="text-xs text-muted-foreground">
          {{ option.detail }}
        </span>
      </span>
    </Button>
    <div
      :class="
        cn(
          'flex items-center gap-3 rounded-lg p-2',
          current === otherIndex && 'bg-accent',
        )
      "
      @mouseenter="current = otherIndex"
      @click="startTyping"
    >
      <span :class="LETTER_CLASS" aria-hidden="true">
        {{ LETTERS[otherIndex] }}
      </span>
      <Input
        ref="other"
        v-model="text"
        :aria-label="copy.somethingElse"
        :placeholder="copy.somethingElse"
        :tabindex="current === otherIndex ? 0 : -1"
        class="h-6 rounded-none bg-transparent p-0 focus-visible:ring-0"
        data-option
        @focus="current = otherIndex"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, nextTick, onMounted, ref, useId, useTemplateRef } from 'vue'

import type { Reply } from '@/prototypes/des1417/story/types'

import { copy } from './copy'

const { options, question, suggestion, takesFocus } = defineProps<{
  question: string
  options: Reply[]
  suggestion: string
  takesFocus: boolean
}>()
const emit = defineEmits<{ pick: [option: Reply]; type: [text: string] }>()

const LETTERS = 'ABCDEFGH'
const LETTER_CLASS =
  'grid size-6 shrink-0 place-items-center rounded-md bg-background text-xs text-muted-foreground'

const titleId = useId()
const root = useTemplateRef('root')
const other = useTemplateRef<InstanceType<typeof Input>>('other')
const current = ref(0)
const text = ref('')
const otherIndex = computed(() => options.length)

function focusOption(index: number) {
  current.value = index
  root.value?.querySelectorAll<HTMLElement>('[data-option]')[index]?.focus()
}

async function startTyping() {
  if (!text.value) text.value = suggestion
  await nextTick()
  other.value?.focus()
  other.value?.selectAll()
}

function choose(index: number) {
  if (index < options.length) emit('pick', options[index])
  else if (text.value.trim() && isTyping()) {
    emit('type', text.value.trim())
    text.value = ''
  } else void startTyping()
}

function isTyping(): boolean {
  return document.activeElement instanceof HTMLInputElement
}

function onKeydown(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing)
    return
  const count = options.length + 1
  if (event.key === 'ArrowDown') focusOption((current.value + 1) % count)
  else if (event.key === 'ArrowUp')
    focusOption((current.value + count - 1) % count)
  else if (event.key === 'Enter') choose(current.value)
  else {
    const index = LETTERS.indexOf(event.key.toUpperCase())
    if (isTyping() || index < 0 || index >= count) return
    choose(index)
  }
  event.preventDefault()
}

onMounted(() => {
  if (takesFocus) focusOption(0)
})
</script>
