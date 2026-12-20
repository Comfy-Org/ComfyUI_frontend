<template>
  <div
    ref="scrollContainer"
    :tabindex="hasJobRows ? 0 : -1"
    :role="hasJobRows ? 'region' : undefined"
    :aria-label="hasJobRows ? $t('g.jobs') : undefined"
    v-bind="$attrs"
    data-testid="job-assets-list"
    :class="
      cn('h-full overflow-y-auto', reserveSelectionBarSpace ? 'pb-18' : 'pb-4')
    "
    @scroll="onListScroll"
  >
    <div :style="virtualWrapperStyle">
      <template v-for="{ row, virtualItem } in virtualRows" :key="row.key">
        <div
          v-if="row.type === 'header'"
          class="px-3 pb-2 text-xs leading-none text-muted-foreground"
          :style="getVirtualRowStyle(virtualItem)"
        >
          {{ row.label }}
        </div>
        <div
          v-else-if="row.type === 'job'"
          class="px-3"
          :style="getVirtualRowStyle(virtualItem)"
        >
          <div
            :data-job-id="row.job.id"
            class="h-12"
            @mouseenter="onJobEnter(row.job, $event)"
            @mouseleave="onJobLeave(row.job.id)"
          >
            <AssetsListItem
              :class="
                cn(
                  'size-full shrink-0 cursor-default text-foreground transition-colors hover:bg-accent',
                  row.job.state === 'running' && 'bg-secondary',
                  row.job.isFocused && 'ring-1 ring-primary ring-inset',
                  row.job.canFocus && 'cursor-pointer',
                  getDraggableOutput(row.job) && 'cursor-grab',
                )
              "
              :draggable="!!getDraggableOutput(row.job)"
              :preview-url="getJobPreviewUrl(row.job)"
              :is-video-preview="isVideoPreviewJob(row.job)"
              :preview-alt="row.job.title"
              :icon-name="row.job.iconName ?? iconForJobState(row.job.state)"
              :icon-class="getJobIconClass(row.job)"
              :primary-text="row.job.title"
              :secondary-text="row.job.meta"
              :progress-total-percent="row.job.progressTotalPercent"
              :progress-current-percent="row.job.progressCurrentPercent"
              @dragstart="onJobDragStart(row.job, $event)"
              @contextmenu.prevent.stop="$emit('menu', row.job, $event)"
              @dblclick.stop="emitViewItem(row.job)"
              @preview-click="emitViewItem(row.job)"
              @click.stop="focusJob(row.job)"
            >
              <template v-if="canSelectHeld(row.job)" #leading>
                <Checkbox
                  :model-value="selectedJobIds.includes(row.job.id)"
                  :aria-label="t('queue.held.select')"
                  @click.stop
                  @update:model-value="toggleSelected(row.job.id, $event)"
                />
              </template>
              <template v-if="hoveredJobId === row.job.id" #actions>
                <Button
                  v-if="isCancelable(row.job)"
                  variant="destructive"
                  size="icon"
                  :aria-label="t('g.cancel')"
                  @click.stop="emitCancelItem(row.job)"
                >
                  <i class="icon-[lucide--x]" />
                </Button>
                <Button
                  v-else-if="isFailedDeletable(row.job)"
                  variant="destructive"
                  size="icon"
                  :aria-label="t('g.delete')"
                  @click.stop="emitDeleteItem(row.job)"
                >
                  <i class="icon-[lucide--trash-2]" />
                </Button>
                <Button
                  v-else-if="canResumeHeld(row.job)"
                  variant="muted-textonly"
                  size="sm"
                  @click.stop="emit('resumeItem', row.job)"
                >
                  {{ t('queue.held.resume') }}
                </Button>
                <Button
                  v-else-if="row.job.state === 'completed'"
                  variant="textonly"
                  size="sm"
                  @click.stop="emitCompletedViewItem(row.job)"
                >
                  {{ t('menuLabels.View') }}
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  :aria-label="t('g.more')"
                  @click.stop="$emit('menu', row.job, $event)"
                >
                  <i class="icon-[lucide--ellipsis]" />
                </Button>
              </template>
            </AssetsListItem>
          </div>
        </div>
      </template>
    </div>
  </div>

  <JobDetailsHoverPopover
    :open="isDetailsOpen && !!activeDetails && !!activeRowElement"
    :job-id="activeDetails?.jobId"
    :workflow-id="activeDetails?.workflowId"
    :reference-element="activeRowElement"
    @content-enter="onPopoverEnter"
    @content-leave="onPopoverLeave"
    @update:open="onPopoverOpenChange"
  />
