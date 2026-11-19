<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import type { PinStatus } from '@/workbench/extensions/agent/proto/des1270'

import ChatNodeLine from './ChatNodeLine.vue'
import ChatStatusMark from './ChatStatusMark.vue'

/** The node line under a canvas chat's title. */
export interface ChatTileNodes {
  label: string
  onWorkflow: boolean
  nodeList: string
}

const {
  title,
  time,
  preview,
  nodes,
  status,
  current = false,
  loading = false,
  selectable = true
} = defineProps<{
  title: string
  time: string
  preview?: string
  nodes?: ChatTileNodes
  status?: PinStatus
  current?: boolean
  loading?: boolean
  selectable?: boolean
}>()
const emit = defineEmits<{ select: []; archive: [] }>()

const { t } = useI18n()
const displayTitle = computed(() => title.trim() || t('agent.untitledChat'))
const shownStatus = computed(() =>
  status === 'working' || status === 'waiting' ? status : undefined
)
const accessibleName = computed(() =>
  [
    displayTitle.value,
    nodes?.nodeList || nodes?.label || preview,
    shownStatus.value
      ? t(`agent.canvas.status.${shownStatus.value}`)
      : undefined,
    time
  ]
    .filter(Boolean)
    .join(', ')
)
</script>

<template>
  <div
    data-testid="chat-tile"
    :data-current="current || undefined"
    :class="
      cn(
        'group relative flex min-w-0 items-start gap-2 rounded-lg px-3 py-2 hover:bg-secondary has-focus-visible:bg-secondary',
        current && 'bg-secondary'
      )
    "
  >
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <Button
        v-if="selectable"
        type="button"
        variant="textonly"
        size="unset"
        :aria-label="accessibleName"
        :aria-busy="loading"
        :disabled="loading"
        class="min-w-0 justify-start rounded-none text-left font-normal after:absolute after:inset-0 after:rounded-lg after:content-[''] hover:bg-transparent"
        @click="emit('select')"
      >
        <span class="truncate">{{ displayTitle }}</span>
      </Button>
      <span v-else class="truncate text-sm text-foreground">
        {{ displayTitle }}
      </span>
      <ChatNodeLine
        v-if="nodes && !nodes.onWorkflow"
        :label="nodes.label"
        :node-list="nodes.nodeList"
        class="relative"
      />
      <span
        v-else-if="preview"
        data-testid="chat-tile-preview"
        class="truncate text-xs text-muted-foreground"
      >
        {{ preview }}
      </span>
    </div>
    <div class="flex h-5 shrink-0 items-center gap-1.5">
      <i
        v-if="loading"
        aria-hidden="true"
        class="icon-[lucide--loader-circle] size-3 text-muted-foreground motion-safe:animate-spin"
      />
      <ChatStatusMark v-else :status="shownStatus" />
      <span
        data-testid="chat-tile-time"
        class="text-xs whitespace-nowrap text-muted-foreground group-hover:hidden group-has-focus-visible:hidden"
      >
        {{ time }}
      </span>
      <Button
        type="button"
        variant="muted-textonly"
        size="icon-sm"
        :tooltip="t('agent.chatTile.archive')"
        :aria-label="t('agent.chatTile.archive')"
        data-testid="chat-tile-archive"
        class="hidden group-hover:inline-flex group-has-focus-visible:inline-flex"
        @click.stop="emit('archive')"
        @pointerdown.stop
        @keydown.stop
      >
        <i aria-hidden="true" class="icon-[lucide--archive] size-3.5" />
      </Button>
      <div
        v-if="$slots.actions"
        class="relative hidden items-center group-hover:flex group-has-focus-visible:flex"
      >
        <slot name="actions" />
      </div>
      <i
        v-if="current"
        aria-hidden="true"
        data-testid="chat-tile-current"
        class="icon-[lucide--check] size-3.5"
      />
    </div>
  </div>
</template>
