<template>
  <div
    ref="root"
    :class="
      cn(
        'relative inline-flex flex-col',
        alignStart ? 'items-start' : 'items-end',
      )
    "
  >
    <div
      v-if="isActive || outcome"
      class="pointer-events-auto"
      data-testid="queue-status"
      @pointerenter="openFan"
      @pointerleave="scheduleCloseFan"
    >
      <QueueStatusPill
        :label="pillLabel"
        :badge="pillBadge"
        :capacity="gaugeCapacity"
        :progress="soleProgress"
        :expanded="panelOpen"
        :outcome="isActive ? null : outcome"
        :thumb-src="
          !isActive && outcome === 'completed'
            ? recents[0]?.thumbSrc
            : undefined
        "
        :stack="peekDepth"
        :standstill
        @activate="onPillActivate"
      />

      <Transition
        enter-active-class="transition-[translate,scale,opacity] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
        leave-active-class="transition-[translate,scale,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none"
        :enter-from-class="panelHiddenClass"
        :leave-to-class="panelHiddenClass"
      >
        <QueueStatusPanel
          v-if="panelOpen"
          :rows
          :capacity
          :can-cancel
          :above
          :align-start
          :management
          :added="added && paused"
          :style="{ maxHeight: `${availableHeight}px` }"
          @cancel="emit('cancel', $event)"
          @clear-queue="emit('clearQueue')"
          @cancel-all="emit('cancelAll')"
          @history="openHistory"
          @details="emit('details', $event)"
          @upgrade="pinned = true"
          @reorder="(id, index) => emit('reorder', id, index)"
          @pause="emit('pause')"
          @resume="emit('resume')"
          @recover="emit('recover')"
          @discard="emit('discard')"
          @open-workflow="emit('openRunWorkflow', $event)"
          @dismiss="emit('dismissRun', $event)"
        />
      </Transition>
    </div>

    <QueueStatusIdle
      v-else
      v-model:open="idleOpen"
      :label="idleLabel"
      :results="recents"
      :align="alignStart ? 'start' : 'end'"
      @view="onIdleAction(() => emit('view', $event))"
      @open-workflow="onIdleAction(() => emit('openWorkflow', $event))"
      @history="openHistory"
    />
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import {
  onClickOutside,
  onKeyStroke,
  useElementBounding,
  useTimeoutFn,
  useWindowSize,
} from '@vueuse/core'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { RunCapacity } from '@/platform/queue/components/capacity/runCapacity'
import { capacityCountKey } from '@/platform/queue/components/capacity/runCapacity'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

import QueueStatusIdle from './QueueStatusIdle.vue'
import QueueStatusPanel from './QueueStatusPanel.vue'
import QueueStatusPill from './QueueStatusPill.vue'
import type {
  BatchOutcome,
  QueueManagement,
  RecentResult,
  RunRow,
} from './queueStatusTypes'

const HOVER_CLOSE_GRACE_MS = 320
/** The gap to the chip plus the margin kept from the window edge. */
const PANEL_CLEARANCE_PX = 14

const {
  rows,
  recents,
  capacity = null,
  outcome = null,
  canCancel = true,
  above = false,
  alignStart = false,
  management,
  startOpen = false,
} = defineProps<{
  rows: RunRow[]
  recents: RecentResult[]
  /** The parallel-run limit, or null until Cloud reports one. */
  capacity?: RunCapacity | null
  /** How the last batch ended, while its chip lingers. */
  outcome?: BatchOutcome | null
  canCancel?: boolean
  above?: boolean
  alignStart?: boolean
  /** Reorder, pause and recovery; without it the card only lists the runs. */
  management?: QueueManagement
  /** Opens the card by itself, for a queue that came back after a restart. */
  startOpen?: boolean
}>()

const emit = defineEmits<{
  cancel: [id: string]
  clearQueue: []
  cancelAll: []
  history: []
  details: [id: string]
  view: [job: JobListItem]
  openWorkflow: [job: JobListItem]
  dismissOutcome: []
  panelOpen: [open: boolean]
  reorder: [id: string, index: number]
  pause: []
  resume: []
  recover: []
  discard: []
  openRunWorkflow: [id: string]
  dismissRun: [id: string]
}>()

const { t } = useI18n()

/** A click keeps the card open; hovering only fans it out for a look. */
const pinned = ref(startOpen)
const hovered = ref(false)
const added = ref(false)
const idleOpen = ref(false)
const { start: scheduleCloseFan, stop: cancelCloseFan } = useTimeoutFn(
  () => {
    hovered.value = false
  },
  HOVER_CLOSE_GRACE_MS,
  { immediate: false },
)

function openFan(event: PointerEvent) {
  cancelCloseFan()
  if (event.pointerType !== 'touch') hovered.value = true
}

function close() {
  pinned.value = false
  hovered.value = false
  added.value = false
}