</template>

<script setup lang="ts">
import type { VirtualItem } from '@tanstack/vue-virtual'
import type { CSSProperties } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useI18n } from 'vue-i18n'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import JobDetailsHoverPopover from '@/platform/queue/components/job/JobDetailsHoverPopover.vue'
import Button from '@comfyorg/design-system/button/Button'
import Checkbox from '@comfyorg/design-system/checkbox/Checkbox'
import type {
  JobGroup,
  JobListItem,
} from '@/platform/queue/presentation/queueDisplay'
import { resultItemPreviewUrl } from '@/utils/resultItemUrl'
import {
  isImageResult,
  isVideoResult,
} from '@comfyorg/api-client/results/resultItem'
import AssetsListItem from '@/platform/assets/components/AssetsListItem.vue'
import {
  isDraggableResultItem,
  startResultItemDrag,
} from '@/platform/assets/utils/assetDragUtil'
import { cn } from '@comfyorg/tailwind-utils'
import {
  iconForJobState,
  isActiveJobState,
} from '@/platform/queue/presentation/queueDisplay'
import { useExecutionStore } from '@/stores/executionStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'

import { buildVirtualJobRows } from './buildVirtualJobRows'
import type { VirtualJobRow } from './buildVirtualJobRows'

const HEADER_ROW_HEIGHT = 20
const GROUP_ROW_GAP = 16
const JOB_ROW_HEIGHT = 48
const DETAILS_SHOW_DELAY_MS = 200
const DETAILS_HIDE_DELAY_MS = 150

defineOptions({
  inheritAttrs: false,
})

const {
  displayedJobGroups,
  heldJobActions = false,
  reserveSelectionBarSpace = false,
} = defineProps<{
  displayedJobGroups: JobGroup[]
  heldJobActions?: boolean
  reserveSelectionBarSpace?: boolean
}>()

const selectedJobIds = defineModel<string[]>('selectedJobIds', {
  default: () => [],
})

const emit = defineEmits<{
  (e: 'resumeItem', item: JobListItem): void
  (e: 'cancelItem', item: JobListItem): void
  (e: 'deleteItem', item: JobListItem): void
  (e: 'menu', item: JobListItem, ev: MouseEvent): void
  (e: 'viewItem', item: JobListItem): void
}>()

const { t } = useI18n()
const { can, canCancelQueue, canCancelJob, canDeleteJob } =
  useProjectPermissions()
const scrollContainer = ref<HTMLElement | null>(null)
const hoveredJobId = ref<string | null>(null)
const activeRowElement = ref<HTMLElement | null>(null)
const activeDetails = ref<{ jobId: string; workflowId?: string } | null>(null)
const isDetailsOpen = ref(false)
const hideTimer = ref<number | null>(null)
const hideTimerJobId = ref<string | null>(null)
const showTimer = ref<number | null>(null)
const flatRows = computed(() => buildVirtualJobRows(displayedJobGroups))
const hasJobRows = computed(() =>
  flatRows.value.some((row) => row.type === 'job'),
)
const virtualizer = useVirtualizer({
  get count(): number {
    return flatRows.value.length
  },
  getItemKey(index: number) {
    return flatRows.value[index]?.key ?? index
  },
  estimateSize(index: number) {
    const row = flatRows.value[index]
    return row ? getRowHeight(row, index, flatRows.value) : JOB_ROW_HEIGHT
  },
  getScrollElement() {
    return scrollContainer.value
  },
  overscan: 12,
})
const virtualRows = computed(() => {
  const rows = flatRows.value
  return virtualizer.value
    .getVirtualItems()
    .flatMap((virtualItem: VirtualItem) => {
      const row = rows[virtualItem.index]
      return row ? [{ row, virtualItem }] : []
    })
})
const virtualWrapperStyle = computed<CSSProperties>(() => ({
  position: 'relative',
  width: '100%',
  ...(flatRows.value.length > 0 && {
    height: `${virtualizer.value.getTotalSize()}px`,
  }),
}))
function getVirtualRowStyle(virtualItem: VirtualItem): CSSProperties {
  return {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: `${virtualItem.size}px`,
    transform: `translateY(${virtualItem.start}px)`,
    overflowAnchor: 'none',
  }
}

