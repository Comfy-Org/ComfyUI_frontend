<template>
  <div
    ref="dialogRef"
    class="flex h-[min(80vh,750px)] w-full flex-col overflow-hidden rounded-lg border bg-background"
  >
    <!-- Search input row -->
    <NodeSearchInput
      ref="searchInputRef"
      v-model:search-query="searchQuery"
      :filters="filters"
      @remove-filter="emit('removeFilter', $event)"
      @navigate-down="navigateResults(1)"
      @navigate-up="navigateResults(-1)"
      @select-current="selectCurrentResult"
      @focusin="onSearchFocus"
    />

    <!-- Filter header row -->
    <div class="flex items-center">
      <NodeSearchFilterBar
        v-model:is-sidebar-open="isSidebarOpen"
        class="flex-1"
        :filters="filters"
        :active-category="rootFilter"
        :has-favorites="nodeBookmarkStore.bookmarks.length > 0"
        :has-essential-nodes="nodeAvailability.essential"
        :has-blueprint-nodes="nodeAvailability.blueprint"
        :has-partner-nodes="nodeAvailability.partner"
        :has-custom-nodes="nodeAvailability.custom"
        @toggle-filter="onToggleFilter"
        @clear-filter-group="onClearFilterGroup"
        @focus-search="nextTick(() => searchInputRef?.focus())"
        @select-category="onSelectCategory"
      />
    </div>

    <!-- Content area -->
    <div class="relative flex min-h-0 flex-1 overflow-hidden">
      <NodeSearchCategorySidebar
        v-show="isSidebarOpen"
        id="node-search-category-sidebar"
        v-model:selected-category="sidebarCategory"
        :aria-label="isMobile ? t('g.categories') : undefined"
        class="w-52 shrink-0 max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-20 max-md:bg-background max-md:shadow-md"
        :hide-chevrons="!anyTreeCategoryHasChildren"
        :hide-presets="rootFilter !== null"
        :node-defs="rootFilteredNodeDefs"
        :root-label="rootFilterLabel"
        :root-key="rootFilter ?? undefined"
        @auto-expand="selectedCategory = $event"
      />

      <!-- Mobile overlay backdrop to close sidebar on outside click -->
      <div
        v-if="isMobile && isSidebarOpen"
        data-testid="sidebar-backdrop"
        class="absolute inset-0 z-10 md:hidden"
        @click="isSidebarOpen = false"
      />

      <!-- Results list -->
      <div
        id="results-list"
        ref="resultsViewportRef"
        role="listbox"
        tabindex="-1"
        class="flex-1 overflow-y-auto py-2 pr-3 pl-1 select-none"
        @pointermove="onPointerMove"
      >
        <div
          role="presentation"
          class="relative"
          :style="{ height: `${virtualizer.getTotalSize()}px` }"
        >
          <div
            v-for="{ node, index, offsetTop } in mountedResults"
            :id="`result-item-${index}`"
            :key="node.name"
            role="option"
            data-testid="result-item"
            :tabindex="index === selectedIndex ? 0 : -1"
            :aria-selected="index === selectedIndex"
            :aria-posinset="index + 1"
            :aria-setsize="optionCount"
            :style="{ transform: `translateY(${offsetTop}px)` }"
            :class="
              cn(
                'absolute inset-x-0 top-0 flex h-14 cursor-pointer items-center rounded-lg px-4 outline-none focus-visible:ring-2 focus-visible:ring-primary',
                index === selectedIndex && 'bg-secondary',
              )
            "
            @click="emit('addNode', node, $event)"
            @keydown.down.prevent="navigateResults(1, true)"
            @keydown.up.prevent="navigateResults(-1, true)"
            @keydown.enter.prevent="selectCurrentResult"
          >
            <NodeSearchListItem
              :node-def="node"
              :current-query="searchQuery"
              show-description
              :show-source-badge="rootFilter !== RootCategory.Essentials"
              :hide-bookmark-icon="selectedCategory === RootCategory.Favorites"
            />
          </div>
        </div>
        <template v-if="agentQuery">
          <p
            v-if="displayedResults.length === 0"
            class="px-4 py-2 text-xs text-muted-foreground"
          >
            {{ $t('nodeSearch.noMatch', { query: agentQuery }) }}
          </p>
          <div v-else aria-hidden="true" class="px-4 py-2">
            <ContentDivider :width="1" />
          </div>
          <div
            :id="`result-item-${agentOptionIndex}`"
            role="option"
            data-testid="agent-option"
            :tabindex="agentOptionIndex === selectedIndex ? 0 : -1"
            :aria-selected="agentOptionIndex === selectedIndex"
            :aria-posinset="optionCount"
            :aria-setsize="optionCount"
            :class="
              cn(
                'flex h-14 cursor-pointer items-center rounded-lg px-4 outline-none focus-visible:ring-2 focus-visible:ring-primary',
                agentOptionIndex === selectedIndex && 'bg-secondary',
              )
            "
            @click="emit('askAgent', agentQuery)"
            @keydown.up.prevent="navigateResults(-1, true)"
            @keydown.enter.prevent="selectCurrentResult"
          >
            <NodeSearchAgentOption />
          </div>
        </template>
        <div
          v-else-if="displayedResults.length === 0"
          data-testid="no-results"
          class="px-4 py-8 text-center text-muted-foreground"
        >
          {{ $t('g.noResults') }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ContentDivider from '@comfyorg/design-system/common/ContentDivider'
import { cn } from '@comfyorg/tailwind-utils'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/vue-virtual'
import type { Range } from '@tanstack/vue-virtual'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { uniq } from 'es-toolkit'
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NodeSearchAgentOption from '@/components/searchbox/v2/NodeSearchAgentOption.vue'
import NodeSearchCategorySidebar, {
  DEFAULT_CATEGORY,
} from '@/components/searchbox/v2/NodeSearchCategorySidebar.vue'
import NodeSearchFilterBar from '@/components/searchbox/v2/NodeSearchFilterBar.vue'
import NodeSearchInput from '@/components/searchbox/v2/NodeSearchInput.vue'
import NodeSearchListItem from '@/components/searchbox/v2/NodeSearchListItem.vue'
import { RootCategory } from '@/components/searchbox/v2/rootCategories'
import type { RootCategoryId } from '@/components/searchbox/v2/rootCategories'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import {
  OptionFilter,
  type OptionFilterWithValue,
} from '@/platform/searchRanking/rankedSearch'
import { useSearchQueryTracking } from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import {
  BLUEPRINT_CATEGORY,
  isCustomNode,
  isEssentialNode,
  NodeSourceType,
} from '@/types/nodeSource'

const RESULT_ROW_HEIGHT_REM = 3.5
const resultRowHeightPx =
  RESULT_ROW_HEIGHT_REM *
  parseFloat(getComputedStyle(document.documentElement).fontSize)

const sourceCategoryFilters: Record<string, (n: ComfyNodeDefImpl) => boolean> =
  {
    [RootCategory.Essentials]: isEssentialNode,
    [RootCategory.Comfy]: (n) => n.nodeSource.type === NodeSourceType.Core,
    [RootCategory.Custom]: isCustomNode,
  }

/**
 * A filter backed by a plain predicate, so the category sidebar and root
 * filter bar selections can be applied inside NodeSearchService.searchNode —
 * i.e. BEFORE its `limit` slice. Filtering only after the slice makes nodes
 * ranked 65+ unreachable under any category.
 * See https://github.com/Comfy-Org/ComfyUI_frontend/issues/20696
 */
class SelectionFilter extends OptionFilter<ComfyNodeDefImpl, string> {
  readonly predicate: (node: ComfyNodeDefImpl, value: string) => boolean

  constructor(
    id: string,
    predicate: (node: ComfyNodeDefImpl, value: string) => boolean,
  ) {
    super([], { id, name: id, invokeSequence: '', getItemOptions: () => [] })
    this.predicate = predicate
  }

  public override matches(item: ComfyNodeDefImpl, value: string): boolean {
    return this.predicate(item, value)
  }
}

const { filters } = defineProps<{
  filters: OptionFilterWithValue<ComfyNodeDefImpl, string>[]
}>()

const emit = defineEmits<{
  addNode: [nodeDef: ComfyNodeDefImpl, dragEvent?: MouseEvent]
  addFilter: [filter: OptionFilterWithValue<ComfyNodeDefImpl, string>]
  removeFilter: [filter: OptionFilterWithValue<ComfyNodeDefImpl, string>]
  hoverNode: [nodeDef: ComfyNodeDefImpl | null]
  askAgent: [query: string]
}>()

const { t } = useI18n()
const { flags } = useFeatureFlags()
const nodeDefStore = useNodeDefStore()
const nodeBookmarkStore = useNodeBookmarkStore()

const nodeAvailability = computed(() => {
  let essential = false
  let blueprint = false
  let partner = false
  let custom = false
  for (const n of nodeDefStore.visibleNodeDefs) {
    if (!essential && flags.nodeLibraryEssentialsEnabled && isEssentialNode(n))
      essential = true
    if (!blueprint && n.category.startsWith(BLUEPRINT_CATEGORY))
      blueprint = true
    if (!partner && n.api_node) partner = true
    if (!custom && isCustomNode(n)) custom = true
    if (essential && blueprint && partner && custom) break
  }
  return { essential, blueprint, partner, custom }
})

const dialogRef = ref<HTMLElement>()
const resultsViewportRef = ref<HTMLElement | null>(null)
const searchInputRef = ref<InstanceType<typeof NodeSearchInput>>()

const searchQuery = ref('')
const selectedCategory = ref(DEFAULT_CATEGORY)
const selectedIndex = ref(0)

const isMobile = useBreakpoints(breakpointsTailwind).smaller('md')
const isSidebarOpen = ref(!isMobile.value)
watch(isMobile, (mobile) => {
  // On transitioning to mobile state, close the sidebar
  if (mobile) isSidebarOpen.value = false
})

function onSearchFocus() {
  if (isMobile.value) isSidebarOpen.value = false
}

// Root filter from filter bar category buttons (radio toggle)
const rootFilter = ref<RootCategoryId | null>(null)

const rootFilterLabel = computed(() => {
  switch (rootFilter.value) {
    case RootCategory.Favorites:
      return t('g.bookmarked')
    case RootCategory.Blueprint:
      return t('g.blueprints')
    case RootCategory.PartnerNodes:
      return t('g.partner')
    case RootCategory.Essentials:
      return t('g.essentials')
    case RootCategory.Comfy:
      return t('g.comfy')
    case RootCategory.Custom:
      return t('g.extensions')
    default:
      return undefined
  }
})

const rootFilteredNodeDefs = computed(() => {
  if (!rootFilter.value) return nodeDefStore.visibleNodeDefs
  const allNodes = nodeDefStore.visibleNodeDefs
  const sourceFilter = sourceCategoryFilters[rootFilter.value]
  if (sourceFilter) return allNodes.filter(sourceFilter)
  switch (rootFilter.value) {
    case RootCategory.Favorites:
      return allNodes.filter((n) => nodeBookmarkStore.isBookmarked(n))
    case RootCategory.Blueprint:
      return allNodes.filter((n) => n.category.startsWith(BLUEPRINT_CATEGORY))
    case RootCategory.PartnerNodes:
      return allNodes.filter((n) => n.api_node)
    default:
      return allNodes
  }
})

function onToggleFilter(
  filterDef: OptionFilter<ComfyNodeDefImpl, string>,
  value: string,
) {
  const existing = filters.find(
    (f) => f.filterDef.id === filterDef.id && f.value === value,
  )
  if (existing) {
    emit('removeFilter', existing)
  } else {
    emit('addFilter', { filterDef, value })
  }
}

function onClearFilterGroup(filterId: string) {
  for (const f of filters.filter((f) => f.filterDef.id === filterId)) {
    emit('removeFilter', f)
  }
}

function onSelectCategory(category: RootCategoryId) {
  if (rootFilter.value === category) {
    rootFilter.value = null
  } else {
    rootFilter.value = category
  }
  selectedCategory.value = DEFAULT_CATEGORY
  nextTick(() => searchInputRef.value?.focus())
}

// Selections from the root filter bar and the category sidebar, applied inside
// searchNode so they narrow the full ranked list before the 64-result limit.
// See https://github.com/Comfy-Org/ComfyUI_frontend/issues/20696
const rootSelectionFilter = new SelectionFilter(
  'rootSelection',
  (node, root) => {
    switch (root as RootCategoryId) {
      case RootCategory.Favorites:
        return nodeBookmarkStore.isBookmarked(node)
      case RootCategory.Blueprint:
        return node.category.startsWith(BLUEPRINT_CATEGORY)
      case RootCategory.PartnerNodes:
        return node.api_node
      case RootCategory.Essentials:
        return isEssentialNode(node)
      case RootCategory.Comfy:
        return node.nodeSource.type === NodeSourceType.Core
      case RootCategory.Custom:
        return isCustomNode(node)
      default:
        return true
    }
  },
)
const categorySelectionFilter = new SelectionFilter(
  'categorySelection',
  (node, category) => {
    // Same root-prefix normalization as getCategoryResults below: when a root
    // filter is active the selected category carries the root prefix while
    // node.category does not.
    const rootPrefix = rootFilter.value ? rootFilter.value + '/' : ''
    const categoryPath = category.startsWith(rootPrefix)
      ? category.slice(rootPrefix.length)
      : category
    const nodeCategory = node.category.startsWith(rootPrefix)
      ? node.category.slice(rootPrefix.length)
      : node.category
    return (
      nodeCategory === categoryPath ||
      nodeCategory.startsWith(categoryPath + '/')
    )
  },
)

const selectionFilters = computed<
  OptionFilterWithValue<ComfyNodeDefImpl, string>[]
>(() => {
  const selected: OptionFilterWithValue<ComfyNodeDefImpl, string>[] = []
  if (rootFilter.value) {
    selected.push({ filterDef: rootSelectionFilter, value: rootFilter.value })
  }
  if (
    selectedCategory.value !== DEFAULT_CATEGORY &&
    selectedCategory.value !== rootFilter.value
  ) {
    selected.push({
      filterDef: categorySelectionFilter,
      value: selectedCategory.value,
    })
  }
  return selected
})

const searchResults = computed(() => {
  if (!searchQuery.value && filters.length === 0) {
    return nodeDefStore.topNodeDefs
  }
  return nodeDefStore.nodeSearchService.searchNode(
    searchQuery.value,
    [...filters, ...selectionFilters.value],
    { limit: 64 },
  )
})

const sidebarCategory = computed({
  get: () => selectedCategory.value,
  set: (category: string) => {
    selectedCategory.value = category
  },
})

// Check if any tree category has children (for chevron visibility)
const anyTreeCategoryHasChildren = computed(() =>
  rootFilteredNodeDefs.value.some((n) => n.category.includes('/')),
)

function getMostRelevantResults(baseNodes: ComfyNodeDefImpl[]) {
  if (searchQuery.value || filters.length > 0) {
    const searched = searchResults.value
    if (!rootFilter.value) return searched
    const rootSet = new Set(baseNodes.map((n) => n.name))
    return searched.filter((n) => rootSet.has(n.name))
  }
  return rootFilter.value ? baseNodes : nodeDefStore.topNodeDefs
}

function getCategoryResults(baseNodes: ComfyNodeDefImpl[], category: string) {
  if (rootFilter.value && category === rootFilter.value) return baseNodes
  const rootPrefix = rootFilter.value ? rootFilter.value + '/' : ''
  const categoryPath = category.startsWith(rootPrefix)
    ? category.slice(rootPrefix.length)
    : category
  return baseNodes.filter((n) => {
    const nodeCategory = n.category.startsWith(rootPrefix)
      ? n.category.slice(rootPrefix.length)
      : n.category
    return (
      nodeCategory === categoryPath ||
      nodeCategory.startsWith(categoryPath + '/')
    )
  })
}

const displayedResults = computed<ComfyNodeDefImpl[]>(() => {
  const baseNodes = rootFilteredNodeDefs.value
  const category = selectedCategory.value

  if (category === DEFAULT_CATEGORY) return getMostRelevantResults(baseNodes)

  const hasSearch = searchQuery.value || filters.length > 0
  let source: ComfyNodeDefImpl[]
  if (hasSearch) {
    const searched = searchResults.value
    if (rootFilter.value) {
      const rootSet = new Set(baseNodes.map((n) => n.name))
      source = searched.filter((n) => rootSet.has(n.name))
    } else {
      source = searched
    }
  } else {
    source = baseNodes
  }

  const sourceFilter = sourceCategoryFilters[category]
  if (sourceFilter) return source.filter(sourceFilter)
  return getCategoryResults(source, category)
})

function rangeIncludingIndex(range: Range, index: number) {
  const indexes = defaultRangeExtractor(range)
  if (index >= range.count) return indexes
  return uniq([...indexes, index]).sort((a, b) => a - b)
}

const virtualizer = useVirtualizer({
  get count() {
    return displayedResults.value.length
  },
  get rangeExtractor() {
    const index = selectedIndex.value
    return (range: Range) => rangeIncludingIndex(range, index)
  },
  estimateSize: () => resultRowHeightPx,
  getScrollElement: () => resultsViewportRef.value,
  overscan: 5,
})

const mountedResults = computed(() =>
  virtualizer.value.getVirtualItems().flatMap(({ index, start }) => {
    const node = displayedResults.value[index]
    return node ? [{ node, index, offsetTop: start }] : []
  }),
)

const askAgentPort = useAskAgentPort()
const agentQuery = computed(() =>
  askAgentPort.canAskAgent.value ? searchQuery.value.trim() : '',
)
const agentOptionIndex = computed(() => displayedResults.value.length)
const optionCount = computed(
  () => displayedResults.value.length + (agentQuery.value ? 1 : 0),
)

const hoveredNodeDef = computed(
  () => displayedResults.value[selectedIndex.value] ?? null,
)

useSearchQueryTracking('node_modal', searchQuery, displayedResults)

watch(
  hoveredNodeDef,
  (newVal) => {
    emit('hoverNode', newVal)
  },
  { immediate: true },
)

watch([selectedCategory, searchQuery, rootFilter, () => filters.length], () => {
  selectedIndex.value = 0
  virtualizer.value.scrollToOffset(0)
})

function onPointerMove(event: PointerEvent) {
  const item = (event.target as HTMLElement).closest<HTMLElement>(
    '[role=option]',
  )
  if (!item) return
  const index = Number(item.id.replace('result-item-', ''))
  if (isNaN(index) || index === selectedIndex.value) return
  selectedIndex.value = index
  if (resultsViewportRef.value?.contains(document.activeElement))
    item.focus({ preventScroll: true })
}

async function navigateResults(direction: number, focusItem = false) {
  const targetIndex = selectedIndex.value + direction
  if (targetIndex < 0 || targetIndex >= optionCount.value) return

  selectedIndex.value = targetIndex
  await nextTick()

  const targetOption = dialogRef.value?.querySelector<HTMLElement>(
    `#result-item-${targetIndex}`,
  )
  targetOption?.scrollIntoView({ block: 'nearest' })
  if (focusItem) targetOption?.focus()
}

function selectCurrentResult() {
  const node = displayedResults.value[selectedIndex.value]
  if (node) emit('addNode', node)
  else if (agentQuery.value && selectedIndex.value === agentOptionIndex.value)
    emit('askAgent', agentQuery.value)
}
</script>
