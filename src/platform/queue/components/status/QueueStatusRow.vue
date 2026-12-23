<template>
  <div
    :class="
      cn(
        'queue-status-row group relative flex h-12 w-full shrink-0 items-center gap-3 overflow-hidden rounded-lg pr-1.5 pl-3 transition-colors focus-within:bg-secondary/80 hover:bg-secondary/80',
        isRunning && 'bg-foreground/4',
      )
    "
    :style="{ '--row-delay': `${delayMs}ms` }"
    :data-status="run.held ? 'held' : run.status"
    data-testid="queue-status-row"
  >
    <div class="flex min-w-0 flex-1 flex-col">
      <QueueStatusRowTitle
        :title="run.title"
        :canvas="run.canvas"
        @show-on-canvas="emit('showOnCanvas')"
      />
      <span class="flex items-center gap-1 text-xs/4 text-muted-foreground">
        <i
          v-if="isFailed"
          class="icon-[lucide--circle-alert] size-3 text-destructive"
          data-testid="queue-status-row-failed-icon"
          aria-hidden
        />
        <i
          v-else-if="isCanceled"
          class="icon-[lucide--circle-slash] size-3"
          data-testid="queue-status-row-cancelled-icon"
          aria-hidden
        />
        <span class="truncate">{{ subtitle }}</span>
      </span>
    </div>

    <Button
      v-if="isFailed"
      variant="muted-textonly"
      size="sm"
      class="shrink-0 hover:bg-background/80"
      data-testid="queue-status-row-details"
      @click="emit('details')"
    >
      {{ t('queueStatus.details') }}
    </Button>
    <div v-else-if="!isCanceled" class="flex shrink-0 items-center">
      <!-- Keyboard and screen readers use the row's title button instead. -->
      <TextTooltip
        v-if="run.canvas === 'available'"
        :text="t('queueStatus.showOnCanvasTooltip')"
        side="left"
      >
        <Button
          variant="muted-textonly"
          size="icon"
          class="shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background/80 hover:text-foreground pointer-coarse:opacity-100"
          data-testid="queue-status-row-canvas-eye"
          tabindex="-1"
          aria-hidden="true"
          @click="emit('showOnCanvas')"
        >
          <i class="icon-[lucide--eye]" />
        </Button>
      </TextTooltip>
      <TextTooltip v-if="canCancel" :text="actionTooltip" side="left">
        <Button
          variant="muted-textonly"
          size="icon"
          class="shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background/80 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
          :aria-label="actionLabel"
          :data-action="isRunning ? 'stop' : 'remove'"
          data-testid="queue-status-row-cancel"
          @click="emit('cancel')"
        >
          <i :class="actionIcon" aria-hidden />
        </Button>
      </TextTooltip>
    </div>

    <!-- Clipped by the row's corners, so it reads as the edge of the run. -->
    <span
      v-if="isRunning"
      class="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-foreground/60 transition-transform duration-200 ease-out"
      :style="{ transform: `scaleX(${run.progress / 100})` }"
      data-testid="queue-status-row-progress"
      aria-hidden
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import QueueStatusRowTitle from './QueueStatusRowTitle.vue'
import type { RunRow } from './queueStatusTypes'

const { run, canCancel = true } = defineProps<{
  run: RunRow
  delayMs: number
  canCancel?: boolean
}>()

const emit = defineEmits<{ cancel: []; details: []; showOnCanvas: [] }>()

const { t } = useI18n()

const isRunning = computed(() => run.status === 'running')
const isFailed = computed(() => run.status === 'failed')
const isCanceled = computed(() => run.status === 'cancelled')
const isOnCanvas = computed(() => run.canvas === 'shown')
const subtitle = computed(() =>
  isOnCanvas.value
    ? `${run.subtitle} · ${t('queueStatus.onCanvas')}`
    : run.subtitle,
)
const actionIcon = computed(() =>
  isRunning.value ? 'icon-[lucide--square] size-3.5' : 'icon-[lucide--x]',
)
const actionTooltip = computed(() =>
  isRunning.value
    ? t('queueStatus.stopRunTooltip')
    : t('queueStatus.removeFromQueueTooltip'),
)
const actionLabel = computed(() =>
  isRunning.value
    ? t('queueStatus.stopRun', { title: run.title })
    : t('queueStatus.removeFromQueue', { title: run.title }),
)
</script>

<style scoped>
.queue-status-row {
  animation: queue-status-row-in 240ms cubic-bezier(0.32, 0.72, 0, 1) both;
  animation-delay: var(--row-delay, 0ms);
}

@keyframes queue-status-row-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.97);
  }
}

@media (prefers-reduced-motion: reduce) {
  .queue-status-row {
    animation: none;
  }
}
</style>
