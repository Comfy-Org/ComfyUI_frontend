<template>
  <InputGroup
    class="h-auto min-h-12 items-end rounded-3xl border border-border py-1.5 shadow-md"
    data-testid="blank-canvas-agent-composer"
  >
    <InputGroupAddon class="self-start pt-2.5 pl-3.75">
      <i class="icon-[lucide--sparkles]" aria-hidden="true" />
    </InputGroupAddon>
    <textarea
      ref="textareaRef"
      v-model="text"
      data-slot="input-group-control"
      rows="1"
      class="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      :placeholder="t('blankCanvasAgent.composerPlaceholder')"
      :aria-label="t('blankCanvasAgent.composerLabel')"
      data-testid="blank-canvas-agent-composer-input"
      @keydown.enter.exact="onEnter"
      @keydown.escape.prevent="emit('exit')"
    />
    <InputGroupAddon align="inline-end" class="pr-1.5 pb-0.5">
      <Button
        variant="inverted"
        size="icon"
        class="rounded-full"
        :disabled="!text.trim()"
        :aria-label="t('blankCanvasAgent.send')"
        data-testid="blank-canvas-agent-composer-send"
        @click="send"
      >
        <i class="icon-[lucide--arrow-up]" />
      </Button>
    </InputGroupAddon>
  </InputGroup>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'

const text = defineModel<string>({ required: true })
const emit = defineEmits<{ send: [text: string]; exit: [] }>()

const { t } = useI18n()
const textareaRef = useTemplateRef<HTMLTextAreaElement>('textareaRef')

function send(): void {
  if (text.value.trim()) emit('send', text.value)
}

// Enter sends; Shift+Enter falls through and adds a new line.
function onEnter(event: KeyboardEvent): void {
  if (event.isComposing) return
  event.preventDefault()
  send()
}

function focus(): void {
  const el = textareaRef.value
  if (!el) return
  el.focus()
  el.setSelectionRange(el.value.length, el.value.length)
}

onMounted(focus)
defineExpose({ focus })
</script>
