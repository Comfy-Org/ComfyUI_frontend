<template>
  <BaseModalLayout
    :labels="modalLayoutLabels"
    :content-title="$t('g.settings')"
    data-testid="settings-dialog"
    size="md"
    :content-padding="isWorkspaceCategoryActive ? 'none' : 'default'"
    header-padding="symmetric"
    :close-button-variant="closeButtonVariant"
    :close-icon="closeIcon"
    @close="onClose"
  >
    <template #leftPanelHeaderTitle>
      <i class="icon-[lucide--settings]" />
      <h2 class="text-base text-foreground">{{ $t('g.settings') }}</h2>
    </template>

    <template #leftPanel>
      <div class="px-3">
        <SearchInput
          v-model:model-value="searchQuery"
          :clear-label="$t('g.clear')"
          :accessible-label="$t('g.searchSettings') + '...'"
          size="md"
          class="rounded-lg ring-1 ring-border/50"
          :placeholder="$t('g.searchSettings') + '...'"
          :debounce-time="128"
          :autofocus="activeCategoryKey !== 'keybinding'"
          @search="handleSearch"
        />
      </div>

      <nav
        ref="navRef"
        class="flex scrollbar-hide flex-1 flex-col gap-1 overflow-y-auto px-3 pt-1 pb-4"
      >
        <div
          v-for="(group, index) in navGroups"
          :key="index"
          class="flex flex-col gap-2"
        >
          <NavTitle :title="group.title" />
          <NavItem
            v-for="item in group.items"
            :key="item.id"
            :data-nav-id="item.id"
            :icon="item.icon"
            :badge="item.badge"
            :suffix-icon="item.suffixIcon"
            :active="activeCategoryKey === item.id"
            @click="onNavItemClick(item.id)"
          >
            {{ item.label }}
          </NavItem>
        </div>
      </nav>
    </template>

    <template #header>
      <div
        v-if="activeCategoryKey === 'keybinding'"
        id="keybinding-panel-header"
        class="flex-1"
      />
      <SettingsWorkspaceHeader
        v-else-if="isWorkspaceCategoryActive"
        :workspace-name="workspaceName"
        :subscription-tier="activeSummary?.subscriptionTier"
        :collapsed="isHeaderCollapsed"
        :large="unifiedBillingSettingsEnabled"
      />
    </template>

    <template #header-right-area>
      <div
        v-if="activeCategoryKey === 'keybinding'"
        id="keybinding-panel-actions"
      />
    </template>

    <template #content>
      <div
        :class="
          cn(
            'flex min-h-0 flex-1 flex-col',
            isWorkspaceCategoryActive && 'px-6',
          )
        "
        @scroll.capture="handlePanelScroll"
      >
        <template v-if="activePanel">
          <Suspense>
            <component :is="activePanel.component" v-bind="activePanel.props" />
            <template #fallback>
              <div>
                {{ $t('g.loadingPanel', { panel: activePanel.node.label }) }}
              </div>
            </template>
          </Suspense>
        </template>
        <template v-else-if="inSearch">
          <SettingsPanel :setting-groups="searchResults" />
        </template>
        <template v-else-if="activeSettingCategory">
          <CurrentUserMessage v-if="activeSettingCategory.label === 'Comfy'" />
          <ThemePresetMessage
            v-if="activeSettingCategory.label === 'Appearance'"
          />
          <SettingsPanel
            :setting-groups="sortedGroups(activeSettingCategory)"
          />
        </template>
      </div>
    </template>
  </BaseModalLayout>
</template>

<script setup lang="ts">
import BaseModalLayout from '@comfyorg/design-system/layout/BaseModalLayout'
import NavItem from '@comfyorg/design-system/navigation/NavItem'
import NavTitle from '@comfyorg/design-system/navigation/NavTitle'
import SearchInput from '@comfyorg/design-system/search-input/SearchInput'
import type {
  ISettingGroup,
  SettingDialogProps,
  SettingParams,
} from '@comfyorg/settings-core/types'
import { cn } from '@comfyorg/tailwind-utils'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

