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
  } catch {
    if (signal.aborted) return undefined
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
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<ImageFilterResponse>) =>
        resolve(data)
      worker.onerror = () => reject(new Error('The image filter worker failed'))
      signal.addEventListener('abort', () => resolve(undefined), { once: true })
      worker.postMessage(request, [request.pixels.data.buffer])
    })
  } finally {
    worker.terminate()
  }
}
