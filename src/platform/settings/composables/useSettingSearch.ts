import { getSettingInfo } from '@comfyorg/settings-core/settingStore'
import type {
  ISettingGroup,
  SettingParams,
} from '@comfyorg/settings-core/types'
import { computed, ref, watch } from 'vue'

import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import { st } from '@/i18n'
import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { TreeNode } from '@/types/treeExplorerTypes'
import { normalizeI18nKey } from '@/utils/formatUtil'

export type SettingTreeNode = TreeNode<SettingParams>

interface SearchableNavItem {
  key: string
  label: string
  terms?: readonly string[]
}

export function useSettingSearch() {
  const settingStore = useSettingStore()
  const { shouldRenderVueNodes } = useVueFeatureFlags()

  const searchQuery = ref<string>('')
  const filteredSettingIds = ref<string[]>([])
  const matchedNavItemKeys = ref<Set<string>>(new Set())
  const searchInProgress = ref<boolean>(false)

  watch(searchQuery, () => (searchInProgress.value = true))

  /**
   * Settings categories that contains at least one setting in search results.
   */
  const searchResultsCategories = computed<Set<string>>(() => {
    return new Set(
      filteredSettingIds.value.map(
        (id) => getSettingInfo(settingStore.settingsById[id]).category,
      ),
    )
  })

  /**
   * Check if the search query is empty
   */
  const queryIsEmpty = computed(() => searchQuery.value.length === 0)

  /**
   * Check if we're in search mode
   */
  const inSearch = computed(
    () => !queryIsEmpty.value && !searchInProgress.value,
  )

  /**
   * Handle search functionality
   */
  const handleSearch = (query: string, navItems?: SearchableNavItem[]) => {
    matchedNavItemKeys.value = new Set()

    const matches = createTermMatcher(query)
    if (!matches) {
      filteredSettingIds.value = []
      return
    }

    const allSettings = Object.values(settingStore.settingsById)
    const filteredSettings = allSettings.filter((setting) => {
      // Filter out hidden and deprecated settings, just like in normal settings tree
      if (
        setting.type === 'hidden' ||
        setting.deprecated ||
        (shouldRenderVueNodes.value && setting.hideInVueNodes)
      ) {
        return false
      }

      const info = getSettingInfo(setting)
      return matches([
        setting.id,
        setting.name,
        st(`settings.${normalizeI18nKey(setting.id)}.name`, setting.name),
        st(
          `settingsCategories.${normalizeI18nKey(info.category)}`,
          info.category,
        ),
        st(
          `settingsCategories.${normalizeI18nKey(info.subCategory)}`,
          info.subCategory,
        ),
      ])
    })

    if (navItems) {
      for (const item of navItems) {
        if (matches([item.key, item.label, ...(item.terms ?? [])]))
          matchedNavItemKeys.value.add(item.key)
      }
    }

    filteredSettingIds.value = filteredSettings.map((x) => x.id)
    searchInProgress.value = false
  }

  /**
   * Get search results grouped by category
   */
  const getSearchResults = (
    activeCategory: SettingTreeNode | null,
  ): ISettingGroup[] => {
    const groupedSettings = new Map<
      string,
      { category: string; settings: SettingParams[] }
    >()

    filteredSettingIds.value.forEach((id) => {
      const setting = settingStore.settingsById[id]
      const info = getSettingInfo(setting)
      const groupKey =
        activeCategory === null
          ? `${info.category}/${info.subCategory}`
          : info.subCategory

      if (activeCategory === null || activeCategory.label === info.category) {
        let group = groupedSettings.get(groupKey)
        if (!group) {
          group = {
            category: info.category,
            settings: [],
          }
          groupedSettings.set(groupKey, group)
        }
        group.settings.push(setting)
      }
    })

    return [...groupedSettings].map(([key, { category, settings }]) => ({
      label: activeCategory === null ? key.split('/')[1] : key,
      ...(activeCategory === null ? { category } : {}),
      settings,
    }))
  }

  return {
    searchQuery,
    filteredSettingIds,
    matchedNavItemKeys,
    searchInProgress,
    searchResultsCategories,
    queryIsEmpty,
    inSearch,
    handleSearch,
    getSearchResults,
  }
}