import { useModalLayoutLabels } from '@/components/dialog/useModalLayoutLabels'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { refreshBalanceInBackground } from '@/platform/billing/refreshBalanceInBackground'
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'
import CurrentUserMessage from '@/platform/localUsers/CurrentUserMessage.vue'
import SettingsPanel from '@/platform/settings/components/SettingsPanel.vue'
import SettingsWorkspaceHeader from '@/platform/settings/components/SettingsWorkspaceHeader.vue'
import { useSettingSearch } from '@/platform/settings/composables/useSettingSearch'
import type { SettingTreeNode } from '@/platform/settings/composables/useSettingSearch'
import { useSettingsHeaderCollapse } from '@/platform/settings/composables/useSettingsHeaderCollapse'
import { useSettingUI } from '@/platform/settings/composables/useSettingUI'
import { useSearchQueryTracking } from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
import ThemePresetMessage from '@/platform/theme/ThemePresetMessage.vue'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { flattenTree } from '@/utils/treeUtil'

const { onClose, defaultPanel, scrollToSettingId, navigationRequestId } =
  defineProps<SettingDialogProps>()

const modalLayoutLabels = useModalLayoutLabels()

const {
  defaultCategory,
  settingCategories,
  navGroups,
  navSearchTerms,
  unifiedBillingSettingsEnabled,
  findCategoryByKey,
  findPanelByKey,
} = useSettingUI(defaultPanel, scrollToSettingId)

const {
  searchQuery,
  inSearch,
  searchResultsCategories,
  matchedNavItemKeys,
  handleSearch: handleSearchBase,
  getSearchResults,
} = useSettingSearch()

const { fetchBalance } = useBillingContext()

const navRef = ref<HTMLElement | null>(null)
const activeCategoryKey = ref<string | null>(defaultCategory.value?.key ?? null)

const WORKSPACE_CATEGORY_KEYS = new Set([
  'workspace',
  'workspace-members',
  'workspace-allowlist',
])
const closeButtonVariant = computed(() =>
  unifiedBillingSettingsEnabled.value ? 'textonly' : undefined,
)
const closeIcon = computed(() =>
  unifiedBillingSettingsEnabled.value ? 'icon-[lucide--x]' : undefined,
)
const isWorkspaceCategoryActive = computed(
  () =>
    activeCategoryKey.value !== null &&
    WORKSPACE_CATEGORY_KEYS.has(activeCategoryKey.value),
)
const { workspaceName } = storeToRefs(useTeamWorkspaceStore())
const { activeSummary } = storeToRefs(useWorkspaceBillingStateStore())

const { isHeaderCollapsed, handlePanelScroll, resetHeaderCollapse } =
  useSettingsHeaderCollapse()

// A panel change swaps the scroller out from under the collapse state, and the
// state outlives the dialog, so a reopen would otherwise start collapsed.
watch(activeCategoryKey, resetHeaderCollapse)
onBeforeUnmount(resetHeaderCollapse)

const navItems = computed(() => navGroups.value.flatMap((group) => group.items))
const searchableNavItems = computed(() =>
  navItems.value.map((item) => ({
    key: item.id,
    label: item.label,
    terms: navSearchTerms.value[item.id],
  })),
)

const pickedDuringSearch = ref(false)

watch(
  () => navItems.value.map(({ id }) => id).join(),
  () => {
    if (inSearch.value && !pickedDuringSearch.value)
      handleSearchBase(searchQuery.value.trim(), searchableNavItems.value)
  },
)

watch(navItems, (items) => {
  const activeKey = activeCategoryKey.value
  if (!activeKey || items.some(({ id }) => id === activeKey)) return
  activeCategoryKey.value = items[0]?.id ?? null
})

