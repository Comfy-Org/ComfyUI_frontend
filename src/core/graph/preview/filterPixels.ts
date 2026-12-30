import { reportError } from '@comfyorg/telemetry/reportError'
import { Semaphore } from 'es-toolkit'

import type {
  ImageFilterRequest,
  ImageFilterResponse,
} from '@/core/graph/preview/imageFilterMessages'
import { applyFilter } from '@/core/graph/preview/imageFilters'
import type { Pixels } from '@/core/graph/preview/imageFilters'

const workerSlots = new Semaphore(
  Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1)),
)

/** Filters the pixels `read` returns in a worker, or on this thread when no worker can; yields `undefined` once `signal` aborts. */
export async function filterPixels(
  read: () => Pixels | undefined,
  filter: string,
  params: ImageFilterRequest['params'],
  signal: AbortSignal,
): Promise<Pixels | undefined> {
  await workerSlots.acquire()
  try {
    if (signal.aborted) return undefined
    const pixels = read()
    return pixels && (await filterInWorker({ pixels, filter, params }, signal))
  } catch (error) {
    if (signal.aborted) return undefined
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_filtering_preview_in_worker',
      level: 'warning',
      sentryMode: 'once_per_page',
      tags: { outcome: 'degraded', filter },
    })
    const pixels = read()
    return pixels && applyFilter(pixels, filter, params)
  } finally {
    workerSlots.release()
  }
}

async function filterInWorker(
  request: ImageFilterRequest,
  signal: AbortSignal,
): Promise<ImageFilterResponse> {
  const worker = new Worker(
    new URL('./imageFilter.worker.ts', import.meta.url),
    { type: 'module' },
  )
  const listening = new AbortController()
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<ImageFilterResponse>) =>
        resolve(data)
      worker.onerror = () => reject(new Error('The image filter worker failed'))
      worker.onmessageerror = () =>
        reject(new Error('The image filter worker sent an unreadable result'))
      signal.addEventListener('abort', () => resolve(undefined), {
        signal: listening.signal,
      })
      worker.postMessage(request, [request.pixels.data.buffer])
    })
  } finally {
    listening.abort()
    worker.terminate()
  }
}
