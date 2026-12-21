<template>
  <div
    ref="list"
    class="flex max-h-[min(60vh,26rem)] min-h-14 flex-col gap-1.5 overflow-y-auto *:shrink-0"
    data-testid="queue-status-panel-rows"
  >
    <QueueStatusRow
      v-for="(run, index) in settledRows"
      :key="run.id"
      :run
      :can-cancel
      :delay-ms="Math.min(index, 3) * 20"
      @cancel="emit('cancel', run.id)"
      @details="emit('details', run.id)"
      @open-workflow="emit('openWorkflow', run.id)"
      @dismiss="emit('dismiss', run.id)"
    />
    <QueueStatusQueueBar
      v-if="
        management?.canPause && !management.recovery && queuedRows.length > 0
      "
      :count="queuedRows.length"
      :paused="management.paused"
      @pause="emit('pause')"
      @resume="emit('resume')"
    />
    <QueueStatusRow
      v-for="(run, index) in queuedRows"
      :key="run.id"
      data-queued-row
      :run
      :can-cancel
      :handle="canReorder ? (management?.handle ?? 'grip') : undefined"
      :position="index + 1"
      :can-run-next="canReorder && index > 0"
      :motion="rowMotion(index)"
      :style="rowStyle(index)"
      :delay-ms="Math.min(settledRows.length + index, 3) * 20"
      @cancel="emit('cancel', run.id)"
      @grab="startDrag($event, index)"
      @step="stepHandle($event, index, run.id)"
      @run-next="move(index, 0)"
    />
  </div>
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, useTemplateRef, watch } from 'vue'

import { useSubgraphIoReorder } from '@/components/graph/subgraph/useSubgraphIoReorder'

import QueueStatusQueueBar from './QueueStatusQueueBar.vue'
import QueueStatusRow from './QueueStatusRow.vue'
import type { QueueManagement, RunRow } from './queueStatusTypes'

const { settledRows, queuedRows, canCancel, management } = defineProps<{
  /** Running and ended runs, which keep their place. */
  settledRows: RunRow[]
  queuedRows: RunRow[]
  canCancel: boolean
  management?: QueueManagement
}>()

const emit = defineEmits<{
  cancel: [id: string]
  details: [id: string]
  openWorkflow: [id: string]
  dismiss: [id: string]
  pause: []
  resume: []
  /** The run and its new place among the waiting runs, from 0. */
  reorder: [run: RunRow, index: number]
}>()

const canReorder = computed(
  () => !!management?.canReorder && queuedRows.length > 1,
)
const list = useTemplateRef('list')

function move(from: number, to: number) {
  emit('reorder', queuedRows[from], to)
}

const { draggingIndex, rowStyle, startDrag, stepWithKeyboard, cancelDrag } =
  useSubgraphIoReorder(
    () => [
      ...(list.value?.querySelectorAll<HTMLElement>('[data-queued-row]') ?? []),
    ],
    list,
    () => ({ first: 0, last: queuedRows.length - 1 }),
    move,
  )

watch(() => queuedRows.map((run) => run.id).join(), cancelDrag)

function rowMotion(index: number) {
  if (draggingIndex.value === undefined) return undefined
  return draggingIndex.value === index ? 'dragged' : 'shifting'
}

async function stepHandle(event: KeyboardEvent, index: number, id: string) {
  if (!stepWithKeyboard(event, index)) return
  await nextTick()
  list.value
    ?.querySelector<HTMLElement>(`[data-reorder-handle="${CSS.escape(id)}"]`)
    ?.focus()
}

useEventListener(
  window,
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || draggingIndex.value === undefined) return
    event.stopPropagation()
    cancelDrag()
  },
  { capture: true },
)
</script>
