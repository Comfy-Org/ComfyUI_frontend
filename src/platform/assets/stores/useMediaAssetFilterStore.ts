import type { MediaAssetDateFilter } from '@comfyorg/assets-core/media'
import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useMediaAssetFilterStore = defineStore('mediaAssetFilter', () => {
  const mediaTypeFilters = ref<string[]>([])
  const dateFilter = ref<MediaAssetDateFilter>('')

  return {
    mediaTypeFilters,
    dateFilter,
  }
})