function getRowHeight(
  row: VirtualJobRow,
  index: number,
  rows: VirtualJobRow[],
): number {
  if (row.type === 'header') {
    return HEADER_ROW_HEIGHT
  }

  return (
    JOB_ROW_HEIGHT + (rows[index + 1]?.type === 'header' ? GROUP_ROW_GAP : 0)
  )
}

function onListScroll() {
  hoveredJobId.value = null
  resetActiveDetails()
}

function clearPopoverAnchor() {
  activeRowElement.value = null
}

function clearHideTimer() {
  if (hideTimer.value !== null) {
    clearTimeout(hideTimer.value)
    hideTimer.value = null
  }
  hideTimerJobId.value = null
}

function clearShowTimer() {
  if (showTimer.value !== null) {
    clearTimeout(showTimer.value)
    showTimer.value = null
  }
}

function clearHoverTimers() {
  clearHideTimer()
  clearShowTimer()
}

function resetActiveDetails() {
  clearHoverTimers()
  isDetailsOpen.value = false
  activeDetails.value = null
  clearPopoverAnchor()
}

function hasDisplayedJob(jobId: string) {
  return displayedJobGroups.some((group) =>
    group.items.some((item) => item.id === jobId),
  )
}

function scheduleDetailsShow(nextActive: {
  jobId: string
  workflowId?: string
}) {
  clearShowTimer()
  showTimer.value = window.setTimeout(() => {
    showTimer.value = null
    if (!hasDisplayedJob(nextActive.jobId)) return

    activeDetails.value = nextActive
    isDetailsOpen.value = true
  }, DETAILS_SHOW_DELAY_MS)
}

function showDetailsNow(nextActive: { jobId: string; workflowId?: string }) {
  clearHoverTimers()
  if (!hasDisplayedJob(nextActive.jobId)) return

  activeDetails.value = nextActive
  isDetailsOpen.value = true
}

function scheduleDetailsHide(jobId?: string) {
  if (!jobId) return

  clearShowTimer()
  if (hideTimerJobId.value && hideTimerJobId.value !== jobId) {
    return
  }

  clearHideTimer()
  hideTimerJobId.value = jobId
  hideTimer.value = window.setTimeout(() => {
    const currentActive = activeDetails.value
    if (currentActive?.jobId === jobId) {
      isDetailsOpen.value = false
    }
    hideTimer.value = null
    hideTimerJobId.value = null
  }, DETAILS_HIDE_DELAY_MS)
}

function onJobLeave(jobId: string) {
  if (hoveredJobId.value === jobId) {
    hoveredJobId.value = null
  }
  scheduleDetailsHide(jobId)
}

function onJobEnter(job: JobListItem, event: MouseEvent) {
  hoveredJobId.value = job.id

  const rowElement = event.currentTarget
  if (!(rowElement instanceof HTMLElement)) return

  activeRowElement.value = rowElement
  const nextActive = {
    jobId: job.id,
    workflowId: job.taskRef?.workflowId,
  }

  if (isDetailsOpen.value && activeDetails.value?.jobId === job.id) {
    clearHoverTimers()
    return
  }

  const isSwitchingVisibleDetails = isDetailsOpen.value
  const showDetails = isSwitchingVisibleDetails
    ? showDetailsNow
    : scheduleDetailsShow

  showDetails(nextActive)
}

