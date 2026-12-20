import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import type { TaskResponse } from '@comfyorg/api-client/taskSchema'
import { zTaskResponse } from '@comfyorg/api-client/taskSchema'
import { api } from '@/scripts/api'
import { toError } from '@comfyorg/shared-frontend-utils/errorUtil'

const TASKS_ENDPOINT = '/tasks'

const zDownloadFileResult = z.object({
  success: z.boolean(),
  file_path: z.string().optional(),
  bytes_downloaded: z.number().optional(),
  content_type: z.string().optional(),
  hash: z.string().optional(),
  filename: z.string().optional(),
  asset_id: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  error: z.string().optional(),
})

export type TaskResult<T> = { ok: true; value: T } | { ok: false; error: Error }
export type DownloadFileResult = z.infer<typeof zDownloadFileResult>

export function parseDownloadFileResult(
  result: unknown,
): DownloadFileResult | undefined {
  const parsed = zDownloadFileResult.safeParse(result)
  return parsed.success ? parsed.data : undefined
}

export type CancelTaskOutcome = 'cancelling' | 'missing' | 'not-cancellable'

export type TaskId = string

export class TaskNotFoundError extends Error {
  constructor(taskId: TaskId) {
    super(`Task not found: ${taskId}`)
    this.name = 'TaskNotFoundError'
  }
}

function createTaskService() {
  async function getTask(taskId: TaskId): Promise<TaskResult<TaskResponse>> {
    try {
      const res = await api.fetchApi(
        `${TASKS_ENDPOINT}/${encodeURIComponent(taskId)}`,
      )

      if (!res.ok) {
        return {
          ok: false,
          error:
            res.status === 404
              ? new TaskNotFoundError(taskId)
              : new Error(`Failed to get task ${taskId}: ${res.status}`),
        }
      }

      const data: unknown = await res.json()
      const result = zTaskResponse.safeParse(data)

      if (!result.success) {
        return {
          ok: false,
          error: new Error(fromZodError(result.error).message),
        }
      }

      return { ok: true, value: result.data }
    } catch (error) {
      return { ok: false, error: toError(error) }
    }
  }

  async function cancelTask(
    taskId: TaskId,
  ): Promise<TaskResult<CancelTaskOutcome>> {
    try {
      const res = await api.fetchApi(
        `${TASKS_ENDPOINT}/${encodeURIComponent(taskId)}`,
        { method: 'DELETE' },
      )
      if (res.status === 404) return { ok: true, value: 'missing' }
      if (res.status === 409) return { ok: true, value: 'not-cancellable' }
      if (!res.ok) {
        return {
          ok: false,
          error: new Error(`Failed to cancel task ${taskId}: ${res.status}`),
        }
      }
      return { ok: true, value: 'cancelling' }
    } catch (error) {
      return { ok: false, error: toError(error) }
    }
  }

  return { getTask, cancelTask }
}

export const taskService = createTaskService()
