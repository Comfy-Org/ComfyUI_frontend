import { t } from '@/i18n'
import type { AssetSortOption } from '@comfyorg/assets-core/filtering'
import { sortAssets } from '@comfyorg/assets-core/filtering'

import {
  matchesSearchTerms,
  toSearchTerms,
  toSearchText
} from '@/renderer/extensions/vueNodes/widgets/utils/looseSearch'

import type { FormDropdownItem, SortOption } from './types'

/** Marks the dropdown's teleported popover panels so a press inside them does not dismiss the dropdown. */
export const DROPDOWN_PANEL_CLASS = 'comfy-form-dropdown-panel'

export async function defaultSearcher(
  query: string,
  items: readonly FormDropdownItem[]
) {
  const terms = toSearchTerms(query)
  if (!terms.length) return items
  return items.filter((item) =>
    matchesSearchTerms(terms, [
      toSearchText(item.name),
      toSearchText(item.label ?? '')
    ])
  )
}

/**
 * Create a SortOption that delegates to the shared sortAssets utility
 */
function createSortOption(
  id: AssetSortOption,
  name: string
): SortOption<AssetSortOption> {
  return {
    id,
    name,
    sorter: ({ items }) => sortAssets(items, id)
  }
}

export function getDefaultSortOptions(): SortOption<AssetSortOption>[] {
  return [
    createSortOption('default', t('assetBrowser.sortUnsorted')),
    createSortOption('name-asc', t('assetBrowser.sortAZ'))
  ]
}
