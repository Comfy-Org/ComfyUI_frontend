import { filterMediaAssets, sortMediaAssets } from '@comfyorg/assets-core/media'
import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { refDebounced } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, toValue } from 'vue'
import type { MaybeRef, MaybeRefOrGetter, Ref } from 'vue'

import { useMediaAssetFilterStore } from '@/platform/assets/stores/useMediaAssetFilterStore'
import { createTermSearch } from '@/platform/searchRanking/termSearch'

interface FilteringOptions {
  sortBy?: Ref<MediaAssetSortOption>
  isServerQueried?: MaybeRefOrGetter<boolean>
  isServerFiltered?: MaybeRefOrGetter<boolean>
}

export function useMediaAssetFiltering(
  assets: MaybeRef<readonly AssetItem[]>,
  {
    sortBy = ref<MediaAssetSortOption>('newest'),
    isServerQueried = false,
    isServerFiltered = false,
  }: FilteringOptions = {},
) {
  const searchQuery = ref('')
  const debouncedSearchQuery = refDebounced(searchQuery, 50)
  const { mediaTypeFilters, dateFilter } = storeToRefs(
    useMediaAssetFilterStore(),
  )
  const search = computed(() =>
    createTermSearch(toValue(assets), (asset) => [
      asset.display_name ?? '',
      asset.name,
    ]),
  )
  const searchFiltered = computed(() =>
    debouncedSearchQuery.value.trim()
      ? search.value(debouncedSearchQuery.value)
      : toValue(assets),
  )
  const filteredAssets = computed(() => {
    if (toValue(isServerQueried)) return [...toValue(assets)]
    const filtered = toValue(isServerFiltered)
      ? searchFiltered.value
      : filterMediaAssets(
          searchFiltered.value,
          mediaTypeFilters.value,
          dateFilter.value,
          Date.now(),
        )
    return sortMediaAssets(filtered, sortBy.value)
  })

  return { searchQuery, sortBy, mediaTypeFilters, dateFilter, filteredAssets }
}
