<template>
  <div v-show="isVisible" class="pointer-events-none flex w-full justify-end">
    <div
      data-testid="queue-progress-overlay"
      class="pointer-events-auto flex max-h-[60vh] w-[350px] min-w-[310px] flex-col overflow-hidden rounded-lg border transition-colors duration-200 ease-in-out"
      :class="containerClass"
      @mouseenter="isHovered = true"
      @mouseleave="isHovered = false"
    >
      <!-- Expanded state -->
      <QueueOverlayExpanded
        v-if="isExpanded"
        v-model:selected-job-tab="selectedJobTab"
        v-model:selected-workflow-filter="selectedWorkflowFilter"
        v-model:selected-sort-mode="selectedSortMode"
        class="min-h-0 flex-1"
        :header-title="headerTitle"
        :queued-count="queuedCount"
        :displayed-job-groups="displayedJobGroups"
        :has-failed-jobs="hasFailedJobs"
        :has-held-jobs="hasHeldJobs"
        @show-assets="toggleAssetsSidebar"
        @clear-history="onClearHistoryFromMenu"
        @clear-queued="cancelQueuedWorkflows"
        @cancel-item="onCancelItem"
        @delete-item="onDeleteItem"
        @view-item="inspectJobAsset"
      />

      <QueueOverlayActive
        v-else-if="hasActiveJob"
        :total-percent
        :current-node-percent
        :total-percent-formatted
        :current-node-percent-formatted
        :current-node-name
        :running-count="runningCount"
        :queued-count="queuedCount"
        :can-interrupt-all="cancelableRunningJobIds.length > 0"
        :bottom-row-class="bottomRowClass"
        @interrupt-all="interruptAll"
        @clear-queued="cancelQueuedWorkflows"
        @view-all-jobs="viewAllJobs"
      />
    </div>
  </div>

  <MediaLightbox
    v-model:active-index="galleryActiveIndex"
    :all-gallery-items="galleryItems"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useAssetSelectionStore } from '@/platform/assets/stores/useAssetSelectionStore'
import { useQueueProgress } from '@/platform/execution/composables/useQueueProgress'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useRunCapacity } from '@/platform/queue/components/capacity/useRunCapacity'
import QueueOverlayActive from '@/platform/queue/components/QueueOverlayActive.vue'
import QueueOverlayExpanded from '@/platform/queue/components/QueueOverlayExpanded.vue'
import { useJobList } from '@/platform/queue/composables/useJobList'
import { useQueueClearHistoryDialog } from '@/platform/queue/composables/useQueueClearHistoryDialog'
import { useResultGallery } from '@/platform/queue/composables/useResultGallery'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useSurveyFeatureTracking } from '@/platform/surveys/useSurveyFeatureTracking'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useExecutionStore } from '@/stores/executionStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

type OverlayState = 'hidden' | 'active' | 'expanded'

const { expanded, menuHovered } = defineProps<{
  expanded?: boolean
  menuHovered?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:expanded', value: boolean): void
}>()

const { t, n } = useI18n()
const queueStore = useQueueStore()
const { canCancelJob } = useProjectPermissions()
const commandStore = useCommandStore()
const executionStore = useExecutionStore()
const assetsStore = useAssetsStore()
const sidebarTabStore = useSidebarTabStore()
const assetSelectionStore = useAssetSelectionStore()
const { showQueueClearHistoryDialog } = useQueueClearHistoryDialog()
const { wrapWithErrorHandlingAsync } = useErrorHandling()
const { trackFeatureUsed } = useSurveyFeatureTracking('queue-progress-overlay')

const {
  totalPercent,
  totalPercentFormatted,
  currentNodePercent,
  currentNodePercentFormatted,
} = useQueueProgress()
const isHovered = ref(false)
const isOverlayHovered = computed(() => isHovered.value || menuHovered)
const internalExpanded = ref(false)
const isExpanded = computed({
  get: () => (expanded === undefined ? internalExpanded.value : expanded),
  set: (value) => {
    if (expanded === undefined) {
      internalExpanded.value = value
    }
    emit('update:expanded', value)
  },
})

const runningCount = computed(() => queueStore.runningTasks.length)
const cancelableRunningJobIds = computed(() =>
  queueStore.runningTasks
    .filter((task) => canCancelJob(task.job))
    .map((task) => task.jobId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0),
)
const queuedCount = computed(() => queueStore.pendingTasks.length)
const isExecuting = computed(() => !executionStore.isIdle)
const hasActiveJob = computed(() => runningCount.value > 0 || isExecuting.value)

const overlayState = computed<OverlayState>(() => {
  if (isExpanded.value) return 'expanded'
  if (hasActiveJob.value) return 'active'
  return 'hidden'
})

