<template>
  <div
    :class="
      cn(
        'absolute z-50 flex w-88 max-w-[calc(100vw-4.5rem)] flex-col rounded-xl border border-foreground/10 bg-background p-1.5 shadow-lg',
        above ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
        alignStart ? 'left-0' : 'right-0',
      )
    "
    role="region"
    :aria-label="t('queueStatus.activeGenerations')"
    data-testid="queue-status-panel"
  >
    <div
      class="flex max-h-[min(60vh,26rem)] min-h-14 flex-col gap-1.5 overflow-y-auto *:shrink-0"
      data-testid="queue-status-panel-rows"
    >
      <QueueStatusRow
        v-for="(run, index) in rows"
        :key="run.id"
        :run
        :can-cancel
        :delay-ms="Math.min(index, 3) * 20"
        @cancel="emit('cancel', run.id)"
        @details="emit('details', run.id)"
      />
    </div>

    <RunCapacityPanel
      v-if="capacity"
      :capacity
      note-only
      flush
      class="mt-1 shrink-0"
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
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import RunCapacityPanel from '@/platform/queue/components/capacity/RunCapacityPanel.vue'

import QueueStatusRow from './QueueStatusRow.vue'
import type { RunRow } from './queueStatusTypes'

const {
  rows,
  capacity = null,
  canCancel = true,
  above = false,
  alignStart = false,
} = defineProps<{
  rows: RunRow[]
  capacity?: RunCapacity | null
  canCancel?: boolean
  above?: boolean
  alignStart?: boolean
}>()

const emit = defineEmits<{
  cancel: [id: string]
  clearQueue: []
  cancelAll: []
  history: []
  details: [id: string]
  upgrade: []
}>()

const { t } = useI18n()
const queuedCount = computed(
  () => rows.filter((run) => run.status === 'queued').length,
)
/** Failed rows stay visible but are not something "Cancel all" can stop. */
const activeCount = computed(
  () => rows.filter((run) => run.status !== 'failed').length,
)
const hasBulkActions = computed(() => canCancel && activeCount.value > 1)
const footerButtonClass = 'h-7 gap-1.5 hover:text-foreground'
</script>
