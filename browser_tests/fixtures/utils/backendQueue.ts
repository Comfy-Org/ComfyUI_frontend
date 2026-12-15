import type { QueueInfo } from '@comfyorg/ingest-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

/** Reads how many prompts the real ComfyUI backend is running and holding. */
export async function backendQueue(
  comfyPage: ComfyPage
): Promise<{ running: number; pending: number }> {
  const response = await comfyPage.request.get(`${comfyPage.apiUrl}/api/queue`)
  const queue: QueueInfo = await response.json()
  return {
    running: queue.queue_running?.length ?? 0,
    pending: queue.queue_pending?.length ?? 0
  }
}
