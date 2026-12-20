import { refDebounced } from '@vueuse/core'
import { capitalize } from 'es-toolkit'
import { computed, effectScope, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { appendCloudResParam } from '@/platform/distribution/cloudPreviewUtil'
import { isCloud } from '@/platform/distribution/types'
import { useAssetFilterOptions } from '@/platform/assets/composables/useAssetFilterOptions'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { isGeneratedTempOutput } from '@/platform/assets/adapters/outputAssetMappers'
import {
  filterItemByBaseModels,
  filterItemByOwnership,
} from '@comfyorg/assets-core/filtering'
import {
  getAssetBaseModels,
  getAssetDisplayName,
  getAssetFilename,
  getOutputSubfolder,
} from '@comfyorg/assets-core/metadata'
import type {
  FilterOption,
  OwnershipOption,
} from '@comfyorg/assets-core/filtering'
import type { FormDropdownItem } from '@/renderer/extensions/vueNodes/widgets/components/form/dropdown/types'
import type { useAssetWidgetData } from '@/platform/assets/composables/useAssetWidgetData'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  createAssetSearchList,
  useAssetsStore,
} from '@/platform/assets/stores/assetsStore'
import { resolvePreviewUrl } from '@/platform/assets/utils/assetPreviewUtil'
import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import type { AssetKind } from '@/types/widgetTypes'
import {
  createAnnotatedPath,
  parseAnnotatedPath,
} from '@/utils/createAnnotatedPath'
import { getMediaTypeFromFilename } from '@/utils/formatUtil'
import { hdrPreviewAssetUrl, isHdrImageUrl } from '@/utils/hdrFormatUtil'
import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { parseImageWidgetValue } from '@/utils/imageUtil'
import { pagedItems, WrappedList } from '@/utils/pagedList'
import type { MaybePaged, PagedList } from '@/utils/pagedList'

function getDisplayLabel(value: string, getLabel?: (v: string) => string) {
  try {
    return getLabel?.(value) || value
  } catch (e) {
    console.warn('Failed to map value:', e)
    return value
  }
}

function getMediaUrl(
  filename: string,
  type: string,
  assetKind: AssetKind | undefined,
  subfolder?: string,
): string {
  if (!['image', 'video', 'audio'].includes(assetKind ?? '')) return ''
  const params = new URLSearchParams({ filename, type })
  if (subfolder) params.set('subfolder', subfolder)
  appendCloudResParam(params, filename)
  return `/api/view?${params}`
}
function assetRoot(asset: AssetItem): 'input' | 'output' | 'temp' | undefined {
  if (isGeneratedTempOutput(asset)) return 'temp'
  for (const testTag of ['input', 'output', 'temp'] as const) {
    if (asset.tags.includes(testTag)) return testTag
  }
}

function getAnnotatedValueMediaUrl(
  value: string,
  assetKind: AssetKind | undefined,
): string {
  const { filepath } = parseAnnotatedPath(value)
  if (
    /^[^\\/]:/.test(filepath) ||
    filepath
      .split(/[\\/]/)
      .some((part) => part === '' || part === '.' || part === '..')
  )
    return ''
  const { filename, subfolder, type } = parseImageWidgetValue(value)
  return getMediaUrl(filename, type, assetKind, subfolder)
}

function mergeUniqueById(
  primary: readonly FormDropdownItem[],
  fallback: readonly FormDropdownItem[],
): FormDropdownItem[] {
  if (!fallback.length) return primary.slice()
  const seen = new Set(primary.map((item) => item.id))
  return [...primary, ...fallback.filter((item) => !seen.has(item.id))]
}

export interface UseWidgetSelectItemsOptions {
  getOptionLabel: MaybeRefOrGetter<((value: string) => string) | undefined>
  modelValue: MaybeRefOrGetter<string | undefined>
  assetKind: MaybeRefOrGetter<AssetKind | undefined>
  assetData: ReturnType<typeof useAssetWidgetData> | null
  isAssetMode: MaybeRefOrGetter<boolean>
  filterSelected: MaybeRefOrGetter<string>
  ownershipSelected: MaybeRefOrGetter<OwnershipOption>
  baseModelSelected: MaybeRefOrGetter<Set<string>>
  searchQuery?: MaybeRefOrGetter<string>
}

