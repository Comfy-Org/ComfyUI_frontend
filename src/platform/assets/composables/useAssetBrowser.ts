import type {
  AssetFilterState,
  OwnershipOption,
} from '@comfyorg/assets-core/filtering'
import {
  filterByBaseModels,
  filterByCategory,
  filterByFileFormats,
  filterByOwnership,
  sortAssets,
} from '@comfyorg/assets-core/filtering'
import {
  getAssetBaseModels,
  getAssetCategories,
  getAssetFilename,
  getAssetTypeBadges,
  MODELS_TAG,
} from '@comfyorg/assets-core/metadata'
import type { AssetItem, ModelBrowserAsset } from '@comfyorg/assets-core/schema'
import type {
  NavGroupData,
  NavItemData,
} from '@comfyorg/design-system/lib/navigation/types'
import { isString } from 'es-toolkit'
import { storeToRefs } from 'pinia'
import { computed, ref } from 'vue'
import type { Ref } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { useAssetFilterOptions } from '@/platform/assets/composables/useAssetFilterOptions'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { createTermSearch } from '@/platform/searchRanking/termSearch'

type NavId = 'all' | 'imported' | (string & {})

type AssetBadge = {
  label: string
  type: 'type' | 'base' | 'size'
}

export interface AssetDisplayItem extends ModelBrowserAsset {
  secondaryText: string
  badges: AssetBadge[]
  stats: {
    downloadCount?: string
    stars?: string
  }
}

const displayItemCache = new WeakMap<
  AssetItem,
  { modelTypeMode: boolean; item: AssetDisplayItem }
>()

function buildDisplayItem(
  asset: ModelBrowserAsset,
  modelTypeMode: boolean,
): AssetDisplayItem {
  const badges: AssetBadge[] = []

  for (const typeBadge of getAssetTypeBadges(asset, modelTypeMode)) {
    badges.push({ label: typeBadge, type: 'type' })
  }

  for (const model of getAssetBaseModels(asset)) {
    badges.push({ label: model, type: 'base' })
  }

  return {
    ...asset,
    secondaryText: getAssetFilename(asset),
    badges,
    stats: {
      downloadCount: undefined,
      stars: undefined,
    },
  }
}

function transformAssetForDisplay(
  asset: ModelBrowserAsset,
  modelTypeMode: boolean,
): AssetDisplayItem {
  const cached = displayItemCache.get(asset)
  if (cached && cached.modelTypeMode === modelTypeMode) return cached.item
  const item = buildDisplayItem(asset, modelTypeMode)
  displayItemCache.set(asset, { modelTypeMode, item })
  return item
}

function assetSearchFields(asset: AssetItem): string[] {
  return [
    asset.name,
    asset.tags,
    asset.user_metadata?.name,
    asset.user_metadata?.additional_tags,
    asset.user_metadata?.trained_words,
    asset.user_metadata?.user_description,
    asset.metadata?.name,
    asset.metadata?.trained_words,
  ]
    .flat()
    .filter(isString)
}

/**
 * Asset Browser composable
 * Manages search, filtering, asset transformation and selection logic
 */
