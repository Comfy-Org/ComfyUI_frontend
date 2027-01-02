<template>
  <div
    data-part="job-filters"
    class="flex items-center justify-between gap-2 px-3"
  >
    <JobFilterTabs
      :selected-job-tab="selectedJobTab"
      :has-failed-jobs="hasFailedJobs"
      :has-held-jobs="hasHeldJobs"
      @update:selected-job-tab="$emit('update:selectedJobTab', $event)"
    />
    <JobFilterActions
      :selected-workflow-filter="selectedWorkflowFilter"
      :selected-sort-mode="selectedSortMode"
      :hide-show-assets-action="hideShowAssetsAction"
      @show-assets="$emit('showAssets')"
      @update:selected-workflow-filter="
        $emit('update:selectedWorkflowFilter', $event)
      "
      @update:selected-sort-mode="$emit('update:selectedSortMode', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import JobFilterActions from '@/platform/queue/components/job/JobFilterActions.vue'
import JobFilterTabs from '@/platform/queue/components/job/JobFilterTabs.vue'
import type { JobTab } from '@/platform/queue/composables/jobTabs'
import type { JobSortMode } from '@/platform/queue/presentation/queueDisplay'

const {
  selectedJobTab,
  selectedWorkflowFilter,
  selectedSortMode,
  hasFailedJobs,
  hasHeldJobs = false,
  hideShowAssetsAction,
} = defineProps<{
  selectedJobTab: JobTab
  selectedWorkflowFilter: 'all' | 'current'
  selectedSortMode: JobSortMode
  hasFailedJobs: boolean
  hasHeldJobs?: boolean
  hideShowAssetsAction?: boolean
}>()

defineEmits<{
  (e: 'showAssets'): void
  (e: 'update:selectedJobTab', value: JobTab): void
  (e: 'update:selectedWorkflowFilter', value: 'all' | 'current'): void
  (e: 'update:selectedSortMode', value: JobSortMode): void
}>()
</script>
