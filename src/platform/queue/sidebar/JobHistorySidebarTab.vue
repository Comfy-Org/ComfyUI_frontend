<template>
  <SidebarTabTemplate
    data-testid="job-history-sidebar"
    :title="$t('queue.jobHistory')"
  >
    <template #tool-buttons>
      <JobHistoryActionsMenu @clear-history="onClearHistory" />
    </template>
    <template #header>
      <div class="overflow-x-auto px-4 pt-2 pb-px">
        <TabList
          :aria-label="$t('queue.jobHistory')"
          :model-value="selectedJobTab"
          @update:model-value="onUpdateSelectedJobTab"
        >
          <Tab v-for="tab in visibleJobTabs" :key="tab" :value="tab">
            {{ t(jobTabLabelKeys[tab]) }}
          </Tab>
        </TabList>
      </div>
      <JobFilterActions
        v-model:selected-workflow-filter="selectedWorkflowFilter"
        v-model:selected-sort-mode="selectedSortMode"
        v-model:search-query="searchQuery"
        class="px-4 pt-2 pb-3"
        :hide-show-assets-action="true"
        :show-search="true"
        :search-placeholder="t('g.searchPlaceholder', { subject: t('g.jobs') })"
      />
      <!-- The state of the queue, apart from the controls that filter the list. -->
      <div
        class="flex h-11 items-center justify-between gap-2 border-t border-border/50 px-4 text-xs/4"
      >
        <RunCapacityMeter
          v-if="capacity"
          text-only
          :capacity
          :queued="queuedCount"
        />
        <span v-else class="truncate text-muted-foreground">{{
          activeQueueSummary
        }}</span>
        <Button
          v-if="canCancelQueue()"
          variant="muted-textonly"
          size="sm"
          class="-mr-2 shrink-0 gap-1.5 hover:text-foreground"
          :disabled="queuedCount === 0"
          @click="clearQueuedWorkflows"
        >
          <i class="icon-[lucide--x] size-3.5" aria-hidden />
          {{ t('sideToolbar.queueProgressOverlay.clearQueueTooltip') }}
        </Button>
      </div>
      <RunCapacitySection note-only class="px-4 pb-4" />
    </template>
    <template #body>
      <div class="flex h-full min-h-0 flex-col">
        <div
          :id="`tabpanel-${selectedJobTab}`"
          role="tabpanel"
          :aria-labelledby="`tab-${selectedJobTab}`"
          class="flex min-h-0 flex-1 flex-col"
        >
          <JobAssetsList
            class="scrollbar-custom min-h-0 flex-1 px-1"
            :displayed-job-groups="displayedJobGroups"
            @cancel-item="onCancelItem"
            @delete-item="onDeleteItem"
            @view-item="onViewItem"
            @menu="onMenuItem"
          />
        </div>
        <Menu v-bind="jobMenuProps" :items="jobMenuEntries" />
        <MediaLightbox
          v-model:active-index="galleryActiveIndex"
          :all-gallery-items="galleryItems"
        />
      </div>
    </template>
  </SidebarTabTemplate>
</template>

<script setup lang="ts">
import { is3DResult } from '@comfyorg/api-client/results/resultItem'
import Button from '@comfyorg/design-system/button/Button'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import Tab from '@comfyorg/design-system/tab/Tab'
import TabList from '@comfyorg/design-system/tab/TabList'
import { computed, defineAsyncComponent, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import SidebarTabTemplate from '@/components/sidebar/tabs/SidebarTabTemplate.vue'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { LOAD3D_VIEWER_DIALOG_PROPS } from '@/extensions/core/load3d/components/load3dViewerDialog'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import RunCapacityMeter from '@/platform/queue/components/capacity/RunCapacityMeter.vue'
import RunCapacitySection from '@/platform/queue/components/capacity/RunCapacitySection.vue'
import { useRunCapacity } from '@/platform/queue/components/capacity/useRunCapacity'
import JobAssetsList from '@/platform/queue/components/job/JobAssetsList.vue'
import JobFilterActions from '@/platform/queue/components/job/JobFilterActions.vue'
import JobHistoryActionsMenu from '@/platform/queue/components/JobHistoryActionsMenu.vue'
import {
  getVisibleJobTabs,
  jobTabLabelKeys,
} from '@/platform/queue/composables/jobTabs'
import type { JobTab } from '@/platform/queue/composables/jobTabs'
import { useJobList } from '@/platform/queue/composables/useJobList'
import { useJobMenu } from '@/platform/queue/composables/useJobMenu'
import { useQueueClearHistoryDialog } from '@/platform/queue/composables/useQueueClearHistoryDialog'
import { useResultGallery } from '@/platform/queue/composables/useResultGallery'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useSurveyFeatureTracking } from '@/platform/surveys/useSurveyFeatureTracking'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useDialogStore } from '@/stores/dialogStore'

