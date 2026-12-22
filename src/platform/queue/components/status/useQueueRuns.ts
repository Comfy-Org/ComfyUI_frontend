import { useNow, useTimeoutFn } from '@vueuse/core'
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WaitReason } from '@/platform/queue/components/capacity/runCapacity'
import { waitReasonKey } from '@/platform/queue/components/capacity/runCapacity'
import { useWaitReasons } from '@/platform/queue/components/capacity/useRunCapacity'
import type {
  JobListItem,
  JobState,
} from '@/platform/queue/presentation/queueDisplay'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { useExecutionStore } from '@/stores/executionStore'

import { formatRunningSubtitle } from './queueStatusFormat'
import {
  readJobMemory,
  resolveJobStart,
  writeJobMemory,
} from './queueStatusJobMemory'
import type { JobMemory, RememberedJob } from './queueStatusJobMemory'
import type { BatchOutcome, RunRow } from './queueStatusTypes'

/** How long the chip says how the batch ended before it goes idle. */
const OUTCOME_LINGER_MS = 3000

const isRunning = ({ state }: JobListItem) =>
  state === 'running' || state === 'initialization'
const isActive = (job: JobListItem) => isRunning(job) || job.state === 'pending'

/** The current batch as rows, and how it ended once it drains. */
export function useQueueRuns(getJobs: () => JobListItem[]) {
  const { t } = useI18n()
  const executionStore = useExecutionStore()
  const waitReasons = useWaitReasons()
  const { canCancelJob } = useProjectPermissions()
  const now = useNow({ interval: 1000 })

  const activeJobs = computed(() => getJobs().filter(isActive).reverse())
  const activeIds = computed(() => activeJobs.value.map((job) => job.id))

  /** Last state of each run in the batch, kept after it leaves the history. */
  const batch = reactive(new Map<string, JobState>())
  function recordBatch() {
    for (const job of getJobs())
      if (isActive(job) || batch.has(job.id)) batch.set(job.id, job.state)
  }
  watch(getJobs, recordBatch, { immediate: true })

  function workflowName(jobId: string): string | undefined {
    const open = executionStore.openWorkflowForJob(jobId)
    if (open) return open.filename
    return executionStore.jobIdToSessionWorkflowPath
      .get(jobId)
      ?.split('/')
      .pop()
      ?.replace(/\.json$/i, '')
  }

  const remembered = reactive<JobMemory>(readJobMemory())
  function remember(id: string, update: RememberedJob) {
    remembered[id] = { ...remembered[id], ...update }
    writeJobMemory(remembered)
  }
  const jobName = (id: string) => workflowName(id) ?? remembered[id]?.name

  watch(
    () => activeIds.value.map((id) => [id, workflowName(id)] as const),
    (named) => {
      for (const [id, name] of named)
        if (name && remembered[id]?.name !== name) remember(id, { name })
    },
    { immediate: true },
  )
  watch(
    () =>
      activeJobs.value
        .filter(isRunning)
        .map((job) => [job.id, job.taskRef?.executionStartTimestamp] as const),
    (running) => {
      for (const [id, serverStart] of running) {
        const startedAt = resolveJobStart({
          serverStart,
          rememberedStart: remembered[id]?.startedAt,
          now: Date.now(),
        })
        if (remembered[id]?.startedAt !== startedAt) remember(id, { startedAt })
      }
    },
    { immediate: true },
  )

  /** With nothing to switch to, marking the run on the canvas is noise. */
  const canSwitchRun = computed(() =>
    activeJobs.value.some((job) => job.canFocus),
  )
  function canvasState(job: JobListItem): RunRow['canvas'] {
    if (job.canFocus) return 'available'
    return job.isOnCanvas && canSwitchRun.value ? 'shown' : undefined
  }

  function runningRow(job: JobListItem): RunRow {
    const progress = Math.round(job.progressTotalPercent ?? 0)
    const startedAt = remembered[job.id]?.startedAt
    return {
      ...baseRow(job.id),
      canCancel: canCancelJob(job.taskRef?.job),
      status: 'running',
      canvas: canvasState(job),
      progress,
      subtitle: formatRunningSubtitle(
        progress,
        startedAt === undefined ? undefined : now.value.getTime() - startedAt,
      ),
    }
  }

  const planHeldIds = computed(() =>
    activeIds.value.filter((id) => waitReasons.value.get(id) === 'plan'),
  )
  /** Only plan waits have a place: other limits also hold runs we cannot see. */
  function heldSubtitle(id: string, reason: WaitReason): string {
    const label = t(waitReasonKey(reason))
    if (reason !== 'plan') return label
    const position = planHeldIds.value.indexOf(id) + 1
    return t('queueStatus.heldPosition', { reason: label, position })
  }

  function queuedRow(job: JobListItem, index: number): RunRow {
    const reason = waitReasons.value.get(job.id)
    const position =
      index === 0
        ? t('queueStatus.nextUp')
        : t('queueStatus.queuedPosition', { position: index + 1 })
    return {
      ...baseRow(job.id),
      canCancel: canCancelJob(job.taskRef?.job),
      status: 'queued',
      held: reason !== undefined,
      subtitle: reason ? heldSubtitle(job.id, reason) : position,
    }
  }

  function baseRow(id: string) {
    return { id, title: jobName(id) ?? t('g.untitled'), progress: 0 }
  }

  const rows = computed<RunRow[]>(() => {
    if (activeJobs.value.length === 0) return []
    const failed = [...batch].filter(([, state]) => state === 'failed')
    return [
      ...activeJobs.value.filter(isRunning).map(runningRow),
      ...failed.map(([id]): RunRow => ({
        ...baseRow(id),
        canCancel: false,
        status: 'failed',
        subtitle: t('queueStatus.failedRow'),
      })),
      ...activeJobs.value.filter((job) => !isRunning(job)).map(queuedRow),
    ]
  })

  const outcome = ref<BatchOutcome | null>(null)
  const stoppedByUser = ref(false)
  const { start: lingerOutcome, stop: keepOutcome } = useTimeoutFn(
    () => {
      outcome.value = null
    },
    OUTCOME_LINGER_MS,
    { immediate: false },
  )

  function batchOutcome(): BatchOutcome {
    const states = [...batch.values()]
    if (stoppedByUser.value) return 'cancelled'
    if (states.includes('failed')) return 'failed'
    return states.includes('cancelled') ? 'cancelled' : 'completed'
  }

  watch(activeIds, (ids, previous) => {
    if (ids.length > 0) {
      keepOutcome()
      outcome.value = null
      if (ids.some((id) => !previous.includes(id))) stoppedByUser.value = false
      return
    }
    if (previous.length === 0) return
    recordBatch()
    outcome.value = batchOutcome()
    batch.clear()
    lingerOutcome()
  })

  function dismissOutcome() {
    keepOutcome()
    outcome.value = null
  }

  /** Stopping the last runs is what the user did last, so it names the end. */
  function markStopped(ids: string[]) {
    if (activeIds.value.every((id) => ids.includes(id)))
      stoppedByUser.value = true
  }

  return { rows, outcome, dismissOutcome, markStopped, jobName }
}
