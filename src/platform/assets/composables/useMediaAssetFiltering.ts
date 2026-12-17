import { refDebounced } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, toValue } from 'vue'
import type { MaybeRef } from 'vue'

import { filterMediaAssets, sortMediaAssets } from '@comfyorg/assets-core/media'
import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import { createTermSearch } from '@/platform/searchRanking/termSearch'
import { useMediaAssetFilterStore } from '@/platform/assets/stores/useMediaAssetFilterStore'

export function useMediaAssetFiltering(assets: MaybeRef<readonly AssetItem[]>) {
  const searchQuery = ref('')
  const debouncedSearchQuery = refDebounced(searchQuery, 50)
  const sortBy = ref<MediaAssetSortOption>('newest')
  const { mediaTypeFilters, dateFilter } = storeToRefs(
    useMediaAssetFilterStore()
  )
  const search = computed(() =>
    createTermSearch(toValue(assets), (asset) => [
      asset.display_name ?? '',
      asset.name
    ])
  )
  const searchFiltered = computed(() =>
    debouncedSearchQuery.value.trim()
      ? search.value(debouncedSearchQuery.value)
      : toValue(assets)
  )
  const filteredAssets = computed(() =>
    sortMediaAssets(
      filterMediaAssets(
        searchFiltered.value,
        mediaTypeFilters.value,
        dateFilter.value,
        Date.now()
      ),
      sortBy.value
    )
  )

  return { searchQuery, sortBy, mediaTypeFilters, dateFilter, filteredAssets }
}
