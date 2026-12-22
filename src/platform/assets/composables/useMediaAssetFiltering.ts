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
  /** The server already searched and sorted the assets. */
  isServerQueried?: MaybeRefOrGetter<boolean>
}

export function useMediaAssetFiltering(
  assets: MaybeRef<readonly AssetItem[]>,
  {
    sortBy = ref<MediaAssetSortOption>('newest'),
    isServerQueried = false,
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
  const searchFiltered = computed(() => {
    if (toValue(isServerQueried) || !debouncedSearchQuery.value.trim())
      return toValue(assets)
    return search.value(debouncedSearchQuery.value)
  })
  const filteredAssets = computed(() => {
    const filtered = filterMediaAssets(
      searchFiltered.value,
      mediaTypeFilters.value,
      dateFilter.value,
      Date.now(),
    )
    return toValue(isServerQueried)
      ? filtered
      : sortMediaAssets(filtered, sortBy.value)
  })

  return { searchQuery, sortBy, mediaTypeFilters, dateFilter, filteredAssets }
}
