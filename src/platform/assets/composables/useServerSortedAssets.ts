import { effectScope, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, ShallowRef } from 'vue'

import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ListAssetsData } from '@comfyorg/ingest-types'

import {
  mapOutputFileToAssetItem,
  unflattenOutputAssets,
} from '@/platform/assets/adapters/outputAssetMappers'
import { useAssetsQuery } from '@/platform/assets/composables/useAssetsQuery'
import { withoutImageCompareCopies } from '@/platform/assets/stores/assetsStore'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'

type ServerSort = Pick<NonNullable<ListAssetsData['query']>, 'sort' | 'order'>

const SERVER_SORTS: Partial<Record<MediaAssetSortOption, ServerSort>> = {
  oldest: { sort: 'created_at', order: 'asc' },
  az: { sort: 'name', order: 'asc' },
  za: { sort: 'name', order: 'desc' },
}

function createSortedList(
  tab: 'input' | 'output',
  serverSort: ServerSort,
): PagedList<AssetItem> {
  if (tab === 'input')
    return useAssetsQuery({ tags_any: ['input'], ...serverSort })
  return new WrappedList(
    useAssetsQuery({ tags_any: ['output', 'temp'], ...serverSort }),
    (assets) => {
      const outputs = withoutImageCompareCopies(assets)
      return serverSort.sort === 'name'
        ? outputs.map(mapOutputFileToAssetItem)
        : unflattenOutputAssets(outputs, serverSort.order)
    },
  )
}

/** The tab's assets in the server's order, or undefined where the assets store lists them. */
export function useServerSortedAssets(
  tab: MaybeRefOrGetter<'input' | 'output'>,
  sortBy: MaybeRefOrGetter<MediaAssetSortOption>,
  enabled: MaybeRefOrGetter<boolean>,
): Readonly<ShallowRef<PagedList<AssetItem> | undefined>> {
  const list = shallowRef<PagedList<AssetItem>>()

  watch(
    [() => toValue(tab), () => toValue(sortBy), () => toValue(enabled)],
    ([currentTab, option, isEnabled], _, onCleanup) => {
      const serverSort = isEnabled ? SERVER_SORTS[option] : undefined
      if (!serverSort) {
        list.value = undefined
        return
      }
      const scope = effectScope()
      onCleanup(() => scope.stop())
      list.value = scope.run(() => createSortedList(currentTab, serverSort))
    },
    { immediate: true },
  )

  return list
}