const showBackground = computed(
  () =>
    overlayState.value === 'expanded' ||
    (overlayState.value === 'active' && isOverlayHovered.value),
)

const isVisible = computed(() => overlayState.value !== 'hidden')

const containerClass = computed(() =>
  showBackground.value
    ? 'border-border bg-background shadow-md'
    : 'border-transparent bg-transparent shadow-none',
)

const bottomRowClass = computed(
  () =>
    `flex items-center justify-end gap-4 transition-opacity duration-200 ease-in-out ${
      overlayState.value === 'active' && isOverlayHovered.value
        ? 'opacity-100 pointer-events-auto'
        : 'opacity-0 pointer-events-none'
    }`,
)
const runningJobsLabel = computed(() =>
  t('sideToolbar.queueProgressOverlay.runningJobsLabel', {
    count: n(runningCount.value),
  }),
)
const queuedJobsLabel = computed(() =>
  t('sideToolbar.queueProgressOverlay.queuedJobsLabel', {
    count: n(queuedCount.value),
  }),
)
const capacity = useRunCapacity()
const headerTitle = computed(() => {
  if (!hasActiveJob.value || capacity.value) {
    return t('sideToolbar.queueProgressOverlay.jobQueue')
  }

  if (queuedCount.value === 0) {
    return runningJobsLabel.value
  }

  if (runningCount.value === 0) {
    return queuedJobsLabel.value
  }

  return t('sideToolbar.queueProgressOverlay.runningQueuedSummary', {
    running: runningJobsLabel.value,
    queued: queuedJobsLabel.value,
  })
})

const {
  selectedJobTab,
  selectedWorkflowFilter,
  selectedSortMode,
  hasFailedJobs,
  hasHeldJobs,
  filteredTasks,
  groupedJobItems,
  currentNodeName,
} = useJobList()

const displayedJobGroups = computed(() => groupedJobItems.value)

const onCancelItem = wrapWithErrorHandlingAsync(async (item: JobListItem) => {
  trackFeatureUsed()
  const jobId = item.taskRef?.jobId
  if (!jobId) return

  if (
    item.state === 'running' ||
    item.state === 'initialization' ||
    item.state === 'pending'
  ) {
    // State-agnostic cancel (see api.ts cancelJob for the runtime-parity caveat).
    await queueStore.cancelJob(jobId)
    executionStore.clearInitializationByJobId(jobId)
    await queueStore.update()
  }
})

const onDeleteItem = wrapWithErrorHandlingAsync(async (item: JobListItem) => {
  trackFeatureUsed()
  if (!item.taskRef) return
  await queueStore.delete(item.taskRef)
})

const {
  galleryActiveIndex,
  galleryItems,
  onViewItem: openResultGallery,
} = useResultGallery(() => filteredTasks.value)

const setExpanded = (expanded: boolean) => {
  isExpanded.value = expanded
}

const viewAllJobs = () => {
  trackFeatureUsed()
  setExpanded(true)
}

const toggleAssetsSidebar = () => {
  trackFeatureUsed()
  sidebarTabStore.toggleSidebarTab('assets')
}

const openAssetsSidebar = () => {
  sidebarTabStore.activeSidebarTabId = 'assets'
}

let assetFocusRequest = 0

const focusAssetInSidebar = async (item: JobListItem, request: number) => {
  const task = item.taskRef
  const jobId = task?.jobId
  const preview = task?.previewOutput
  if (!jobId || !preview || request !== assetFocusRequest) return

  const assetId = String(jobId)
  openAssetsSidebar()
  await nextTick()
  const found = await assetsStore.loadOutputAsset(assetId)
  if (!found || request !== assetFocusRequest) return

  assetSelectionStore.setSelection([assetId])
  assetSelectionStore.setLastSelectedAssetId(assetId)
}

const inspectJobAsset = wrapWithErrorHandlingAsync(
  async (item: JobListItem) => {
    const request = ++assetFocusRequest
    trackFeatureUsed()
    await openResultGallery(item)
    await focusAssetInSidebar(item, request)
  },
)

const cancelQueuedWorkflows = wrapWithErrorHandlingAsync(async () => {
  trackFeatureUsed()
  await commandStore.execute('Comfy.ClearPendingTasks')
})

const interruptAll = wrapWithErrorHandlingAsync(async () => {
  trackFeatureUsed()
  const jobIds = cancelableRunningJobIds.value

  if (!jobIds.length) return

  // State-agnostic batch cancel (see api.ts cancelJobs for the runtime-parity caveat).
  await queueStore.cancelJobs(jobIds)
  executionStore.clearInitializationByJobIds(jobIds)
  await queueStore.update()
})

const onClearHistoryFromMenu = () => {
  trackFeatureUsed()
  showQueueClearHistoryDialog()
}
</script>
