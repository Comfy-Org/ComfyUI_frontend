<template>
  <!-- The agent panel composer's input and toolbar; the box around it is
       shared with the search bar. -->
  <div class="flex flex-col" data-testid="blank-canvas-agent-composer">
    <!-- The first row mirrors the search field: the same addon slot, with the
         agent icon in place of the search icon, and the same text inset, so
         switching modes only grows the box downward. -->
    <div class="flex items-start" @click="focus">
      <InputGroupAddon :class="cn(SEARCH_BAR_HEIGHT, 'pl-3.75')">
        <i class="icon-[lucide--astroid]" aria-hidden="true" />
      </InputGroupAddon>
      <!-- pl-2 matches the DS input group's inset for a control after a
           leading addon. -->
      <textarea
        ref="textareaRef"
        v-model="text"
        rows="2"
        :class="
          cn(
            'field-sizing-content max-h-40 min-h-16 flex-1 resize-none bg-transparent pr-4 pl-2 text-sm text-foreground outline-none placeholder:text-muted-foreground',
            SEARCH_BAR_FIRST_LINE_INSET
          )
        "
        :placeholder="t('agent.placeholder')"
        :aria-label="t('blankCanvasAgent.composerLabel')"
        data-testid="blank-canvas-agent-composer-input"
        @keydown.enter.exact="onEnter"
        @keydown.escape.prevent="emit('exit')"
      />
    </div>
    <div class="flex shrink-0 items-center justify-between px-3 py-2">
      <div class="flex items-center gap-1">
        <!-- The agent panel owns attachments and references, so these hand
             the draft over to it. -->
        <Button
          :tooltip="t('agent.addToPrompt')"
          variant="muted-textonly"
          size="icon"
          :aria-label="t('agent.addToPrompt')"
          @click="emit('handOff')"
        >
          <i aria-hidden="true" class="icon-[lucide--plus]" />
        </Button>
        <Button
          :tooltip="t('agent.reference')"
          variant="muted-textonly"
          size="icon"
          :aria-label="t('agent.reference')"
          @click="emit('handOff')"
        >
          <span class="text-base/4 font-medium">@</span>
        </Button>
      </div>
      <ComposerSendCluster
        :editing="false"
        :show-stop="false"
        :tooltip="t('agent.send')"
        :label="t('agent.send')"
        :disabled="!text.trim()"
        data-testid="blank-canvas-agent-composer-send"
        @primary="send"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import { cn } from '@comfyorg/tailwind-utils'
import ComposerSendCluster from '@/workbench/extensions/agent/components/agent/composer/ComposerSendCluster.vue'

import {
  SEARCH_BAR_FIRST_LINE_INSET,
  SEARCH_BAR_HEIGHT
} from './searchBarMetrics'

const text = defineModel<string>({ required: true })
const emit = defineEmits<{ send: [text: string]; exit: []; handOff: [] }>()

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
