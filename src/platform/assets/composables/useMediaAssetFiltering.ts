import { refDebounced } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, toValue } from 'vue'
import type { MaybeRef, MaybeRefOrGetter, Ref } from 'vue'

import { filterMediaAssets, sortMediaAssets } from '@comfyorg/assets-core/media'
import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import { createTermSearch } from '@/base/common/termSearch'
import { useMediaAssetFilterStore } from '@/platform/assets/stores/useMediaAssetFilterStore'

interface FilteringOptions {
  sortBy?: Ref<MediaAssetSortOption>
  /** The assets arrive in the selected order, so it is kept as it is. */
  isSorted?: MaybeRefOrGetter<boolean>
}

export function useMediaAssetFiltering(
  assets: MaybeRef<readonly AssetItem[]>,
  {
    sortBy = ref<MediaAssetSortOption>('newest'),
    isSorted = false
  }: FilteringOptions = {}
) {
  const searchQuery = ref('')
  const debouncedSearchQuery = refDebounced(searchQuery, 50)
  const { mediaTypeFilters, dateFilter } = storeToRefs(
    useMediaAssetFilterStore()
  )
  const search = computed(() =>
    createTermSearch(toValue(assets), (asset) => [
      asset.display_name ?? '',
      asset.name
    ])
  )
  const searchFiltered = computed(() => {
    if (!debouncedSearchQuery.value.trim()) return toValue(assets)
    const found = search.value(debouncedSearchQuery.value)
    if (!toValue(isSorted)) return found
    const matches = new Set(found)
    return toValue(assets).filter((asset) => matches.has(asset))
  })
  const filteredAssets = computed(() => {
    const filtered = filterMediaAssets(
      searchFiltered.value,
      mediaTypeFilters.value,
      dateFilter.value,
      Date.now()
    )
    return toValue(isSorted)
      ? filtered
      : sortMediaAssets(filtered, sortBy.value)
  })

  return { searchQuery, sortBy, mediaTypeFilters, dateFilter, filteredAssets }
}