const Load3dViewerContent = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/Load3dViewerContent.vue'),
)

const { t, n } = useI18n()
const { canCancelQueue } = useProjectPermissions()
const commandStore = useCommandStore()
const dialogStore = useDialogStore()
const queueStore = useQueueStore()
const { showQueueClearHistoryDialog } = useQueueClearHistoryDialog()
const { wrapWithErrorHandlingAsync } = useErrorHandling()
const { trackFeatureUsed } = useSurveyFeatureTracking('queue-progress-overlay')

const onClearHistory = () => {
  trackFeatureUsed()
  showQueueClearHistoryDialog()
}

const onUpdateSelectedJobTab = (value: JobTab) => {
  trackFeatureUsed()
  selectedJobTab.value = value
}
const {
  selectedJobTab,
  selectedWorkflowFilter,
  selectedSortMode,
  searchQuery,
  hasFailedJobs,
  filteredTasks,
  groupedJobItems,
} = useJobList()

const visibleJobTabs = computed(() =>
  getVisibleJobTabs({ hasFailedJobs: hasFailedJobs.value }),
)

const displayedJobGroups = computed(() => groupedJobItems.value)
const runningCount = computed(() => queueStore.runningTasks.length)
const queuedCount = computed(() => queueStore.pendingTasks.length)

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
const activeQueueSummary = computed(() => {
  if (runningCount.value === 0 && queuedCount.value === 0) {
    return t('sideToolbar.queueProgressOverlay.noActiveJobs')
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

const clearQueuedWorkflows = wrapWithErrorHandlingAsync(async () => {
  trackFeatureUsed()
  await commandStore.execute('Comfy.ClearPendingTasks')
})

const {
  galleryActiveIndex,
  galleryItems,
  onViewItem: openResultGallery,
} = useResultGallery(() => filteredTasks.value)

const onViewItem = wrapWithErrorHandlingAsync(async (item: JobListItem) => {
  trackFeatureUsed()
  const previewOutput = item.taskRef?.previewOutput

  if (previewOutput && is3DResult(previewOutput)) {
    dialogStore.showDialog({
      key: 'asset-3d-viewer',
      title: item.title,
      component: Load3dViewerContent,
      props: {
        modelUrl: previewOutput.url || '',
      },
      dialogComponentProps: LOAD3D_VIEWER_DIALOG_PROPS,
    })
    return
  }

  await openResultGallery(item)
})

const onInspectAsset = (item: JobListItem) => {
  void onViewItem(item)
}

const currentMenuItem = ref<JobListItem | null>(null)
const {
  menuProps: jobMenuProps,
  show: showJobMenu,
  toggle: toggleJobMenu,
} = usePointMenu()

const { jobMenuEntries, cancelJob } = useJobMenu(
  () => currentMenuItem.value,
  onInspectAsset,
)
const onCancelItem = wrapWithErrorHandlingAsync(async (item: JobListItem) => {
  trackFeatureUsed()
  await cancelJob(item)
})

const onDeleteItem = wrapWithErrorHandlingAsync(async (item: JobListItem) => {
  trackFeatureUsed()
  if (!item.taskRef) return
  await queueStore.delete(item.taskRef)
})

const onMenuItem = (item: JobListItem, event: Event) => {
  const isSameJob = currentMenuItem.value?.id === item.id
  currentMenuItem.value = item
  if (event.type === 'click' && isSameJob) toggleJobMenu(event)
  else showJobMenu(event)
}
</script>
