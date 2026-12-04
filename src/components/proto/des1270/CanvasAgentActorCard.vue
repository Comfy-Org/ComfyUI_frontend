<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type {
  CanvasChat,
  ChatActor
} from '@/workbench/extensions/agent/proto/des1270'

import { ACTOR_TONE } from './canvasAgentActors'

const { chat, actor } = defineProps<{ chat: CanvasChat; actor: ChatActor }>()
const emit = defineEmits<{
  answer: [choice: string]
  stop: []
  retry: []
  openThread: []
  close: []
}>()

const { t } = useI18n()
</script>

<template>
  <section
    data-testid="canvas-agent-actor-card"
    :aria-label="actor.name"
    class="pointer-events-auto flex w-72 flex-col gap-2 rounded-xl border border-border bg-background p-3 text-sm text-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in"
  >
    <header class="flex items-center gap-2">
      <span
        aria-hidden="true"
        :class="
          cn('size-2.5 shrink-0 rounded-full', ACTOR_TONE[actor.tone].tag)
        "
      />
      <h2 class="m-0 text-sm font-medium">{{ actor.name }}</h2>
      <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {{ actor.task }}
      </span>
      <Button
        variant="muted-textonly"
        size="icon-sm"
        :aria-label="t('agent.canvas.close')"
        @click="emit('close')"
      >
        <i aria-hidden="true" class="icon-[lucide--x]" />
      </Button>
    </header>

    <template v-if="chat.status === 'waiting' && actor.question">
      <p class="m-0">{{ actor.question.text }}</p>
      <div
        role="group"
        :aria-label="actor.question.text"
        class="flex flex-col gap-1"
      >
        <Button
          v-for="(choice, index) in actor.question.choices"
          :key="choice.label"
          :variant="index === 0 ? 'inverted' : 'secondary'"
          size="md"
          class="justify-between"
          @click="emit('answer', choice.label)"
        >
          <span class="flex min-w-0 items-baseline gap-1.5">
            <span class="truncate">{{ choice.label }}</span>
            <span v-if="choice.hint" class="text-xs opacity-70">{{
              choice.hint
            }}</span>
          </span>
          <span
            v-if="choice.cost"
            class="flex items-center gap-1 text-xs"
            :aria-label="t('agent.canvas.credits', { count: choice.cost })"
          >
            <i aria-hidden="true" class="icon-[lucide--coins] size-3" />
            {{ choice.cost }}
          </span>
        </Button>
      </div>
    </template>
    <p
      v-else
      :class="cn('m-0', chat.status === 'failed' && 'text-destructive')"
    >
      {{ actor.step }}
    </p>

    <footer class="flex items-center justify-end gap-1">
      <Button variant="muted-textonly" size="sm" @click="emit('openThread')">
        {{ t('agent.canvas.openThread') }}
      </Button>
      <Button
        v-if="chat.status === 'working'"
        variant="secondary"
        size="sm"
        @click="emit('stop')"
      >
        <i aria-hidden="true" class="icon-[lucide--square] size-3" />
        {{ t('agent.stop') }}
      </Button>
      <Button
        v-else-if="chat.status === 'failed'"
        variant="secondary"
        size="sm"
        @click="emit('retry')"
      >
        <i aria-hidden="true" class="icon-[lucide--rotate-ccw] size-3" />
        {{ t('g.retry') }}
      </Button>
    </footer>
  </section>
</template>
