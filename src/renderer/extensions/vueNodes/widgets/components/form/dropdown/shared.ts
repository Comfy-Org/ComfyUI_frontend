import { t } from '@/i18n'
import type { AssetSortOption } from '@comfyorg/assets-core/filtering'
import { sortAssets } from '@comfyorg/assets-core/filtering'

import { createTermMatcher } from '@/platform/searchRanking/termSearch'

import type { FormDropdownItem, SortOption } from './types'

export const DROPDOWN_PANEL_CLASS = 'comfy-form-dropdown-panel'

export async function defaultSearcher(
  query: string,
  items: readonly FormDropdownItem[],
) {
  const matches = createTermMatcher(query)
  if (!matches) return items
  return items.filter((item) => matches([item.name, item.label ?? '']))
}

function createSortOption(
  id: AssetSortOption,
  name: string,
): SortOption<AssetSortOption> {
  return {
    id,
    name,
    sorter: ({ items }) => sortAssets(items, id),
  }
}

export function getDefaultSortOptions(): SortOption<AssetSortOption>[] {
  return [
    createSortOption('default', t('assetBrowser.sortUnsorted')),
    createSortOption('name-asc', t('assetBrowser.sortAZ')),
  ]
}
