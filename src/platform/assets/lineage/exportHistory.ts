import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { delay } from 'es-toolkit'
import { z } from 'zod'

import { startHistoryExport } from '@/platform/assets/lineage/assetLineageApi'
import {
  resolveExportDownload,
  saveAttachmentInBackground,
} from '@/platform/assets/utils/exportDownload'
import type { TaskId } from '@/platform/tasks/services/taskService'
import { taskService } from '@/platform/tasks/services/taskService'

type HistoryExport =
  | { status: 'downloaded' | 'failed' | 'canceled' }
  | { status: 'limited'; retryAfterSeconds: number }

type FinishedTask =
  | { ok: true; task: TaskResponse }
  | { ok: false; error: Error }

const POLL_INTERVAL_MS = 2_000
const MAX_FAILED_POLLS_IN_A_ROW = 5

const historyExportResult = z.object({ export_name: z.string().min(1) })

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

function reportFailure(error: Error): HistoryExport {
  reportError(error, {
    surface: 'assets',
    errorType: 'error_exporting_asset_history',
  })
  return { status: 'failed' }
}

/** Builds the ZIP of one file's history on the server, then downloads it. */
export async function exportHistory(
  assetId: string,
  signal: AbortSignal,
): Promise<HistoryExport> {
  const isCanceled = () => signal.aborted
  const started = await startHistoryExport(assetId, signal)
  if (isCanceled()) return { status: 'canceled' }
  if (started.status === 'limited') return started
  if (started.status !== 'ok') return { status: 'failed' }

  const finished = await waitForTask(started.data.task_id, signal)
  if (!finished || isCanceled()) return { status: 'canceled' }
  if (!finished.ok) return reportFailure(finished.error)

  const { status, result, error_message: reason } = finished.task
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