watch([() => defaultPanel, () => navigationRequestId], ([panel]) => {
  if (!panel) return
  if (!findCategoryByKey(panel) && !findPanelByKey(panel)) return
  if (inSearch.value) {
    searchQuery.value = ''
    handleSearch('')
  }
  activeCategoryKey.value = panel
})

watch(
  [searchResultsCategories, matchedNavItemKeys],
  ([categories, navKeys]) => {
    if (!inSearch.value || (categories.size === 0 && navKeys.size === 0)) return
    const firstMatch = navGroups.value
      .flatMap((g) => g.items)
      .find((item) => {
        if (navKeys.has(item.id)) return true
        const node = findCategoryByKey(item.id)
        return node && categories.has(node.label)
      })
    activeCategoryKey.value = firstMatch?.id ?? null
  },
)

const activeSettingCategory = computed<SettingTreeNode | null>(() => {
  if (!activeCategoryKey.value) return null
  return (
    settingCategories.value.find((c) => c.key === activeCategoryKey.value) ??
    null
  )
})

const activePanel = computed(() => {
  if (!activeCategoryKey.value) return null
  return findPanelByKey(activeCategoryKey.value)
})

const getGroupSortOrder = (group: SettingTreeNode): number =>
  Math.max(0, ...flattenTree<SettingParams>(group).map((s) => s.sortOrder ?? 0))

function sortedGroups(category: SettingTreeNode): ISettingGroup[] {
  return [...(category.children ?? [])]
    .sort((a, b) => {
      const orderDiff = getGroupSortOrder(b) - getGroupSortOrder(a)
      return orderDiff !== 0 ? orderDiff : a.label.localeCompare(b.label)
    })
    .map((group) => ({
      label: group.label,
      settings: flattenTree<SettingParams>(group).sort((a, b) => {
        const sortOrderA = a.sortOrder ?? 0
        const sortOrderB = b.sortOrder ?? 0
        return sortOrderB - sortOrderA
      }),
    }))
}

function handleSearch(query: string) {
  pickedDuringSearch.value = false
  handleSearchBase(query.trim(), searchableNavItems.value)
  if (query) {
    activeCategoryKey.value = null
  } else if (!activeCategoryKey.value) {
    activeCategoryKey.value = defaultCategory.value?.key ?? null
  }
}

function onNavItemClick(id: string) {
  pickedDuringSearch.value = inSearch.value
  activeCategoryKey.value = id
}

const searchResults = computed<ISettingGroup[]>(() => getSearchResults(null))

useSearchQueryTracking('settings', searchQuery, searchResults)

// Scroll to and highlight the target setting once the correct category renders.
if (scrollToSettingId) {
  const stopScrollWatch = watch(
    activeCategoryKey,
    () => {
      void nextTick(() => {
        const el = document.querySelector(
          `[data-setting-id="${CSS.escape(scrollToSettingId)}"]`,
        )
        if (!el) return
        stopScrollWatch()
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        el.classList.add('setting-highlight')
        el.addEventListener(
          'animationend',
          () => el.classList.remove('setting-highlight'),
          { once: true },
        )
      })
    },
    { immediate: true },
  )
  onBeforeUnmount(stopScrollWatch)
}

watch(activeCategoryKey, (newKey, oldKey) => {
  if (!newKey && !inSearch.value) {
    activeCategoryKey.value = oldKey
  }
  if (newKey === 'credits') {
    void refreshBalanceInBackground(fetchBalance)
  }
  if (newKey) {
    void nextTick(() => {
      navRef.value
        ?.querySelector(`[data-nav-id="${newKey}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }
})
</script>

<style>
@media (prefers-reduced-motion: no-preference) {
  .setting-highlight {
    animation: setting-highlight-pulse 1.5s ease-in-out;
  }
}

@keyframes setting-highlight-pulse {
  0%,
  100% {
    background-color: transparent;
  }
  30% {
    background-color: color-mix(in srgb, var(--primary) 15%, transparent);
  }
}
</style>
