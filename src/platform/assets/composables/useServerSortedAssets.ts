import { getDateThreshold } from '@comfyorg/assets-core/media'
import type {
  MediaAssetDateFilter,
  MediaAssetSortOption,
} from '@comfyorg/assets-core/media'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { ListAssetsData } from '@comfyorg/ingest-types'
import { effectScope, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter, ShallowRef } from 'vue'

import {
  mapOutputFileToAssetItem,
  unflattenOutputAssets,
} from '@/platform/assets/adapters/outputAssetMappers'
import { useAssetsQuery } from '@/platform/assets/composables/useAssetsQuery'
import type { MediaTypeFilter } from '@/platform/assets/mediaAssetFilterOptions'
import { withoutInputCopies } from '@/platform/assets/stores/assetsStore'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'

type AssetsQuery = NonNullable<ListAssetsData['query']> & {
  media_type?: MediaTypeFilter[]
  created_after?: string
}
type ServerSort = Pick<AssetsQuery, 'sort' | 'order'>
type ServerFilter = Pick<
  AssetsQuery,
  'name_contains' | 'media_type' | 'created_after'
>

const NEWEST_FIRST: ServerSort = { sort: 'created_at', order: 'desc' }
const SERVER_SORTS: Partial<Record<MediaAssetSortOption, ServerSort>> = {
  newest: NEWEST_FIRST,
  oldest: { sort: 'created_at', order: 'asc' },
  az: { sort: 'name', order: 'asc' },
  za: { sort: 'name', order: 'desc' },
}

function createdAfter(filter: MediaAssetDateFilter): string | undefined {
  const threshold = getDateThreshold(filter, Date.now())
  return threshold === null ? undefined : new Date(threshold).toISOString()
}

function createSortedList(
  tab: 'input' | 'output',
  serverSort: ServerSort,
  serverFilter: ServerFilter,
): PagedList<AssetItem> {
  const query: AssetsQuery = { ...serverSort, ...serverFilter }
  const hasMatchesOnly = Object.values(serverFilter).some(Boolean)
  if (tab === 'input') return useAssetsQuery({ tags_any: ['input'], ...query })
  return new WrappedList(
    useAssetsQuery({ tags_any: ['output', 'temp'], ...query }),
    (assets) => {
      const outputs = withoutInputCopies(assets)
      return serverSort.sort === 'name'
        ? outputs.map(mapOutputFileToAssetItem)
        : unflattenOutputAssets(outputs, serverSort.order, { hasMatchesOnly })
    },
  )
}

interface ServerSortedAssetsOptions {
  tab: MaybeRefOrGetter<'input' | 'output'>
  sortBy: MaybeRefOrGetter<MediaAssetSortOption>
  search?: MaybeRefOrGetter<string>
  mediaTypes?: MaybeRefOrGetter<MediaTypeFilter[]>
  dateFilter?: MaybeRefOrGetter<MediaAssetDateFilter>
  enabled: MaybeRefOrGetter<boolean>
}

/**
 * The tab's assets that match the search and filters, in the server's order.
 * Undefined where the assets store lists them: newest first with neither.
 */
export function useServerSortedAssets({
  tab,
  sortBy,
  search = '',
  mediaTypes = [],
  dateFilter = '',
  enabled,
}: ServerSortedAssetsOptions): Readonly<
  ShallowRef<PagedList<AssetItem> | undefined>
> {
  const list = shallowRef<PagedList<AssetItem>>()

  watch(
    [
      () => toValue(tab),
      () => toValue(sortBy),
      () => toValue(search),
      () => toValue(mediaTypes),
      () => toValue(dateFilter),
      () => toValue(enabled),
    ],
    ([currentTab, option, term, types, date, isEnabled], _, onCleanup) => {
      const serverSort = SERVER_SORTS[option] ?? NEWEST_FIRST
      const isNarrowed = Boolean(term || types.length || date)
      if (!isEnabled || (serverSort === NEWEST_FIRST && !isNarrowed)) {
        list.value = undefined
        return
      }
      const scope = effectScope()
      onCleanup(() => scope.stop())
      list.value = scope.run(() =>
        createSortedList(currentTab, serverSort, {
          name_contains: term || undefined,
          media_type: types.length ? types : undefined,
          created_after: createdAfter(date),
        }),
      )
    },
    { immediate: true },
  )

  return list
}
