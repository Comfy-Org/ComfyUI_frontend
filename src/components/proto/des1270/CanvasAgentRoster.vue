<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type {
  CanvasChat,
  PinStatus
} from '@/workbench/extensions/agent/proto/des1270'
import { focusRequest } from '@/workbench/extensions/agent/proto/des1270'
import { subtasksOf } from '@/workbench/extensions/agent/proto/des1270Orchestra'

import { ACTOR_TONE } from './canvasAgentActors'

const { leadId } = defineProps<{ leadId: string }>()
const emit = defineEmits<{ select: [id: string] }>()

const { t } = useI18n()
const subtasks = computed(() =>
  subtasksOf(leadId).flatMap((chat) =>
    chat.actor ? [{ chat, actor: chat.actor }] : []
  )
)

type CountKey = 'waiting' | 'working' | 'failed' | 'done'
const COUNTED: CountKey[] = ['waiting', 'working', 'failed', 'done']
const countKey = (status: PinStatus): CountKey =>
  status === 'seen' ? 'done' : status

const counts = computed(() =>
  COUNTED.flatMap((key) => {
    const count = subtasks.value.filter(
      ({ chat }) => countKey(chat.status) === key
    ).length
    return count ? [t(`agent.canvas.roster.${key}`, { count })] : []
  }).join(' · ')
)

const STATUS_DOT: Partial<Record<PinStatus, string>> = {
  waiting: 'bg-warning',
  failed: 'bg-destructive',
  done: 'bg-success',
  seen: 'bg-success'
}

function locate(chat: CanvasChat): void {
  focusRequest.value = [...chat.nodeIds]
}
</script>

<template>
  <div
    data-testid="canvas-agent-roster"
    class="ml-5 flex flex-col gap-0.5 border-l border-border pb-1 pl-2"
  >
    <p class="m-0 px-2 pt-0.5 text-xs text-muted-foreground">{{ counts }}</p>
    <ul :aria-label="t('agent.canvas.subagents')" class="m-0 list-none p-0">
      <li
        v-for="{ chat, actor } in subtasks"
        :key="chat.id"
        :data-status="chat.status"
        class="flex items-center gap-1 rounded-lg pr-1 hover:bg-secondary"
      >
        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent px-2 py-1.5 text-left text-foreground"
          @click="emit('select', chat.id)"
        >
          <span
            aria-hidden="true"
            :class="
              cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full rounded-bl-none text-xs font-medium',
                ACTOR_TONE[actor.tone].tag
              )
            "
            >{{ actor.name[0] }}</span
          >
          <span class="min-w-0 flex-1 truncate text-sm">
            <span class="font-medium">{{ actor.name }}</span>
            <span class="text-muted-foreground"> · {{ actor.task }}</span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5 text-xs">
            <i
              v-if="chat.status === 'working'"
              aria-hidden="true"
              class="icon-[lucide--loader-circle] size-3 text-muted-foreground motion-safe:animate-spin"
            />
            <span
              v-else
              aria-hidden="true"
              :class="cn('size-2 rounded-full', STATUS_DOT[chat.status])"
            />
            <span
              :class="
                cn(
                  chat.status === 'waiting'
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground'
                )
              "
              >{{ t(`agent.canvas.rosterStatus.${chat.status}`) }}</span
            >
          </span>
        </button>
        <Button
          variant="muted-textonly"
          size="icon-sm"
          :tooltip="t('agent.canvas.locate', { name: actor.name })"
          :aria-label="t('agent.canvas.locate', { name: actor.name })"
          @click="locate(chat)"
        >
          <i aria-hidden="true" class="icon-[lucide--locate-fixed]" />
        </Button>
      </li>
    </ul>
  </div>
</template>
