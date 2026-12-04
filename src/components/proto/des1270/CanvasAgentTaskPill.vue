<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { CanvasChat } from '@/workbench/extensions/agent/proto/des1270'
import { workingStep } from '@/workbench/extensions/agent/proto/des1270'

const { chat } = defineProps<{ chat: CanvasChat }>()
const emit = defineEmits<{
  stop: []
  undo: []
  run: []
  followUp: []
  expand: []
}>()

const { t } = useI18n()

type PillKind = 'working' | 'result' | 'undone' | 'waiting' | 'failed'

const kind = computed<PillKind>(() => {
  if (chat.status === 'working') return 'working'
  if (chat.status === 'waiting') return 'waiting'
  if (chat.status === 'failed') return 'failed'
  return chat.change?.undone ? 'undone' : 'result'
})

const ICON: Record<PillKind, string> = {
  working: 'icon-[lucide--astroid] text-primary motion-safe:animate-pulse',
  result: 'icon-[lucide--check] text-success',
  undone: 'icon-[lucide--undo-2] text-muted-foreground',
  waiting: 'icon-[lucide--circle-help] text-warning',
  failed: 'icon-[lucide--circle-alert] text-destructive'
}

const lastSaid = computed(
  () => chat.messages.findLast((m) => m.role === 'assistant')?.text
)

const line = computed(() => {
  switch (kind.value) {
    case 'working':
      return workingStep(chat.nodeTitles)
    case 'waiting':
      return lastSaid.value ?? t('agent.canvas.needsAnswer')
    case 'failed':
      return lastSaid.value ?? t('agent.canvas.couldNotFinish')
    case 'undone':
      return t('agent.canvas.undid', { summary: chat.change?.summary })
    default:
      return chat.change?.summary ?? chat.title
  }
})

const opensCard = computed(
  () => kind.value === 'waiting' || kind.value === 'failed'
)
</script>

<template>
  <div
    data-testid="canvas-agent-task-pill"
    :data-kind="kind"
    :role="kind === 'working' ? 'status' : undefined"
    class="pointer-events-auto flex h-10 w-max max-w-96 items-center gap-1 rounded-full border border-border bg-background py-1 pr-1 pl-3 text-sm text-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in"
  >
    <i aria-hidden="true" :class="ICON[kind]" />
    <button
      type="button"
      :title="line"
      class="min-w-0 flex-1 cursor-pointer truncate border-none bg-transparent px-1 text-left text-sm text-foreground"
      @click="opensCard ? emit('expand') : emit('followUp')"
    >
      {{ line }}
    </button>
    <Button
      v-if="kind === 'working'"
      variant="secondary"
      size="icon"
      class="rounded-full"
      :aria-label="t('agent.stop')"
      @click="emit('stop')"
    >
      <i aria-hidden="true" class="icon-[lucide--square]" />
    </Button>
    <template v-else-if="kind === 'result'">
      <Button
        variant="muted-textonly"
        size="md"
        class="rounded-full"
        @click="emit('undo')"
      >
        {{ t('agent.canvas.undo') }}
      </Button>
      <Button
        variant="secondary"
        size="md"
        class="rounded-full"
        @click="emit('run')"
      >
        <i aria-hidden="true" class="icon-[lucide--play]" />
        {{ t('agent.canvas.run') }}
      </Button>
    </template>
    <Button
      v-else-if="opensCard"
      variant="secondary"
      size="md"
      class="rounded-full"
      @click="emit('expand')"
    >
      {{
        kind === 'waiting'
          ? t('agent.canvas.answer')
          : t('agent.canvas.details')
      }}
    </Button>
  </div>
</template>
