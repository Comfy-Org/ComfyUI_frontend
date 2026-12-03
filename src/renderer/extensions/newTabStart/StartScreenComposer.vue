<template>
  <!-- The agent composer's input and send control. The box around it is
       the search bar's, so switching reads as the same box growing. -->
  <div class="flex flex-col" data-testid="new-tab-start-composer">
    <textarea
      ref="textareaRef"
      v-model="text"
      rows="2"
      class="field-sizing-content max-h-40 min-h-16 resize-none bg-transparent px-4 pt-3 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      :placeholder="t('newTabStart.composerPlaceholder')"
      :aria-label="t('newTabStart.composerLabel')"
      data-testid="new-tab-start-composer-input"
      @keydown.enter.exact="onEnter"
      @keydown.escape.prevent="emit('exit')"
    />
    <div class="flex shrink-0 items-center justify-end px-3 py-2">
      <ComposerSendCluster
        :editing="false"
        :show-stop="false"
        :tooltip="t('agent.send')"
        :label="t('agent.send')"
        :disabled="!text.trim()"
        data-testid="new-tab-start-composer-send"
        @primary="send"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import ComposerSendCluster from '@/workbench/extensions/agent/components/agent/composer/ComposerSendCluster.vue'

const text = defineModel<string>({ required: true })
const emit = defineEmits<{ send: [text: string]; exit: [] }>()

const { t } = useI18n()
const textareaRef = useTemplateRef<HTMLTextAreaElement>('textareaRef')

function send(): void {
  if (text.value.trim()) emit('send', text.value)
}

/** Enter sends; Shift+Enter falls through and adds a new line. */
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
