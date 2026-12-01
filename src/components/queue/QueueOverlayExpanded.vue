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
      :has-held-jobs="hasHeldJobs"
      @show-assets="$emit('showAssets')"
      @update:selected-job-tab="onUpdateSelectedJobTab"
      @update:selected-workflow-filter="
        $emit('update:selectedWorkflowFilter', $event)
      "
      @update:selected-sort-mode="$emit('update:selectedSortMode', $event)"
    />

    <HeldJobsCard
      v-if="showHeldCard"
      :held-count="heldJobIds.length"
      :can-resume-all="resumableJobIds.length > 0"
      :result="lastResult"
      @dismiss="dismissHeldCard"
      @resume-all="resumeJobs(resumableJobIds)"
    />

    <div class="relative min-h-0 flex-1">
      <JobAssetsList
        v-model:selected-job-ids="selectedHeldJobIds"
        :displayed-job-groups="displayedJobGroups"
        @resume-item="resumeJobs([$event.id])"
        @cancel-item="onCancelItemEvent"
        @delete-item="onDeleteItemEvent"
        @view-item="$emit('viewItem', $event)"
        @menu="onMenuItem"
      />
      <HeldJobSelectionBar
        v-if="selectedResumableJobIds.length"
        :count="selectedResumableJobIds.length"
        @deselect="selectedHeldJobIds = []"
        @resume="resumeSelected"
        @cancel="cancelSelected"
      />
    </div>

    <Menu v-bind="jobMenuProps" :items="jobMenuEntries" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import Menu from '@comfyorg/design-system/menu/Menu'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import type {
  JobGroup,
  JobListItem,
  JobSortMode,
  JobTab
} from '@/composables/queue/useJobList'
import { useHeldJobResume } from '@/components/queue/useHeldJobResume'
import { useJobMenu } from '@/composables/queue/useJobMenu'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useSurveyFeatureTracking } from '@/platform/surveys/useSurveyFeatureTracking'

import QueueOverlayHeader from './QueueOverlayHeader.vue'
import HeldJobSelectionBar from './job/HeldJobSelectionBar.vue'
import HeldJobsCard from './job/HeldJobsCard.vue'
import JobAssetsList from './job/JobAssetsList.vue'
import JobFiltersBar from './job/JobFiltersBar.vue'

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

const { resumeJobs, cancelJobs, lastResult } = useHeldJobResume()
const selectedHeldJobIds = ref<string[]>([])
const heldJobs = computed(() =>
  displayedJobGroups.flatMap((group) =>
    group.items.filter((item) => item.state === 'held')
  )
)
const heldJobIds = computed(() => heldJobs.value.map((item) => item.id))
const resumableJobIds = computed(() =>
  heldJobs.value.filter((item) => item.canResume).map((item) => item.id)
)
const selectedResumableJobIds = computed(() =>
  selectedHeldJobIds.value.filter((id) => resumableJobIds.value.includes(id))
)

const dismissedHeldJobIds = useSafeLocalStorage<string[]>(
  'Comfy.Queue.DismissedHeldJobIds',
  []
)
const showHeldCard = computed(
  () =>
    lastResult.value !== null ||
    heldJobIds.value.some((id) => !dismissedHeldJobIds.value.includes(id))
)

function dismissHeldCard() {
  dismissedHeldJobIds.value = heldJobIds.value
  lastResult.value = null
}

async function resumeSelected() {
  const jobIds = selectedResumableJobIds.value
  selectedHeldJobIds.value = []
  await resumeJobs(jobIds)
}

async function cancelSelected() {
  const jobIds = selectedResumableJobIds.value
  selectedHeldJobIds.value = []
  await cancelJobs(jobIds)
}

const currentMenuItem = ref<JobListItem | null>(null)
const {
  menuProps: jobMenuProps,
  show: showJobMenu,
  toggle: toggleJobMenu
} = usePointMenu()
const { trackFeatureUsed } = useSurveyFeatureTracking('queue-progress-overlay')

const { jobMenuEntries } = useJobMenu(
  () => currentMenuItem.value,
  (item) => emit('viewItem', item)
)
const onCancelItemEvent = (item: JobListItem) => {
  emit('cancelItem', item)
}

const onDeleteItemEvent = (item: JobListItem) => {
  emit('deleteItem', item)
}

const onUpdateSelectedJobTab = (value: JobTab) => {
  trackFeatureUsed()
  emit('update:selectedJobTab', value)
}

const onMenuItem = (item: JobListItem, event: Event) => {
  const isSameJob = currentMenuItem.value?.id === item.id
  currentMenuItem.value = item
  if (event.type === 'click' && isSameJob) toggleJobMenu(event)
  else showJobMenu(event)
}
</script>
