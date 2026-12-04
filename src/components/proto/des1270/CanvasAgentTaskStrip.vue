<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type {
  CanvasChat,
  ReplyAttachments
} from '@/workbench/extensions/agent/proto/des1270'

import CanvasAgentCardComposer from './CanvasAgentCardComposer.vue'

const { chat } = defineProps<{ chat: CanvasChat }>()
const emit = defineEmits<{
  reply: [text: string, attachments?: ReplyAttachments]
  stop: []
  expand: []
  close: []
}>()

const { t } = useI18n()
const lastAsk = computed(
  () => chat.messages.findLast((message) => message.role === 'user')?.text ?? ''
)
</script>

<template>
  <section
    data-testid="canvas-agent-task-strip"
    :aria-label="chat.title"
    class="pointer-events-auto flex w-99 flex-col gap-2 rounded-xl border border-border bg-background p-2 text-sm text-foreground shadow-lg"
  >
    <div class="flex items-center gap-2 pl-2">
      <i
        aria-hidden="true"
        class="icon-[lucide--corner-down-right] text-muted-foreground"
      />
      <p :title="lastAsk" class="m-0 min-w-0 flex-1 truncate">
        {{ lastAsk }}
      </p>
      <Button
        variant="muted-textonly"
        size="icon"
        :tooltip="t('agent.canvas.expandChat')"
        :aria-label="t('agent.canvas.expandChat')"
        @click="emit('expand')"
      >
        <i aria-hidden="true" class="icon-[lucide--chevron-down]" />
      </Button>
    </div>
    <CanvasAgentCardComposer
      :running="chat.status === 'working'"
      :placeholder="t('agent.canvas.reply')"
      @send="(text, attachments) => emit('reply', text, attachments)"
      @stop="emit('stop')"
      @close="emit('close')"
    />
  </section>
</template>
