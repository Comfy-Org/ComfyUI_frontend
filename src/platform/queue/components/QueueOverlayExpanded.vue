<template>
  <div class="flex w-full flex-col gap-4">
    <QueueOverlayHeader
      :header-title="headerTitle"
      :queued-count="queuedCount"
      @clear-history="$emit('clearHistory')"
      @clear-queued="$emit('clearQueued')"
    />

    <JobFiltersBar
      :selected-job-tab="selectedJobTab"
      :selected-workflow-filter="selectedWorkflowFilter"
      :selected-sort-mode="selectedSortMode"
      :has-failed-jobs="hasFailedJobs"
      :has-held-jobs="flags.workspaceBudgetsHardCapsEnabled && hasHeldJobs"
      @show-assets="$emit('showAssets')"
      @update:selected-job-tab="onUpdateSelectedJobTab"
      @update:selected-workflow-filter="
        $emit('update:selectedWorkflowFilter', $event)
      "
      @update:selected-sort-mode="$emit('update:selectedSortMode', $event)"
    />

    <RunCapacitySection class="px-3" />

    <HeldJobsCard
      v-if="
        flags.workspaceBudgetsHardCapsEnabled &&
        can('project.queue', 'write_own')
      "
      :held-job-ids="heldJobs.map((job) => job.id)"
      :can-resume-all="resumableJobIds.length > 0"
      :result="lastResult"
      @shown="onHeldJobsCardShown"
      @dismiss="onHeldJobsCardDismiss"
      @resume-all="resumeJobs(resumableJobIds, 'all')"
    />

    <div class="relative min-h-0 flex-1">
      <JobAssetsList
        v-model:selected-job-ids="selectedHeldJobIds"
        :displayed-job-groups="displayedJobGroups"
        :held-job-actions="flags.workspaceBudgetsHardCapsEnabled"
        :reserve-selection-bar-space="isSelectionBarShown"
        @resume-item="resumeJobs([$event.id], 'row')"
        @cancel-item="onCancelItemEvent"
        @delete-item="onDeleteItemEvent"
        @view-item="$emit('viewItem', $event)"
        @menu="onMenuItem"
      />
      <HeldJobSelectionBar
        v-if="isSelectionBarShown"
        :count="selectedHeldIds.length"
        :can-resume="
          can('project.queue', 'write_own') &&
          selectedResumableJobIds.length > 0
        "
        @deselect="selectedHeldJobIds = []"
        @resume="resumeSelected"
        @cancel="cancelSelected"
      />
    </div>

    <Menu v-bind="jobMenuProps" :items="jobMenuEntries" />
  </div>
</template>

