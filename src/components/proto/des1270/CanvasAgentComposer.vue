<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

const emit = defineEmits<{ send: [text: string]; close: [] }>()

const { t } = useI18n()
const text = ref('')
const input = useTemplateRef<HTMLInputElement>('input')
onMounted(() => input.value?.focus())

function send(): void {
  const value = text.value.trim()
  if (value) emit('send', value)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault()
    send()
  } else if (event.key === 'Escape') emit('close')
}
</script>

<template>
  <div
    data-testid="canvas-agent-composer"
    class="pointer-events-auto flex w-93 items-center gap-2 rounded-xl border border-border bg-secondary py-1.5 pr-1.5 pl-3 shadow-lg"
  >
    <input
      ref="input"
      v-model="text"
      type="text"
      :aria-label="t('agent.canvas.placeholder')"
      :placeholder="t('agent.canvas.placeholder')"
      class="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      @keydown="onKeydown"
    />
    <Button
      size="icon"
      variant="inverted"
      :aria-label="t('agent.canvas.send')"
      :disabled="!text.trim()"
      @click="send"
    >
      <i aria-hidden="true" class="icon-[lucide--arrow-up]" />
    </Button>
  </div>
</template>