export function useAssetBrowser(
  assetsSource: Ref<ModelBrowserAsset[] | undefined> = ref<
    ModelBrowserAsset[] | undefined
  >([]),
) {
  const assets = computed<ModelBrowserAsset[]>(() => assetsSource.value ?? [])
  const assetDownloadStore = useAssetDownloadStore()
  const { sessionDownloadCount } = storeToRefs(assetDownloadStore)
  const { flags } = useFeatureFlags()

  const searchQuery = ref('')
  const selectedNavItem = ref<NavId>('all')
  const filters = ref<AssetFilterState>({
    sortBy: 'recent',
    fileFormats: [],
    baseModels: [],
    ownership: 'all',
  })

  const selectedOwnership = computed<OwnershipOption>(() => {
    if (typeCategories.value.length <= 1) return filters.value.ownership
    if (selectedNavItem.value === 'imported') return 'my-models'
    if (selectedNavItem.value === 'all') return 'all'
    return filters.value.ownership
  })

  const selectedCategory = computed(() => {
    if (
      selectedNavItem.value === 'all' ||
      selectedNavItem.value === 'imported'
    ) {
      return 'all'
    }
    return selectedNavItem.value
  })

  const typeCategories = computed<NavItemData[]>(() => {
    const modelTypeMode = flags.supportsModelTypeTags
    const categories = assets.value
      .filter((asset) => asset.tags.includes(MODELS_TAG))
      .flatMap((asset) => getAssetCategories(asset, modelTypeMode))

    return Array.from(new Set(categories))
      .sort()
      .map((category) => ({
        id: category,
        label: category.charAt(0).toUpperCase() + category.slice(1),
        icon: 'icon-[lucide--folder]',
      }))
  })

  const navItems = computed<(NavItemData | NavGroupData)[]>(() => {
    const quickFilters: NavItemData[] = [
      {
        id: 'all',
        label: t('assetBrowser.allModels'),
        icon: 'icon-[lucide--list]',
      },
      {
        id: 'imported',
        label: t('assetBrowser.imported'),
        icon: 'icon-[lucide--folder-input]',
        badge:
          sessionDownloadCount.value > 0
            ? sessionDownloadCount.value
            : undefined,
      },
    ]

    if (typeCategories.value.length === 0) {
      return quickFilters
    }

    return [
      ...quickFilters,
      {
        title: t('assetBrowser.byType'),
        items: typeCategories.value,
        collapsible: false,
      },
    ]
  })

  const isImportedSelected = computed(
    () => selectedNavItem.value === 'imported',
  )

  const contentTitle = computed(() => {
    if (selectedNavItem.value === 'all') {
      return t('assetBrowser.allModels')
    }
    if (selectedNavItem.value === 'imported') {
      return t('assetBrowser.imported')
    }

    const category = typeCategories.value.find(
      (cat) => cat.id === selectedNavItem.value,
    )
    return category?.label || t('assetBrowser.assets')
  })

  const categoryFilteredAssets = computed(() => {
    return assets.value.filter(
      filterByCategory(selectedCategory.value, flags.supportsModelTypeTags),
    )
  })

  const { availableFileFormats, availableBaseModels } = useAssetFilterOptions(
    categoryFilteredAssets,
  )

  const activeFileFormats = computed(() =>
    filters.value.fileFormats.filter((f) =>
      availableFileFormats.value.some((opt) => opt.value === f),
    ),
  )

  const activeBaseModels = computed(() =>
    filters.value.baseModels.filter((m) =>
      availableBaseModels.value.some((opt) => opt.value === m),
    ),
  )

  const search = computed(() =>
    createTermSearch(categoryFilteredAssets.value, assetSearchFields),
  )
  const searchFiltered = computed(() =>
    searchQuery.value.trim()
      ? search.value(searchQuery.value)
      : categoryFilteredAssets.value,
  )

  const filteredAssets = computed(() => {
    const filtered = searchFiltered.value
      .filter(filterByFileFormats(activeFileFormats.value))
      .filter(filterByBaseModels(activeBaseModels.value))
      .filter(filterByOwnership(selectedOwnership.value))

    const sortedAssets = sortAssets(filtered, filters.value.sortBy)

    const modelTypeMode = flags.supportsModelTypeTags
    return sortedAssets.map((asset) =>
      transformAssetForDisplay(asset, modelTypeMode),
    )
  })

  function updateFilters(newFilters: AssetFilterState) {
    filters.value = { ...newFilters }
  }

  return {
    searchQuery,
    selectedNavItem,
    selectedCategory,
    navItems,
    contentTitle,
    categoryFilteredAssets,
    filteredAssets,
    isImportedSelected,
    updateFilters,
  }
}
