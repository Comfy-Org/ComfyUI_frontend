import { defineStore } from 'pinia'
import { onScopeDispose, reactive, shallowRef } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type {
  DownscaleRequest,
  DownscaleResponse
} from '@/renderer/extensions/vueNodes/utils/downscaleImageMessages'

type DisplayImage = {
  readonly source: string
} & Partial<NonNullable<DownscaleResponse['result']>>

const MAX_CACHED_IMAGES = 128
const MAX_REMEMBERED_SIZES = 512

interface NodeImage {
  readonly source: string
  readonly pixels: number
}

interface ImageSize {
  readonly width: number
  readonly height: number
}

function imageSizeKey(url: string): string {
  const parsed = new URL(url, location.href)
  parsed.searchParams.delete('rand')
  return parsed.href
}

export const useImagePreviewStore = defineStore('imagePreview', () => {
  const poolSize = Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1))
  const cache = new Map<string, Promise<DisplayImage>>()
  const pending = new Map<
    number,
    (result: DownscaleResponse['result']) => void
  >()
  let workers: Worker[] | null | undefined
  let nextId = 0
  const nodeImages = reactive(new Map<NodeId, NodeImage>())
  const imageSizes = reactive(new Map<string, ImageSize>())
  const budgetEvaluated = shallowRef<ReadonlyMap<NodeId, string>>(new Map())

  function canDownscaleImages(): boolean {
    return (
      typeof Worker === 'function' &&
      typeof createImageBitmap === 'function' &&
      typeof OffscreenCanvas === 'function'
    )
  }

  function workerPool(): Worker[] | undefined {
    if (workers !== undefined) return workers ?? undefined
    workers = []
    for (let i = 0; i < poolSize; i++) {
      try {
        const worker = new Worker(
          new URL('../utils/downscaleImage.worker.ts', import.meta.url),
          { type: 'module' }
        )
        workers.push(worker)
        worker.onmessage = (event: MessageEvent<DownscaleResponse>) => {
          pending.get(event.data.id)?.(event.data.result)
          pending.delete(event.data.id)
        }
        worker.onerror = abandonWorkers
      } catch {
        abandonWorkers()
        return undefined
      }
    }
    return workers
  }

  function abandonWorkers() {
    workers?.forEach((worker) => worker.terminate())
    workers = null
    for (const resolve of pending.values()) resolve(undefined)
    pending.clear()
  }

  async function requestDownscale(
    source: string,
    maxEdge: number
  ): Promise<DownscaleResponse['result']> {
    const id = nextId++
    const pool = workerPool()
    if (!pool) return undefined
    const request: DownscaleRequest = {
      id,
      source: new URL(source, location.href).href,
      maxEdge
    }
    return new Promise((resolve) => {
      pending.set(id, resolve)
      pool[id % pool.length].postMessage(request)
    })
  }

  async function getDisplayImage(
    source: string,
    maxEdge: number
  ): Promise<DisplayImage> {
    const original = { source }
    if (!canDownscaleImages() || source.startsWith('blob:')) return original
    const key = `${maxEdge}:${source}`
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      cache.set(key, cached)
      return cached
    }
    const entry = requestDownscale(source, maxEdge)
      .catch(() => undefined)
      .then((result) => {
        if (result) return { source, ...result }
        if (cache.get(key) === entry) cache.delete(key)
        return original
      })
    cache.set(key, entry)
    evictOldest()
    return entry
  }

  function peekDisplayImage(
    source: string,
    maxEdge: number
  ): Promise<DisplayImage> | undefined {
    return cache.get(`${maxEdge}:${source}`)
  }

  function reportNodeImage(nodeId: NodeId, image: NodeImage) {
    nodeImages.set(nodeId, image)
  }

  function releaseNodeImage(nodeId: NodeId, source: string) {
    if (nodeImages.get(nodeId)?.source === source) nodeImages.delete(nodeId)
  }

  function imageSizeOf(url: string): ImageSize | undefined {
    return url ? imageSizes.get(imageSizeKey(url)) : undefined
  }

  function rememberImageSize(url: string, size: ImageSize) {
    const key = imageSizeKey(url)
    const known = imageSizes.get(key)
    if (known?.width === size.width && known.height === size.height) return
    imageSizes.delete(key)
    imageSizes.set(key, size)
    for (const oldest of imageSizes.keys()) {
      if (imageSizes.size <= MAX_REMEMBERED_SIZES) break
      imageSizes.delete(oldest)
    }
  }

  function markBudgetEvaluated(images: ReadonlyMap<NodeId, string>) {
    budgetEvaluated.value = images
  }

  function evictOldest() {
    for (const key of cache.keys()) {
      if (cache.size <= MAX_CACHED_IMAGES) return
      cache.delete(key)
    }
  }

  onScopeDispose(() => {
    abandonWorkers()
    cache.clear()
  })

  return {
    getDisplayImage,
    peekDisplayImage,
    nodeImages,
    reportNodeImage,
    releaseNodeImage,
    imageSizeOf,
    rememberImageSize,
    budgetEvaluated,
    markBudgetEvaluated
  }
})