const running = computed(() => rows.filter((run) => run.status === 'running'))
const queued = computed(() => rows.filter((run) => run.status === 'queued'))
const activeCount = computed(() => running.value.length + queued.value.length)
const notPutBackCount = computed(
  () => rows.filter((run) => run.status === 'notPutBack').length,
)
const offeredCount = computed(() =>
  management?.recovery?.kind === 'offered' ? management.recovery.count : 0,
)
const isActive = computed(
  () =>
    activeCount.value > 0 ||
    notPutBackCount.value > 0 ||
    offeredCount.value > 0,
)
const paused = computed(() => !!management?.paused && queued.value.length > 0)
const standstill = computed(() => {
  if (running.value.length > 0) return undefined
  if (paused.value || offeredCount.value > 0) return 'paused'
  return queued.value.length === 0 && notPutBackCount.value > 0
    ? 'notPutBack'
    : undefined
})
const panelOpen = computed(
  () => isActive.value && (pinned.value || hovered.value),
)

const root = useTemplateRef('root')
const { top, bottom, update: measure } = useElementBounding(root)
const { height: windowHeight } = useWindowSize()
const availableHeight = computed(
  () =>
    (above ? top.value : windowHeight.value - bottom.value) -
    PANEL_CLEARANCE_PX,
)

/** Upgrade opens the plans over the card, which stays to show the result. */
const OVERLAYS = ['[role=dialog]', '[role=tooltip]', '[role=menu]']
onClickOutside(root, onOutsideClick, { ignore: OVERLAYS })

/** Run on a paused queue adds to the card, so the card stays. */
function onOutsideClick({ target }: Event) {
  const isRun =
    target instanceof Element && target.closest('.queue-button-group')
  if (!(management?.paused && isRun)) close()
}

onKeyStroke('Escape', ({ target }) => {
  if (!panelOpen.value) return
  if (target instanceof Element && target.closest(OVERLAYS.join())) return
  const hadFocus = root.value?.contains(document.activeElement)
  close()
  if (hadFocus) root.value?.querySelector('button')?.focus()
})

/** Dragging the run bar moves the chip without resizing it. */
watch(panelOpen, measure, { flush: 'sync' })

/** Run on a paused queue starts nothing, so the card opens to say why. */
watch(
  () => management?.addedWhilePaused ?? 0,
  (count, previous) => {
    added.value = count > previous
    if (added.value) pinned.value = true
  },
)

watch(
  () => management?.recovery?.kind,
  () => (added.value = false),
)

watch(isActive, (active) => {
  if (!active) close()
})
watch(
  () => panelOpen.value || idleOpen.value,
  (open) => emit('panelOpen', open),
)

/** Folded, the other runs peek out under the chip as a short stack. */
const peekDepth = computed(() =>
  panelOpen.value ? 0 : Math.min(Math.max(activeCount.value - 1, 0), 2),
)

/**
 * With one slot there is nothing to count, so the run's own progress shows.
 * A paused or recovered queue does not wait for a slot, so its own state shows.
 */
const gaugeCapacity = computed(() =>
  capacity && capacity.limit > 1 && capacity.running > 0 && !standstill.value
    ? capacity
    : null,
)
const soleProgress = computed(() =>
  running.value.length === 1 && !gaugeCapacity.value
    ? running.value[0].progress
    : undefined,
)

const queuedLabel = computed(() =>
  t(paused.value ? 'queueStatus.pausedBadge' : 'queueStatus.waitingBadge', {
    count: queued.value.length,
  }),
)
const pillLabel = computed(() => {
  if (!isActive.value && outcome) return t(`queueStatus.${outcome}`)
  if (gaugeCapacity.value)
    return t(capacityCountKey(gaugeCapacity.value), {
      running: gaugeCapacity.value.running,
      limit: gaugeCapacity.value.limit,
    })
  if (running.value.length > 1)
    return t('queueStatus.runningCount', { count: running.value.length })
  if (soleProgress.value !== undefined)
    return t('queueStatus.runningPercent', { percent: soleProgress.value })
  if (offeredCount.value > 0)
    return t('queueStatus.offerBadge', { count: offeredCount.value })
  if (queued.value.length === 0 && notPutBackCount.value > 0)
    return t('queueStatus.notPutBackBadge', { count: notPutBackCount.value })
  return queuedLabel.value
})
const pillBadge = computed(() => {
  const labelCountsOthers =
    running.value.length > 0 || gaugeCapacity.value || offeredCount.value > 0
  if (!labelCountsOthers || queued.value.length === 0) return undefined
  return queuedLabel.value
})
const idleLabel = computed(() =>
  t('sideToolbar.queueProgressOverlay.activeJobsShort', { count: 0 }, 0),
)
const panelHiddenClass = computed(() =>
  cn('scale-[0.98] opacity-0', above ? 'translate-y-2' : '-translate-y-2'),
)

async function onPillActivate() {
  if (isActive.value) {
    if (pinned.value) close()
    else pinned.value = true
    return
  }
  const showResults = outcome === 'completed'
  emit('dismissOutcome')
  if (!showResults) {
    emit('history')
    return
  }
  await nextTick()
  idleOpen.value = true
}

function openHistory() {
  idleOpen.value = false
  close()
  emit('history')
}

function onIdleAction(action: () => void) {
  idleOpen.value = false
  action()
}
</script>
