import type { AssetItem } from '@comfyorg/assets-core/schema'
import { computed, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

/**
 * Composable for fetching and transforming asset data for Vue node widgets.
 * Provides reactive asset data based on node type with automatic category detection.
 * Uses store-based caching to avoid duplicate fetches across multiple instances.
 *
 * Cloud-only composable - returns empty data when not in cloud environment.
 *
 * @param nodeType - ComfyUI node type (ref, getter, or plain value). Can be undefined.
 *   Accepts: ref('CheckpointLoaderSimple'), () => 'CheckpointLoaderSimple', or 'CheckpointLoaderSimple'
 * @returns Reactive data including category, assets, dropdown items, loading state, and errors
 */
export function useAssetWidgetData(
  nodeType: MaybeRefOrGetter<string | undefined>,
) {
  if (!isCloud)
    return {
      category: computed(() => undefined),
      assets: computed<AssetItem[]>(() => []),
      isLoading: computed(() => false),
      error: computed(() => null),
    }

  const assetsStore = useAssetsStore()
  const modelToNodeStore = useModelToNodeStore()

  const category = computed(() => {
    const resolvedType = toValue(nodeType)
    return resolvedType && modelToNodeStore.getCategoryForNodeType(resolvedType)
  })

  const assets = computed<AssetItem[]>(() => {
    const resolvedType = toValue(nodeType)
    return resolvedType ? assetsStore.getAssets(resolvedType) : []
  })

  const isLoading = computed(() => {
    const resolvedType = toValue(nodeType)
    return resolvedType ? assetsStore.isModelLoading(resolvedType) : false
  })

  const error = computed<Error | null>(() => {
    const resolvedType = toValue(nodeType)
    return resolvedType ? (assetsStore.getError(resolvedType) ?? null) : null
  })

  watch(
    [() => toValue(nodeType), () => currentProjectId()] as const,
    async ([currentNodeType]) => {
      if (!currentNodeType) {
        return
      }

      const isLoading = assetsStore.isModelLoading(currentNodeType)
      const hasBeenInitialized = assetsStore.hasAssetKey(currentNodeType)

      if (!isLoading && !hasBeenInitialized) {
        await assetsStore.updateModelsForNodeType(currentNodeType)
      }
    },
    { immediate: true },
  )

  return { category, assets, isLoading, error }
}
