import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getMediaAssetCardColumns,
  getMediaAssetGridColumns,
  isMediaAssetViewSettings,
  MEDIA_ASSET_VIEW_MODE,
  toMediaAssetViewSettings,
} from '@/platform/assets/components/mediaAssetViewOptions'
import type {
  MediaAssetViewMode,
  MediaAssetViewSettings,
} from '@/platform/assets/components/mediaAssetViewOptions'
import {
  lenientJsonSerializer,
  useSafeLocalStorage,
} from '@/platform/storage/useSafeStorage'

/**
 * How the Assets panel lays out its cards. `viewSettings` is undefined while
 * asset management is off, and `viewMode` alone decides the view.
 */
export function useMediaAssetViewSettings() {
  const { flags } = useFeatureFlags()

  const viewMode = useSafeLocalStorage<MediaAssetViewMode>(
    'Comfy.Assets.Sidebar.ViewMode',
    MEDIA_ASSET_VIEW_MODE.grid,
  )
  const chosenSettings = useSafeLocalStorage<MediaAssetViewSettings | null>(
    'Comfy.Assets.Sidebar.ViewSettings',
    null,
    {
      serializer: lenientJsonSerializer<MediaAssetViewSettings | null>(
        null,
        isMediaAssetViewSettings,
      ),
    },
  )

  const legacySettings = computed(() =>
    toMediaAssetViewSettings(viewMode.value),
  )
  const viewSettings = computed<MediaAssetViewSettings | undefined>({
    get: () =>
      flags.assetsEnabled && flags.assetManagementEnabled
        ? (chosenSettings.value ?? legacySettings.value)
        : undefined,
    set: (settings) => {
      chosenSettings.value = settings ?? null
    },
  })
  const shownSettings = computed(
    () => viewSettings.value ?? legacySettings.value,
  )

  return {
    viewMode,
    viewSettings,
    isListView: computed(() => shownSettings.value.layout === 'list'),
    cardSize: computed(() => shownSettings.value.cardSize),
    gridTemplateColumns: computed(() =>
      viewSettings.value
        ? getMediaAssetCardColumns(viewSettings.value.cardSize)
        : getMediaAssetGridColumns(
            viewMode.value === MEDIA_ASSET_VIEW_MODE.gridSmall
              ? MEDIA_ASSET_VIEW_MODE.gridSmall
              : MEDIA_ASSET_VIEW_MODE.grid,
          ),
    ),
  }
}
