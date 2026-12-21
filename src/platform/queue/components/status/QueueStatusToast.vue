<template>
  <QueueStatus
    :rows
    :recents
    :capacity
    :outcome
    :can-cancel="canCancelQueue()"
    :above
    :align-start
    @cancel="cancelRuns([$event])"
    @clear-queue="cancelRuns(idsWith('queued'))"
    @cancel-all="cancelRuns([...idsWith('running'), ...idsWith('queued')])"
    @history="openHistory"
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
import { isVideoResult } from '@comfyorg/api-client/results/resultItem'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import MediaLightbox from '@/components/sidebar/tabs/queue/MediaLightbox.vue'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { loadJobWorkflow } from '@/platform/queue/actions/loadJobWorkflow'
import { useRunCapacity } from '@/platform/queue/components/capacity/useRunCapacity'
import { useJobList } from '@/platform/queue/composables/useJobList'
import { useResultGallery } from '@/platform/queue/composables/useResultGallery'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useApp } from '@/scripts/appInstance'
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
const { canCancelQueue } = useProjectPermissions()
const { wrapWithErrorHandlingAsync } = useErrorHandling()
const { jobItems } = useJobList()
const capacity = useRunCapacity()
const { rows, outcome, dismissOutcome, markStopped, jobName } = useQueueRuns(
  () => jobItems.value,
)

const idsWith = (status: RunRow['status']) =>
  rows.value.filter((run) => run.status === status).map((run) => run.id)

const cancelRuns = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
  if (jobIds.length === 0) return
  if (jobIds.length === 1) await queueStore.cancelJob(jobIds[0])
  else await queueStore.cancelJobs(jobIds)
  markStopped(jobIds)
  executionStore.clearInitializationByJobIds(jobIds)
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

const recents = computed<RecentResult[]>(() =>
  recentJobs.value.map((job) => {
    const output = job.taskRef?.previewOutput
    const count = job.taskRef?.outputsCount ?? 0
    const outputs =
      count > 1 ? t('queueStatus.outputsCount', { count }, count) : undefined
    return {
      id: job.id,
      job,
      name:
        jobName(job.id) ??
        (output?.display_name?.trim() || output?.filename || job.title),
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

function openHistory() {
  sidebarTabStore.activeSidebarTabId = 'job-history'
}
</script>
