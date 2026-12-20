import { defineStore } from 'pinia'
import { isEqual } from 'es-toolkit'
import { computed, onScopeDispose, reactive } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RectEdges } from '@comfyorg/shared-frontend-utils/geometry'

import type { PreviewNode } from '@/renderer/extensions/vueNodes/preview/viewportPreview'
import {
  fitsImageBudget,
  selectFullResolutionGrants,
} from '@/renderer/extensions/vueNodes/preview/viewportPreview'

import type {
  DownscaleRequest,
  DownscaleResponse,
} from '@/renderer/extensions/vueNodes/utils/downscaleImageMessages'

type DisplayImage = {
  readonly source: string
} & Partial<NonNullable<DownscaleResponse['result']>>

/** Longest edge, in pixels, of the downscaled copy shown in place of a large original. */
export const DISPLAY_MAX_EDGE = 1024
const MAX_CACHED_IMAGES = 128
const MAX_REMEMBERED_SIZES = 512

type BudgetDecision = true | { readonly source: string; readonly full: boolean }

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
  const nodeImages = reactive(new Map<NodeId, string>())
  const imageSizes = reactive(new Map<string, ImageSize>())
  const decisions = reactive(new Map<NodeId, BudgetDecision>())
  let grants: ReadonlyMap<NodeId, true | string> = new Map()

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
          { type: 'module' },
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
    maxEdge: number,
  ): Promise<DownscaleResponse['result']> {
    const id = nextId++
    const pool = workerPool()
    if (!pool) return undefined
    const request: DownscaleRequest = {
      id,
      source: new URL(source, location.href).href,
      maxEdge,
    }
    return new Promise((resolve) => {
      pending.set(id, resolve)
      pool[id % pool.length].postMessage(request)
    })
  }

  async function getDisplayImage(
    source: string,
    maxEdge: number,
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
    maxEdge: number,
  ): Promise<DisplayImage> | undefined {
    return cache.get(`${maxEdge}:${source}`)
  }

  function reportNodeImage(nodeId: NodeId, source: string) {
    nodeImages.set(nodeId, source)
  }

  function releaseNodeImage(nodeId: NodeId, source: string) {
    if (nodeImages.get(nodeId) === source) nodeImages.delete(nodeId)
  }

  function downscalablePixels(url: string): number | undefined {
    const size = url ? imageSizes.get(imageSizeKey(url)) : undefined
    if (!size || Math.max(size.width, size.height) <= DISPLAY_MAX_EDGE)
      return undefined
    return size.width * size.height
  }

  const budgetImages = computed(
    () =>
      new Map(
        [...nodeImages].flatMap(([id, source]) => {
          const pixels = downscalablePixels(source)
          return pixels === undefined ? [] : [[id, { source, pixels }] as const]
        }),
      ),
  )

  function evaluateBudget(
    frontToBack: readonly PreviewNode[],
    viewport: RectEdges,
  ) {
    const images = budgetImages.value
    grants = selectFullResolutionGrants(frontToBack, viewport, images, grants)
    const next = new Map<NodeId, BudgetDecision>()
    for (const [id, grant] of grants) if (grant === true) next.set(id, true)
    for (const [id, { source }] of images)
      if (!next.has(id))
        next.set(id, { source, full: grants.get(id) === source })
    for (const id of decisions.keys()) if (!next.has(id)) decisions.delete(id)
    for (const [id, decision] of next)
      if (!isEqual(decisions.get(id), decision)) decisions.set(id, decision)
  }

  function clearBudget() {
    grants = new Map()
    decisions.clear()
  }

  /** How a node's lone image should render: the original, the downscaled copy, or nothing until the budget has evaluated it. */
  function previewFor(
    nodeId: NodeId,
    url: string,
  ): 'full' | 'copy' | 'pending' {
    const decision = decisions.get(nodeId)
    if (decision === true) return 'full'
    if (decision?.source === url) return decision.full ? 'full' : 'copy'
    const pixels = downscalablePixels(url)
    return pixels !== undefined && fitsImageBudget(pixels) ? 'pending' : 'copy'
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
    reportNodeImage,
    releaseNodeImage,
    rememberImageSize,
    budgetImages,
    evaluateBudget,
    clearBudget,
    previewFor,
  }
})
