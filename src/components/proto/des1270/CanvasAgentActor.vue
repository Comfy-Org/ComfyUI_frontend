<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  CanvasChat,
  ChatActor
} from '@/workbench/extensions/agent/proto/des1270'

import { ACTOR_TONE } from './canvasAgentActors'

const {
  chat,
  actor,
  expanded = false,
  room
} = defineProps<{
  chat: CanvasChat
  actor: ChatActor
  expanded?: boolean
  room?: number
}>()
const emit = defineEmits<{ open: [] }>()

const { t } = useI18n()
const tone = computed(() => ACTOR_TONE[actor.tone])
const label = computed(() =>
  t('agent.canvas.actor', {
    name: actor.name,
    task: actor.task,
    status: t(`agent.canvas.status.${chat.status}`)
  })
)
</script>

<template>
  <div
    data-testid="canvas-agent-actor"
    :data-status="chat.status"
    :data-actor="actor.name"
    class="flex -translate-y-full items-center gap-1 pb-1 motion-safe:animate-in motion-safe:fade-in"
  >
    <button
      type="button"
      :aria-label="label"
      :aria-expanded="expanded"
      :class="
        cn(
          'pointer-events-auto flex h-6 cursor-pointer items-center gap-1 rounded-full rounded-bl-none border-none py-0 pr-2.5 pl-1 text-xs font-medium shadow-md',
          tone.tag
        )
      "
      @click="emit('open')"
    >
      <span
        v-if="chat.status === 'waiting'"
        aria-hidden="true"
        data-testid="canvas-agent-actor-question"
        class="flex size-4 items-center justify-center rounded-full bg-warning text-xs font-bold text-warning-foreground"
        >?</span
      >
      <span
        v-else-if="chat.status === 'failed'"
        aria-hidden="true"
        class="flex size-4 items-center justify-center rounded-full bg-destructive text-xs font-bold text-white"
        >!</span
      >
      <i
        v-else
        aria-hidden="true"
        class="icon-[lucide--astroid] motion-safe:animate-pulse"
      />
      {{ actor.name }}
    </button>
    <span
      :title="actor.step"
      :style="room ? { maxWidth: `${room}px` } : undefined"
      class="h-6 max-w-56 truncate rounded-full border border-border bg-background px-2.5 text-xs/6 text-foreground shadow-md"
    >
      {{ actor.step }}
    </span>
  </div>
</template>
