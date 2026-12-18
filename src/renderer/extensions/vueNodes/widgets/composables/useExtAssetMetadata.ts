import { onBeforeUnmount, shallowRef, triggerRef } from 'vue'

import {
  hasExtAssetMetadataProviders,
  resolveExtAssetMetadata
} from '@/platform/extApi/registryAccess'
import type { AssetMetadata } from '@/platform/extApi/types'

/** Lazily resolves and caches extension-provided asset metadata for dropdown options. */
export function useExtAssetMetadata(getFolder: () => string | undefined) {
  const cache = shallowRef(new Map<string, AssetMetadata | null>())
  const hoveredFilename = shallowRef<string | undefined>(undefined)
  const pending = new Set<string>()
  let controller: AbortController | null = null

  function cacheKey(folder: string, filename: string): string {
    return `${folder}\0${filename}`
  }

  function getCached(filename: string): AssetMetadata | undefined {
    const folder = getFolder()
    if (!folder) return undefined
    return cache.value.get(cacheKey(folder, filename)) ?? undefined
  }

  async function ensureLoaded(filename: string): Promise<void> {
    if (!hasExtAssetMetadataProviders()) return
    const folder = getFolder()
    if (!folder) return
    const key = cacheKey(folder, filename)
    if (cache.value.has(key) || pending.has(key)) return

    if (!controller) controller = new AbortController()
    const signal = controller.signal
    pending.add(key)

    const metadata = await resolveExtAssetMetadata(folder, filename, signal)
    pending.delete(key)
    if (signal.aborted) return

    cache.value.set(key, metadata ?? null)
    triggerRef(cache)
  }

  function onOptionHover(filename: string | undefined): void {
    hoveredFilename.value = filename
    if (filename) void ensureLoaded(filename)
  }

  function reset(): void {
    controller?.abort()
    controller = null
    pending.clear()
    hoveredFilename.value = undefined
  }

  onBeforeUnmount(reset)

  return {
    hoveredFilename,
    getCached,
    ensureLoaded,
    onOptionHover,
    reset
  }
}