function toggleSelected(jobId: string, selected: boolean | 'indeterminate') {
  const others = selectedJobIds.value.filter((id) => id !== jobId)
  selectedJobIds.value = selected === true ? [...others, jobId] : others
}

function isCancelable(job: JobListItem) {
  return (
    canCancelJob(job.taskRef?.job) &&
    job.showClear !== false &&
    isActiveJobState(job.state)
  )
}

function isFailedDeletable(job: JobListItem) {
  return (
    canDeleteJob(job.taskRef?.job) &&
    job.showClear !== false &&
    (job.state === 'failed' || job.state === 'cancelled')
  )
}

function canSelectHeld(job: JobListItem) {
  return (
    heldJobActions &&
    canCancelQueue() &&
    canCancelJob(job.taskRef?.job) &&
    job.state === 'held'
  )
}

function canResumeHeld(job: JobListItem) {
  return heldJobActions && can('project.queue', 'write_own') && job.canResume
}

function getPreviewOutput(job: JobListItem) {
  return job.taskRef?.previewOutput
}

function getJobPreviewUrl(job: JobListItem) {
  const preview = getPreviewOutput(job)
  if (preview && (isImageResult(preview) || isVideoResult(preview))) {
    return resultItemPreviewUrl(preview)
  }
  return job.iconImageUrl
}

function isVideoPreviewJob(job: JobListItem) {
  const preview = getPreviewOutput(job)
  return job.state === 'completed' && !!preview && isVideoResult(preview)
}

function isPreviewableCompletedJob(job: JobListItem) {
  return job.state === 'completed' && !!getPreviewOutput(job)
}

function getDraggableOutput(job: JobListItem) {
  const preview = getPreviewOutput(job)
  return job.state === 'completed' && preview && isDraggableResultItem(preview)
    ? preview
    : undefined
}

function onJobDragStart(job: JobListItem, event: DragEvent) {
  const output = getDraggableOutput(job)
  if (!output) return
  resetActiveDetails()
  startResultItemDrag(event, output)
}

const executionStore = useExecutionStore()

async function focusJob(job: JobListItem) {
  if (!job.canFocus || executionStore.focusJob(job.id)) return
  const workflow = executionStore.openWorkflowForJob(job.id)
  if (!workflow) return
  const opened = await useWorkflowService().openWorkflow(workflow, {
    initiator: 'user',
  })
  if (opened) executionStore.focusJob(job.id)
}

function emitViewItem(job: JobListItem) {
  if (isPreviewableCompletedJob(job)) {
    resetActiveDetails()
    emit('viewItem', job)
  }
}

function emitCompletedViewItem(job: JobListItem) {
  resetActiveDetails()
  emit('viewItem', job)
}

function emitCancelItem(job: JobListItem) {
  resetActiveDetails()
  emit('cancelItem', job)
}

function emitDeleteItem(job: JobListItem) {
  resetActiveDetails()
  emit('deleteItem', job)
}

function onPopoverEnter() {
  clearHoverTimers()
}

function onPopoverLeave() {
  scheduleDetailsHide(activeDetails.value?.jobId)
}

function onPopoverOpenChange(open: boolean) {
  if (!open) {
    resetActiveDetails()
  }
}

function getJobIconClass(job: JobListItem): string | undefined {
  const iconName = job.iconName ?? iconForJobState(job.state)
  if (!job.iconImageUrl && iconName === iconForJobState('pending')) {
    return 'animate-spin'
  }
  return undefined
}

watch(
  () => displayedJobGroups,
  () => {
    const currentActive = activeDetails.value
    if (!currentActive) return

    if (!hasDisplayedJob(currentActive.jobId)) {
      resetActiveDetails()
    }
  },
)

onBeforeUnmount(resetActiveDetails)
</script>
