import type { PromptResponse } from '@comfyorg/api-client/types'
import type { QueueInfo } from '@comfyorg/ingest-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

type BackendPromptStatus = 'pending' | 'running' | 'finished' | 'unknown'

/** Queues the active workflow on the real backend and returns its prompt id. */
export async function queueBackendPrompt(
  comfyPage: ComfyPage,
): Promise<string> {
  const [response] = await Promise.all([
    comfyPage.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/prompt' &&
        response.request().method() === 'POST' &&
        response.ok(),
    ),
    comfyPage.command.executeCommand('Comfy.QueuePrompt'),
  ])
  const { prompt_id }: PromptResponse = await response.json()
  if (!prompt_id) throw new Error('The backend accepted a prompt without an id')
  return prompt_id
}

/** Reads where one prompt is on the real backend, ignoring every other prompt. */
export async function backendPromptStatus(
  comfyPage: ComfyPage,
  promptId: string,
): Promise<BackendPromptStatus> {
  const queueResponse = await comfyPage.request.get(
    `${comfyPage.apiUrl}/api/queue`,
  )
  const queue: QueueInfo = await queueResponse.json()
  const holds = (items: QueueInfo['queue_running']) =>
    items?.some((item) => item[1] === promptId) ?? false
  if (holds(queue.queue_running)) return 'running'
  if (holds(queue.queue_pending)) return 'pending'
  const historyResponse = await comfyPage.request.get(
    `${comfyPage.apiUrl}/api/history/${promptId}`,
  )
  const history: Record<string, unknown> = await historyResponse.json()
  return promptId in history ? 'finished' : 'unknown'
}

/** Lets the Emit Execution Warning node waiting for release in `promptId` continue. */
export async function releaseExecutionWarning(
  comfyPage: ComfyPage,
  promptId: string,
): Promise<void> {
  const response = await comfyPage.request.post(
    `${comfyPage.apiUrl}/api/devtools/release_execution_warning`,
    { data: { prompt_id: promptId } },
  )
  if (!response.ok())
    throw new Error(`Releasing execution warning failed: ${response.status()}`)
}
