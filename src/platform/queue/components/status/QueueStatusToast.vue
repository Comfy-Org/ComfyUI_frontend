<template>
  <QueueStatus
    :rows
    :recents
    :capacity
    :outcome
    :above
    :align-start
    @cancel="cancelRuns([$event])"
    @clear-queue="cancelRuns(idsWith('queued'))"
    @cancel-all="cancelRuns([...idsWith('running'), ...idsWith('queued')])"
    @history="openHistory"
    @details="openRunDetails"
    @show-on-canvas="showOnCanvas"
    @view="onViewItem"
    @open-workflow="openWorkflow"
    @dismiss-outcome="dismissOutcome"
    @panel-open="emit('panelOpen', $event)"
  />
  <MediaLightbox
    v-model:active-index="galleryActiveIndex"
    :all-gallery-items="galleryItems"
  />
</template>

<script setup lang="ts">
import type { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { isVideoResult } from '@comfyorg/api-client/results/resultItem'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { loadJobWorkflow } from '@/platform/queue/actions/loadJobWorkflow'
import { showJobOnCanvas } from '@/platform/queue/actions/showJobOnCanvas'
import { useRunCapacity } from '@/platform/queue/components/capacity/useRunCapacity'
import { useJobErrorReporting } from '@/platform/queue/composables/useJobErrorReporting'
import { useJobList } from '@/platform/queue/composables/useJobList'
import { useResultGallery } from '@/platform/queue/composables/useResultGallery'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useApp } from '@/scripts/appInstance'
import { useDialogService } from '@/services/dialogService'
import { useExecutionStore } from '@/stores/executionStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { formatShortMonthDay, isToday } from '@/utils/dateTimeUtil'
import { resultItemPreviewUrl } from '@/utils/resultItemUrl'

import QueueStatus from './QueueStatus.vue'
import type { RecentResult, RunRow } from './queueStatusTypes'
import { useQueueRuns } from './useQueueRuns'

const RECENT_RESULT_LIMIT = 4

const { above = false, alignStart = false } = defineProps<{
  above?: boolean
  alignStart?: boolean
}>()
const emit = defineEmits<{ panelOpen: [open: boolean] }>()

const { t, locale } = useI18n()
const queueStore = useQueueStore()
const executionStore = useExecutionStore()
const sidebarTabStore = useSidebarTabStore()
const { wrapWithErrorHandlingAsync } = useErrorHandling()
const { jobItems } = useJobList()
const capacity = useRunCapacity()
const { rows, outcome, dismissOutcome, markStopped, jobName } = useQueueRuns(
  () => jobItems.value,
)

const idsWith = (status: RunRow['status']) =>
  rows.value
    .filter((run) => run.status === status && run.canCancel)
    .map((run) => run.id)

/** Cancels the runs and returns the ones the server confirmed. */
async function requestCancel(jobIds: string[]): Promise<string[]> {
  if (jobIds.length > 1)
    return (await queueStore.cancelJobs(jobIds))?.cancelled ?? []
  const result = await queueStore.cancelJob(jobIds[0])
  return result?.cancelled ? jobIds : []
}

const cancelRuns = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
  if (jobIds.length === 0) return
  const canceled = await requestCancel(jobIds)
  markStopped(canceled)
  executionStore.clearInitializationByJobIds(canceled)
  await queueStore.update()
})

const recentJobs = computed(() =>
  jobItems.value
    .filter((job) => job.state === 'completed')
    .slice(0, RECENT_RESULT_LIMIT),
)

function finishedAt(job: JobListItem): string | undefined {
  const at = job.taskRef?.executionEndTimestamp ?? job.taskRef?.createTime
  if (!at) return undefined
  const time = new Intl.DateTimeFormat(locale.value, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(at)
  return isToday(at)
    ? time
    : `${formatShortMonthDay(at, locale.value)}, ${time}`
}

function outputName({ taskRef, title }: JobListItem): string {
  const output = taskRef?.previewOutput
  return output?.display_name?.trim() || output?.filename || title
}

function outputsLabel(count: number): string | undefined {
  return count > 1 ? t('queueStatus.outputsCount', { count }, count) : undefined
}

const recents = computed<RecentResult[]>(() =>
  recentJobs.value.map((job) => {
    const output = job.taskRef?.previewOutput
    const outputs = outputsLabel(job.taskRef?.outputsCount ?? 0)
    return {
      id: job.id,
      job,
      name: jobName(job.id) ?? outputName(job),
      meta: [finishedAt(job), outputs].filter(Boolean).join(' · '),
      thumbSrc: output && resultItemPreviewUrl(output),
      isVideo: !!output && isVideoResult(output),
    }
  }),
)

const {
  galleryActiveIndex,
  galleryItems,
  onViewItem: openGallery,
} = useResultGallery(() => recentJobs.value.flatMap((job) => job.taskRef ?? []))
const onViewItem = wrapWithErrorHandlingAsync(openGallery)

const openWorkflow = wrapWithErrorHandlingAsync(async (job: JobListItem) => {
  if (job.taskRef) await loadJobWorkflow(job.taskRef, useApp())
})

const showOnCanvas = wrapWithErrorHandlingAsync(showJobOnCanvas)

const failedTask = shallowRef<TaskItemImpl | null>(null)
const { errorMessageValue, reportJobError } = useJobErrorReporting({
  taskForJob: computed(() => failedTask.value),
  copyToClipboard: useCopyToClipboard().copyToClipboard,
  dialog: useDialogService(),
})

/** Shows the error of that run, or Job history when Cloud sent no error. */
function openRunDetails(id: string) {
  failedTask.value =
    jobItems.value.find((job) => job.id === id)?.taskRef ?? null
  if (failedTask.value?.executionError || errorMessageValue.value)
    reportJobError()
  else openHistory()
}

function openHistory() {
  sidebarTabStore.activeSidebarTabId = 'job-history'
}
</script>
