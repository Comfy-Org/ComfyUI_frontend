<template>
  <div
    :class="
      cn(
        'queue-status-row group relative flex h-12 w-full shrink-0 items-center gap-3 overflow-hidden rounded-lg pr-1.5 pl-3 transition-colors',
        motion === 'dragged'
          ? 'z-10 bg-secondary shadow-lg transition-none'
          : 'bg-secondary/60 focus-within:bg-secondary/80 hover:bg-secondary/80',
        isNotPutBack && 'h-auto min-h-12 py-1.5',
        motion === 'shifting' &&
          'transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none',
      )
    "
    :style="{ '--row-delay': `${delayMs}ms` }"
    :data-status="run.held ? 'held' : run.status"
    data-testid="queue-status-row"
  >
    <span
      :class="
        cn(
          'flex size-4 shrink-0 items-center justify-center',
          isNotPutBack && 'mt-0.5 self-start',
        )
      "
    >
      <QueueStatusRowHandle
        v-if="handle"
        :id="run.id"
        :name
        :variant="handle"
        :position
        :dragging="motion === 'dragged'"
        @grab="emit('grab', $event)"
        @step="emit('step', $event)"
      />
      <QueueStatusRowIcon v-else :run />
    </span>

    <div class="flex min-w-0 flex-1 flex-col">
      <span class="flex min-w-0 items-baseline gap-1.5">
        <span class="truncate text-sm/5 text-foreground" :title="run.title">
          {{ run.title }}
        </span>
        <span
          v-if="run.runNumber"
          class="shrink-0 text-xs/4 text-muted-foreground tabular-nums"
        >
          {{ t('queueStatus.repeatedRun', { number: run.runNumber }) }}
        </span>
      </span>
      <span
        :class="
          cn(
            'truncate text-xs/4 text-muted-foreground',
            isNotPutBack && 'whitespace-normal',
          )
        "
      >
        {{ run.subtitle }}
      </span>
      <Button
        v-if="isNotPutBack"
        variant="secondary"
        size="sm"
        class="mt-2 mb-1 self-start"
        :aria-label="`${t('queueStatus.openWorkflowTooltip')}, ${name}`"
        data-testid="queue-status-row-open-workflow"
        @click="emit('openWorkflow')"
      >
        {{ t('queueStatus.openWorkflowTooltip') }}
      </Button>
    </div>

    <TextTooltip
      v-if="canRunNext"
      :text="t('queueStatus.runNextTooltip')"
      side="left"
    >
      <Button
        variant="muted-textonly"
        size="icon"
        class="-mr-2 shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background/80 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
        :aria-label="t('queueStatus.runNext', { title: name })"
        data-testid="queue-status-row-run-next"
        @click="emit('runNext')"
      >
        <i class="icon-[lucide--arrow-up-to-line] size-3.5" aria-hidden />
      </Button>
    </TextTooltip>

    <TextTooltip
      v-if="isNotPutBack"
      :text="t('queue.held.dismiss')"
      side="left"
    >
      <Button
        variant="muted-textonly"
        size="icon"
        class="shrink-0 self-start hover:bg-background/80 hover:text-foreground"
        :aria-label="t('queueStatus.dismissRun', { title: name })"
        data-testid="queue-status-row-dismiss"
        @click="emit('dismiss')"
      >
        <i class="icon-[lucide--x]" aria-hidden />
      </Button>
    </TextTooltip>
    <Button
      v-else-if="isFailed"
      variant="muted-textonly"
      size="sm"
      class="shrink-0 hover:bg-background/80"
      data-testid="queue-status-row-details"
      @click="emit('details')"
    >
      {{ t('queueStatus.details') }}
    </Button>
    <QueueStatusRowCancel
      v-else-if="canCancel"
      :name
      :running="isRunning"
      @cancel="emit('cancel')"
    />

    <span
      v-if="isRunning"
      class="pointer-events-none absolute bottom-0 left-0 h-0.5 w-full origin-left bg-foreground/70 transition-transform duration-200 ease-out"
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

import QueueStatusRowCancel from './QueueStatusRowCancel.vue'
import QueueStatusRowHandle from './QueueStatusRowHandle.vue'
import QueueStatusRowIcon from './QueueStatusRowIcon.vue'
import type { RunRow } from './queueStatusTypes'
import { runName } from './runName'

const { run, canCancel = true } = defineProps<{
  run: RunRow
  delayMs: number
  canCancel?: boolean
  /** Set only on runs that can move. */
  handle?: 'grip' | 'number'
  position?: number
  canRunNext?: boolean
  motion?: 'dragged' | 'shifting'
}>()

const emit = defineEmits<{
  cancel: []
  details: []
  grab: [event: PointerEvent]
  step: [event: KeyboardEvent]
  runNext: []
  openWorkflow: []
  dismiss: []
}>()

const { t } = useI18n()

const name = computed(() => runName(run, t))
const isNotPutBack = computed(() => run.status === 'notPutBack')

const isRunning = computed(() => run.status === 'running')
const isFailed = computed(() => run.status === 'failed')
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
