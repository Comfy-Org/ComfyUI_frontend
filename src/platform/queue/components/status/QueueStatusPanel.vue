<template>
  <div
    :class="
      cn(
        'absolute z-50 flex w-88 max-w-[calc(100vw-4.5rem)] flex-col rounded-xl border border-border/50 bg-background p-1.5 shadow-lg',
        above ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
        alignStart ? 'left-0' : 'right-0',
      )
    "
    role="region"
    :aria-label="t('queueStatus.activeGenerations')"
    data-testid="queue-status-panel"
  >
    <span v-if="management" class="sr-only" role="status">
      {{ announcement }}
    </span>
    <QueueStatusNotes
      :recovery
      :not-put-back="notedRuns"
      :added
      @resume="emit('resume')"
      @recover="emit('recover')"
      @discard="emit('discard')"
      @open-workflow="emit('openWorkflow', $event)"
      @dismiss="emit('dismiss', $event)"
    />

    <QueueStatusRows
      v-if="settledRows.length + queuedCount > 0"
      :settled-rows
      :queued-rows
      :can-cancel
      :management
      :added
      @cancel="emit('cancel', $event)"
      @details="emit('details', $event)"
      @open-workflow="emit('openWorkflow', $event)"
      @dismiss="emit('dismiss', $event)"
      @pause="emit('pause')"
      @resume="emit('resume')"
      @reorder="reorder"
    />

    <RunCapacityPanel
      v-if="capacity && !management?.paused"
      :capacity
      note-only
      class="mt-2 shrink-0"
      @upgrade="emit('upgrade')"
    />

    <div
      class="mt-1 flex h-9 shrink-0 items-center justify-between gap-2 px-1"
      data-testid="queue-status-panel-footer"
    >
      <Button
        variant="muted-textonly"
        size="sm"
        :class="footerButtonClass"
        data-testid="queue-status-panel-history"
        @click="emit('history')"
      >
        <i class="icon-[lucide--history] size-3.5" aria-hidden />
        {{ t('queueStatus.history') }}
      </Button>
      <div v-if="hasBulkActions" class="flex shrink-0 items-center gap-0.5">
        <Button
          v-if="queuedCount > 0"
          variant="muted-textonly"
          size="sm"
          :class="footerButtonClass"
          data-testid="queue-status-clear-queue"
          @click="emit('clearQueue')"
        >
          <i
            class="icon-[lucide--x] size-3.5"
            data-testid="queue-status-clear-queue-icon"
            aria-hidden
          />
          {{ t('queueStatus.clearQueue') }}
        </Button>
        <Button
          v-if="canCancelMoreThanQueue"
          variant="muted-textonly"
          size="sm"
          :class="footerButtonClass"
          data-testid="queue-status-cancel-all"
          @click="emit('cancelAll')"
        >
          <i
            class="icon-[lucide--square] size-3.5"
            data-testid="queue-status-cancel-all-icon"
            aria-hidden
          />
          {{ t('queueStatus.cancelAll') }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { partition } from 'es-toolkit'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import RunCapacityPanel from '@/platform/queue/components/capacity/RunCapacityPanel.vue'

import QueueStatusNotes from './QueueStatusNotes.vue'
import QueueStatusRows from './QueueStatusRows.vue'
import type { QueueManagement, RunRow } from './queueStatusTypes'
import { runName } from './runName'

const {
  rows,
  capacity = null,
  canCancel = true,
  above = false,
  alignStart = false,
  management,
  added = false,
} = defineProps<{
  rows: RunRow[]
  capacity?: RunCapacity | null
  canCancel?: boolean
  above?: boolean
  alignStart?: boolean
  /** Reorder, pause and recovery; without it the card only lists the runs. */
  management?: QueueManagement
  /** A run just joined the paused queue. */
  added?: boolean
}>()

const emit = defineEmits<{
  cancel: [id: string]
  clearQueue: []
  cancelAll: []
  history: []
  details: [id: string]
  upgrade: []
  /** The run and its new place among the waiting runs, from 0. */
  reorder: [id: string, index: number]
  pause: []
  resume: []
  recover: []
  discard: []
  openWorkflow: [id: string]
  dismiss: [id: string]
}>()

const { t } = useI18n()
const rowsByPlace = computed(() =>
  partition(rows, (run) => run.status === 'queued'),
)
const queuedRows = computed(() => rowsByPlace.value[0])
const notedRuns = computed(() =>
  management?.notPutBackAs === 'note'
    ? rows.filter((run) => run.status === 'notPutBack')
    : [],
)
const settledRows = computed(() =>
  rowsByPlace.value[1].filter((run) => !notedRuns.value.includes(run)),
)
const queuedCount = computed(() => queuedRows.value.length)
const recovery = computed(() => management?.recovery)
/** Ended rows stay visible but are not something "Cancel all" can stop. */
const activeCount = computed(
  () =>
    rows.filter((run) => run.status === 'running' || run.status === 'queued')
      .length,
)
const hasBulkActions = computed(() => canCancel && activeCount.value > 1)
/** With a paused queue and no run in progress it would repeat Clear queue. */
const canCancelMoreThanQueue = computed(
  () => !management?.paused || activeCount.value > queuedCount.value,
)
const footerButtonClass = 'gap-1.5 hover:text-foreground'

const announcement = ref('')
watch(
  () => added,
  () => {
    announcement.value = added ? t('queueStatus.addedWhilePaused') : ''
  },
  { immediate: true },
)

function reorder(run: RunRow, index: number) {
  announcement.value = t('queueStatus.movedTo', {
    title: runName(run, t),
    position: index + 1,
    total: queuedCount.value,
  })
  emit('reorder', run.id, index)
}
</script>
