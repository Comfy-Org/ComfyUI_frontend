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
    <div
      class="flex max-h-[min(60vh,26rem)] min-h-14 flex-col gap-1.5 overflow-y-auto pb-1.5 *:shrink-0"
      data-testid="queue-status-panel-rows"
    >
      <QueueStatusRow
        v-for="(run, index) in rows"
        :key="run.id"
        :run
        :can-cancel="run.canCancel"
        :delay-ms="Math.min(index, 3) * 20"
        @cancel="emit('cancel', run.id)"
        @details="emit('details', run.id)"
        @show-on-canvas="emit('showOnCanvas', run.id)"
      />
    </div>

    <RunCapacityPanel
      v-if="capacity"
      :capacity
      note-only
      class="relative my-1.5 shrink-0 before:absolute before:-inset-x-1.5 before:-top-1.5 before:border-t before:border-border/50"
      @upgrade="emit('upgrade')"
    />

    <div class="-mx-1.5 shrink-0 border-t border-border/50" aria-hidden />
    <div
      class="-mb-1.5 flex h-11 shrink-0 items-center justify-between gap-2 px-1"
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
        <TextTooltip :text="cancelAllTooltip" side="top">
          <Button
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
        </TextTooltip>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { isCloud } from '@/platform/distribution/types'
import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import RunCapacityPanel from '@/platform/queue/components/capacity/RunCapacityPanel.vue'

import QueueStatusRow from './QueueStatusRow.vue'
import type { RunRow } from './queueStatusTypes'

const {
  rows,
  capacity = null,
  above = false,
  alignStart = false,
} = defineProps<{
  rows: RunRow[]
  capacity?: RunCapacity | null
  above?: boolean
  alignStart?: boolean
}>()

const emit = defineEmits<{
  cancel: [id: string]
  clearQueue: []
  cancelAll: []
  history: []
  details: [id: string]
  showOnCanvas: [id: string]
  upgrade: []
}>()

const { t } = useI18n()
/** Ended rows stay visible but are not something "Cancel all" can stop. */
const cancellable = computed(() =>
  rows.filter(
    (run) =>
      run.canCancel && (run.status === 'running' || run.status === 'queued'),
  ),
)
const queuedCount = computed(
  () => cancellable.value.filter((run) => run.status === 'queued').length,
)
const hasBulkActions = computed(() => cancellable.value.length > 1)
/** Local runs are free: only Cloud, or a run limit, means runs cost credits. */
const cancelAllTooltip = computed(() =>
  (isCloud || capacity) && rows.some((run) => run.status === 'running')
    ? t('queueStatus.cancelAllTooltip')
    : '',
)
const footerButtonClass = 'gap-1.5 hover:text-foreground'
</script>
