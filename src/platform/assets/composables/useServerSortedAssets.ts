import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ListAssetsData } from '@comfyorg/ingest-types'
import { effectScope, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, ShallowRef } from 'vue'

import {
  mapOutputFileToAssetItem,
  unflattenOutputAssets,
} from '@/platform/assets/adapters/outputAssetMappers'
import { useAssetsQuery } from '@/platform/assets/composables/useAssetsQuery'
import { withoutImageCompareCopies } from '@/platform/assets/stores/assetsStore'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'

type AssetsQuery = NonNullable<ListAssetsData['query']>
type ServerSort = Pick<AssetsQuery, 'sort' | 'order'>

const NEWEST_FIRST: ServerSort = { sort: 'created_at', order: 'desc' }
const SERVER_SORTS: Partial<Record<MediaAssetSortOption, ServerSort>> = {
  newest: NEWEST_FIRST,
  oldest: { sort: 'created_at', order: 'asc' },
  az: { sort: 'name', order: 'asc' },
  za: { sort: 'name', order: 'desc' },
}

function createSortedList(
  tab: 'input' | 'output',
  serverSort: ServerSort,
  search: string,
): PagedList<AssetItem> {
  const query: AssetsQuery = {
    ...serverSort,
    name_contains: search || undefined,
  }
  if (tab === 'input') return useAssetsQuery({ tags_any: ['input'], ...query })
  return new WrappedList(
    useAssetsQuery({ tags_any: ['output', 'temp'], ...query }),
    (assets) => {
      const outputs = withoutImageCompareCopies(assets)
      return serverSort.sort === 'name'
        ? outputs.map(mapOutputFileToAssetItem)
        : unflattenOutputAssets(outputs, serverSort.order)
    },
  )
}

/**
 * The tab's assets whose name contains `search`, in the server's order. Undefined
 * where the assets store lists them: newest first without a search.
 */
export function useServerSortedAssets(
  tab: MaybeRefOrGetter<'input' | 'output'>,
  sortBy: MaybeRefOrGetter<MediaAssetSortOption>,
  search: MaybeRefOrGetter<string>,
  enabled: MaybeRefOrGetter<boolean>,
): Readonly<ShallowRef<PagedList<AssetItem> | undefined>> {
  const list = shallowRef<PagedList<AssetItem>>()

  watch(
    [
      () => toValue(tab),
      () => toValue(sortBy),
      () => toValue(search),
      () => toValue(enabled),
    ],
    ([currentTab, option, term, isEnabled], _, onCleanup) => {
      const serverSort = SERVER_SORTS[option] ?? NEWEST_FIRST
      if (!isEnabled || (serverSort === NEWEST_FIRST && !term)) {
        list.value = undefined
        return
      }
      const scope = effectScope()
      onCleanup(() => scope.stop())
      list.value = scope.run(() =>
        createSortedList(currentTab, serverSort, term),
      )
    },
    { immediate: true },
  )

  return list
}