<script setup lang="ts">
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import { computed, ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import RunCapacitySection from '@/platform/queue/components/capacity/RunCapacitySection.vue'
import {
  heldJobsReason,
  trackHeldJobsEvent,
} from '@/platform/queue/components/heldJobsTelemetry'
import type { JobTab } from '@/platform/queue/composables/jobTabs'
import { useHeldJobResume } from '@/platform/queue/composables/useHeldJobResume'
import { useJobMenu } from '@/platform/queue/composables/useJobMenu'
import type {
  JobGroup,
  JobListItem,
  JobSortMode,
} from '@/platform/queue/presentation/queueDisplay'
import { useSurveyFeatureTracking } from '@/platform/surveys/useSurveyFeatureTracking'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

import HeldJobsCard from './job/HeldJobsCard.vue'
import HeldJobSelectionBar from './job/HeldJobSelectionBar.vue'
import JobAssetsList from './job/JobAssetsList.vue'
import JobFiltersBar from './job/JobFiltersBar.vue'
import QueueOverlayHeader from './QueueOverlayHeader.vue'

const { displayedJobGroups } = defineProps<{
  headerTitle: string
  queuedCount: number
  selectedJobTab: JobTab
  selectedWorkflowFilter: 'all' | 'current'
  selectedSortMode: JobSortMode
  displayedJobGroups: JobGroup[]
  hasFailedJobs: boolean
  hasHeldJobs?: boolean
}>()

const emit = defineEmits<{
  (e: 'showAssets'): void
  (e: 'clearHistory'): void
  (e: 'clearQueued'): void
  (e: 'update:selectedJobTab', value: JobTab): void
  (e: 'update:selectedWorkflowFilter', value: 'all' | 'current'): void
  (e: 'update:selectedSortMode', value: JobSortMode): void
  (e: 'cancelItem', item: JobListItem): void
  (e: 'deleteItem', item: JobListItem): void
  (e: 'viewItem', item: JobListItem): void
}>()

const { flags } = useFeatureFlags()
const { can, canCancelQueue } = useProjectPermissions()
const { resumeJobs, cancelJobs, lastResult, clearResult } = useHeldJobResume()
const selectedHeldJobIds = ref<string[]>([])
const heldJobs = computed(() =>
  displayedJobGroups.flatMap((group) =>
    group.items.filter((item) => item.state === 'held'),
  ),
)

function selectedAmong(jobs: JobListItem[]) {
  const ids = new Set(jobs.map((job) => job.id))
  return selectedHeldJobIds.value.filter((id) => ids.has(id))
}

const resumableJobIds = computed(() =>
  heldJobs.value.filter((job) => job.canResume).map((job) => job.id),
)
const selectedHeldIds = computed(() => selectedAmong(heldJobs.value))
const isSelectionBarShown = computed(
  () =>
    flags.workspaceBudgetsHardCapsEnabled &&
    selectedHeldIds.value.length > 0 &&
    canCancelQueue(),
)
const selectedResumableJobIds = computed(() =>
  selectedAmong(heldJobs.value.filter((job) => job.canResume)),
)

async function resumeSelected() {
  const outcome = await resumeJobs(selectedResumableJobIds.value, 'selected')
  if (!outcome) return
  const resumed = new Set(outcome.resumed)
  selectedHeldJobIds.value = selectedHeldJobIds.value.filter(
    (id) => !resumed.has(id),
  )
}

function onHeldJobsCardShown() {
  trackHeldJobsEvent({
    operation: 'held_jobs',
    stage: 'viewed',
    outcome: 'pending',
    reason: heldJobsReason(heldJobs.value),
    job_count: heldJobs.value.length,
  })
}

function onHeldJobsCardDismiss() {
  if (!lastResult.value) {
    trackHeldJobsEvent({
      operation: 'held_jobs',
      stage: 'dismissed',
      outcome: 'pending',
      job_count: heldJobs.value.length,
    })
  }
  clearResult()
}

async function cancelSelected() {
  const canceled = new Set(await cancelJobs(selectedHeldIds.value))
  selectedHeldJobIds.value = selectedHeldJobIds.value.filter(
    (id) => !canceled.has(id),
  )
}

const currentMenuItem = ref<JobListItem | null>(null)
const {
  menuProps: jobMenuProps,
  show: showJobMenu,
  toggle: toggleJobMenu,
} = usePointMenu()
const { trackFeatureUsed } = useSurveyFeatureTracking('queue-progress-overlay')

const { jobMenuEntries } = useJobMenu(
  () => currentMenuItem.value,
  (item) => emit('viewItem', item),
)
const onCancelItemEvent = (item: JobListItem) => {
  emit('cancelItem', item)
}

const onDeleteItemEvent = (item: JobListItem) => {
  emit('deleteItem', item)
}

const onUpdateSelectedJobTab = (value: JobTab) => {
  trackFeatureUsed()
  if (value === 'OnHold') {
    trackHeldJobsEvent({
      operation: 'held_jobs',
      stage: 'tab_opened',
      outcome: 'pending',
    })
  }
  emit('update:selectedJobTab', value)
}

const onMenuItem = (item: JobListItem, event: Event) => {
  const isSameJob = currentMenuItem.value?.id === item.id
  currentMenuItem.value = item
  if (event.type === 'click' && isSameJob) toggleJobMenu(event)
  else showJobMenu(event)
}
</script>