export function useWidgetSelectItems(options: UseWidgetSelectItemsOptions) {
  const { modelValue, assetData } = options

  const missingMediaStore = useMissingMediaStore()
  const executionErrorStore = useExecutionErrorStore()
  const missingMediaValues = computed<ReadonlySet<string>>(() => {
    const rootGraphId = executionErrorStore.viewedDiagnostics?.rootGraphId
    if (rootGraphId === undefined) return new Set()
    return new Set(
      missingMediaStore
        .missingMediaCandidatesFor(rootGraphId)
        ?.map((c) => c.name) ?? [],
    )
  })

  const filterOptions = computed<FilterOption[]>(() => {
    if (toValue(options.isAssetMode)) {
      const categoryName = assetData?.category.value ?? 'All'
      return [{ name: capitalize(categoryName), value: 'all' }]
    }
    return [
      { name: t('g.all'), value: 'all' },
      { name: t('sideToolbar.labels.imported'), value: 'inputs' },
      { name: t('sideToolbar.labels.generated'), value: 'outputs' },
    ]
  })

  const { ownershipOptions, availableBaseModels } = useAssetFilterOptions(
    () => assetData?.assets.value ?? [],
  )

  const baseModelOptions = computed<FilterOption[]>(() => {
    if (!toValue(options.isAssetMode) || !assetData) return []
    return availableBaseModels.value
  })

  const { flags } = useFeatureFlags()
  const storeAssets = computed(() => {
    const assetsStore = useAssetsStore()
    switch (toValue(options.filterSelected)) {
      case 'inputs':
        return assetsStore.inputAssets
      case 'outputs':
        return assetsStore.flatOutputAssets
      default:
        return assetsStore.allAssets
    }
  })

  const debouncedSearch = refDebounced(
    computed(() => toValue(options.searchQuery)?.trim() ?? ''),
    250,
    { maxWait: 1000 },
  )
  const searchAssets = shallowRef<PagedList<AssetItem>>()

  watch(
    [
      () => toValue(options.filterSelected),
      debouncedSearch,
      () => !toValue(options.isAssetMode) && flags.assetsEnabled,
    ],
    ([filter, query, enabled], _, onCleanup) => {
      if (!enabled || !query) {
        searchAssets.value = undefined
        return
      }
      const scope = effectScope()
      onCleanup(() => scope.stop())
      searchAssets.value = scope.run(() => createAssetSearchList(filter, query))
    },
    { immediate: true },
  )

  const baseAssets = computed(() => searchAssets.value ?? storeAssets.value)

  const missingValueItem = computed<FormDropdownItem | undefined>(() => {
    const currentValue = toValue(modelValue)
    if (!currentValue) return undefined
    const labelFn = toValue(options.getOptionLabel)
    const kind = toValue(options.assetKind)

    if (missingMediaValues.value.has(currentValue)) return undefined
    if (availableItems.value.some((item) => item.name === currentValue))
      return undefined
    if (
      toValue(options.isAssetMode) &&
      assetData &&
      !assetItems.value.some((item) => item.name === currentValue)
    )
      return undefined

    return {
      id: `missing-${currentValue}`,
      preview_url:
        toValue(options.isAssetMode) && assetData
          ? ''
          : getAnnotatedValueMediaUrl(currentValue, kind),
      name: currentValue,
      label: getDisplayLabel(currentValue, labelFn),
    }
  })

  function itemNameFor(asset: AssetItem): string {
    if (toValue(options.isAssetMode))
      return asset.loader_path ?? getAssetFilename(asset)
    const rootFolder = assetRoot(asset)
    if (!isCloud && asset.loader_path)
      return createAnnotatedPath(asset.loader_path, { rootFolder })
    return createAnnotatedPath(
      isCloud ? (asset.hash ?? asset.name) : asset.name,
      {
        rootFolder,
        subfolder: getOutputSubfolder(asset),
      },
    )
  }

  function assetToForm(asset: AssetItem): FormDropdownItem {
    const name = itemNameFor(asset)
    const kind = toValue(options.assetKind)
    return {
      id: asset.id,
      name,
      label: getAssetDisplayName(asset),
      preview_url:
        kind === 'mesh'
          ? asset.preview_id
            ? resolvePreviewUrl(asset)
            : ''
          : isHdrImageFilename(asset.name)
            ? asset.preview_id
              ? hdrPreviewAssetUrl(asset.preview_id)
              : ([asset.thumbnail_url, asset.preview_url].find(
                  (url) => url && !isHdrImageUrl(url),
                ) ?? '')
            : asset.preview_url || getAnnotatedValueMediaUrl(name, kind),
      is_immutable: asset.is_immutable,
      base_models: getAssetBaseModels(asset),
    }
  }
  const assetItems = computed<FormDropdownItem[]>(() => {
    if (!toValue(options.isAssetMode) || !assetData) return []
    return assetData.assets.value.map(assetToForm)
  })

  const filteredAssetItems = computed<FormDropdownItem[]>(() =>
    filterItemByBaseModels(
      filterItemByOwnership(
        assetItems.value,
        toValue(options.ownershipSelected),
      ),
      toValue(options.baseModelSelected),
    ),
  )

  const availableItems = computed<FormDropdownItem[]>(() => {
    if (toValue(options.isAssetMode) && assetData) {
      return filteredAssetItems.value.filter(
        (item) => !missingMediaValues.value.has(item.name),
      )
    }
    const targetKind = toValue(options.assetKind)
    const targetMediaType = targetKind === 'mesh' ? '3D' : targetKind
    const kindFilter = (asset: AssetItem) =>
      asset.metadata?.kind === targetKind ||
      (targetKind === 'image' && isHdrImageFilename(asset.name)) ||
      getMediaTypeFromFilename(asset.name) === targetMediaType

    const toItems = (list: PagedList<AssetItem>) =>
      pagedItems(list)
        .filter(kindFilter)
        .map(assetToForm)
        .filter((item) => !missingMediaValues.value.has(item.name))

    const items = toItems(baseAssets.value)
    if (!searchAssets.value) return items
    const matches = createTermMatcher(debouncedSearch.value)
    if (!matches) return items
    const loadedMatches = toItems(storeAssets.value).filter((item) =>
      matches([item.name, item.label ?? '']),
    )
    return mergeUniqueById(items, loadedMatches)
  })

  const dropdownItems = computed<MaybePaged<FormDropdownItem>>(() => {
    const missingItem = missingValueItem.value
    const mapped = missingItem
      ? [missingItem, ...availableItems.value]
      : availableItems.value
    if (toValue(options.isAssetMode) && assetData) return mapped
    const base = baseAssets.value
    return new WrappedList(base, () => mapped)
  })

  const selectedSet = computed<Set<string>>(() => {
    const currentValue = toValue(modelValue)
    if (currentValue === undefined) return new Set()

    const item = pagedItems(dropdownItems.value).find(
      (item) => item.name === currentValue,
    )
    return item ? new Set([item.id]) : new Set()
  })

  return {
    dropdownItems,
    filterOptions,
    ownershipOptions,
    baseModelOptions,
    selectedSet,
  }
}
