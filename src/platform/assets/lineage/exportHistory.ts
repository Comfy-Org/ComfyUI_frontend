import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { delay } from 'es-toolkit'
import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'
import { z } from 'zod'

import { t } from '@/i18n'
import { startHistoryExport } from '@/platform/assets/lineage/assetLineageApi'
import { retryWaitText } from '@/platform/assets/lineage/retryWaitText'
import {
  resolveExportDownload,
  saveAttachmentInBackground,
} from '@/platform/assets/utils/exportDownload'
import type { TaskId } from '@/platform/tasks/services/taskService'
import { taskService } from '@/platform/tasks/services/taskService'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

type FinishedExport = { status: 'downloaded' | 'failed' | 'canceled' }

type RefusedExport =
  | { status: 'failed' }
  | { status: 'limited'; retryAfterSeconds: number }

export interface QueuedExport {
  taskId: TaskId
  workspaceGeneration: number
}

type FinishedTask =
  | { ok: true; task: TaskResponse }
  | { ok: false; error: Error }

/** The most files one export request may name. */
export const MAX_HISTORY_EXPORT_FILES = 50

const POLL_INTERVAL_MS = 2_000
const MAX_FAILED_POLLS_IN_A_ROW = 5

const historyExportResult = z.object({ export_name: z.string().min(1) })

const useFollowedExports = defineStore('followedHistoryExports', () => ({
  exports: shallowReactive(new Set<QueuedExport>()),
}))

function cancelOnServer({ taskId, workspaceGeneration }: QueuedExport) {
  const { workspaceTransitionGeneration } = useWorkspaceIdentity()
  const isStillFollowed = [...useFollowedExports().exports].some(
    (followed) => followed.taskId === taskId,
  )
  if (isStillFollowed || workspaceTransitionGeneration !== workspaceGeneration)
    return
  void taskService.cancelTask(taskId)
}

function isUnfinished({ status }: TaskResponse) {
  return status === 'created' || status === 'running'
}

async function waitForTask(
  taskId: TaskId,
  signal: AbortSignal,
): Promise<FinishedTask | undefined> {
  const isCanceled = () => signal.aborted
  let failedPolls = 0
  while (!isCanceled()) {
    await delay(POLL_INTERVAL_MS)
    if (isCanceled()) return undefined
    const poll = await taskService.getTask(taskId, signal)
    if (poll.ok) {
      failedPolls = 0
      if (!isUnfinished(poll.value)) return { ok: true, task: poll.value }
      continue
    }
    failedPolls += 1
    if (failedPolls >= MAX_FAILED_POLLS_IN_A_ROW) return poll
  }
  return undefined
}

async function followTask(
  queued: QueuedExport,
  signal: AbortSignal,
): Promise<FinishedTask | undefined> {
  const { exports: followed } = useFollowedExports()
  const abandon = () => {
    followed.delete(queued)
    cancelOnServer(queued)
  }
  followed.add(queued)
  signal.addEventListener('abort', abandon, { once: true })
  const finished = await waitForTask(queued.taskId, signal)
  signal.removeEventListener('abort', abandon)
  followed.delete(queued)
  return finished
}

function reportFailure(error: Error): FinishedExport {
  reportError(error, {
    surface: 'assets',
    errorType: 'error_exporting_asset_history',
  })
  return { status: 'failed' }
}

/** Queues a history ZIP. If aborted meanwhile, cancels it once the server names it. */
export async function queueHistoryExport(
  assetIds: string[],
  signal: AbortSignal,
): Promise<
  | { status: 'queued'; queued: QueuedExport }
  | { status: 'canceled' }
  | RefusedExport
> {
  const { workspaceTransitionGeneration } = useWorkspaceIdentity()
  const started = await startHistoryExport(assetIds, signal)
  if (started.status !== 'ok') {
    if (signal.aborted) return { status: 'canceled' }
    return started.status === 'limited' ? started : { status: 'failed' }
  }
  const queued = {
    taskId: started.data.task_id,
    workspaceGeneration: workspaceTransitionGeneration,
  }
  if (!signal.aborted) return { status: 'queued', queued }
  cancelOnServer(queued)
  return { status: 'canceled' }
}

/** Waits for a queued history ZIP, then downloads it. An abort cancels it on the server. */
export async function finishHistoryExport(
  queued: QueuedExport,
  signal: AbortSignal,
): Promise<FinishedExport> {
  const isCanceled = () => signal.aborted
  const finished = await followTask(queued, signal)
  if (!finished || isCanceled()) return { status: 'canceled' }
  if (!finished.ok) return reportFailure(finished.error)

  const { status, result, error_message: reason } = finished.task
  if (status === 'cancelled') return { status: 'canceled' }
  const exported = historyExportResult.safeParse(result)
  if (status !== 'completed' || !exported.success) {
    return reportFailure(
      new Error(`History export task ${status}: ${reason ?? 'no export name'}`),
    )
  }

  const download = await resolveExportDownload(exported.data.export_name)
  if (isCanceled()) return { status: 'canceled' }
  if (!download.ok) return reportFailure(download.error)
  saveAttachmentInBackground(download.url)
  return { status: 'downloaded' }
}

/** Builds one ZIP of these files' history on the server, then downloads it. */
export async function exportHistory(
  assetIds: string[],
  signal: AbortSignal,
): Promise<FinishedExport | RefusedExport> {
  const started = await queueHistoryExport(assetIds, signal)
  if (started.status !== 'queued') return started
  return finishHistoryExport(started.queued, signal)
}

/** What to tell the user when an export was refused or failed. */
export function exportFailureText({
  retryAfterSeconds,
}: {
  status: string
  retryAfterSeconds?: number
}): string {
  if (retryAfterSeconds === undefined) return t('assetLineage.export.failed')
  const limit = t('assetLineage.export.limited')
  if (retryAfterSeconds <= 0) return limit
  return `${limit} ${retryWaitText(retryAfterSeconds)}`
}
