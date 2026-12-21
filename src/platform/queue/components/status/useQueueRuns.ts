import { useNow, useTimeoutFn } from '@vueuse/core'
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { waitReasonKey } from '@/platform/queue/components/capacity/runCapacity'
import { useWaitReasons } from '@/platform/queue/components/capacity/useRunCapacity'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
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
  const now = useNow({ interval: 1000 })

  const activeJobs = computed(() => getJobs().filter(isActive).reverse())
  const activeIds = computed(() => activeJobs.value.map((job) => job.id))

  const batchIds = reactive(new Set<string>())
  watch(activeIds, (ids) => ids.forEach((id) => batchIds.add(id)), {
    immediate: true,
  })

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

  function runningRow(job: JobListItem): RunRow {
    const progress = Math.round(job.progressTotalPercent ?? 0)
    const startedAt = remembered[job.id]?.startedAt
    return {
      ...baseRow(job),
      status: 'running',
      progress,
      subtitle: formatRunningSubtitle(
        progress,
        startedAt === undefined ? undefined : now.value.getTime() - startedAt,
      ),
    }
  }

  function queuedRow(job: JobListItem, index: number): RunRow {
    const reason = waitReasons.value.get(job.id)
    const position =
      index === 0
        ? t('queueStatus.nextUp')
        : t('queueStatus.queuedPosition', { position: index + 1 })
    return {
      ...baseRow(job),
      status: 'queued',
      held: reason !== undefined,
      subtitle: reason ? t(waitReasonKey(reason)) : position,
    }
  }

  function baseRow(job: JobListItem) {
    return {
      id: job.id,
      title: jobName(job.id) ?? t('g.untitled'),
      progress: 0,
    }
  }

  const rows = computed<RunRow[]>(() => {
    if (activeJobs.value.length === 0) return []
    const failed = getJobs().filter(
      (job) => job.state === 'failed' && batchIds.has(job.id),
    )
    return [
      ...activeJobs.value.filter(isRunning).map(runningRow),
      ...failed.map((job): RunRow => ({
        ...baseRow(job),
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
    const states = getJobs()
      .filter((job) => batchIds.has(job.id))
      .map((job) => job.state)
    if (stoppedByUser.value) return 'cancelled'
    if (states.includes('failed')) return 'failed'
    return states.includes('cancelled') ? 'cancelled' : 'completed'
  }

  watch(
    () => activeIds.value.length,
    (count, previous) => {
      if (count > 0) {
        keepOutcome()
        outcome.value = null
        stoppedByUser.value = false
        return
      }
      if (previous === 0) return
      outcome.value = batchOutcome()
      batchIds.clear()
      lingerOutcome()
    },
  )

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
