import type { MediaAssetDateFilter } from '@comfyorg/assets-core/media'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import type { MediaTypeFilter } from '@/platform/assets/mediaAssetFilterOptions'

export const useMediaAssetFilterStore = defineStore('mediaAssetFilter', () => {
  const mediaTypeFilters = ref<MediaTypeFilter[]>([])
  const dateFilter = ref<MediaAssetDateFilter>('')

  return {
    mediaTypeFilters,
    dateFilter,
  }
})
