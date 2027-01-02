<script setup lang="ts">
import type {
  FilterOption,
  OwnershipFilterOption,
  OwnershipOption,
} from '@comfyorg/assets-core/filtering'
import VirtualGrid from '@comfyorg/design-system/common/VirtualGrid'
import type { CSSProperties } from 'vue'
import { computed, toValue, useTemplateRef } from 'vue'

import { isPaged, pagedItems } from '@/utils/pagedList'
import type { MaybePaged } from '@/utils/pagedList'

import FormDropdownMenuActions from './FormDropdownMenuActions.vue'
import FormDropdownMenuFilter from './FormDropdownMenuFilter.vue'
import FormDropdownMenuItem from './FormDropdownMenuItem.vue'
import FormDropdownSelectionOrder from './FormDropdownSelectionOrder.vue'
import type { FormDropdownItem, LayoutMode, SortOption } from './types'
import {
  THUMBNAIL_SIZE,
  useThumbnailZoom,
  zoomThumbnail,
} from './useThumbnailZoom'

interface Props {
  items: MaybePaged<FormDropdownItem>
  isSelected: (item: FormDropdownItem, index: number) => boolean
  uploadable: boolean
  filterOptions: FilterOption[]
  sortOptions: SortOption[]
  showOwnershipFilter?: boolean
  ownershipOptions?: OwnershipFilterOption[]
  showBaseModelFilter?: boolean
  baseModelOptions?: FilterOption[]
  candidateIndex?: number
  candidateLabel?: string
  selectedItems?: readonly FormDropdownItem[]
  maxSelectable?: number
  hasThumbnailSizes?: boolean
}

const {
  items,
  isSelected,
  uploadable,
  filterOptions,
  sortOptions,
  showOwnershipFilter,
  ownershipOptions,
  showBaseModelFilter,
  baseModelOptions,
  candidateIndex = -1,
  candidateLabel,
  selectedItems = [],
  maxSelectable = 1,
  hasThumbnailSizes,
} = defineProps<Props>()
const emit = defineEmits<{
  (e: 'item-click', item: FormDropdownItem, index: number): void
  (e: 'search-enter'): void
  (e: 'show-picker'): void
  (e: 'reorder', ids: string[]): void
  (e: 'deselect', id: string): void
}>()

const filterSelected = defineModel<string>('filterSelected')
const layoutMode = defineModel<LayoutMode>('layoutMode')
const thumbnailSize = defineModel<number>('thumbnailSize', {
  default: THUMBNAIL_SIZE.default,
})
const sortSelected = defineModel<string>('sortSelected')
const searchQuery = defineModel<string>('searchQuery')
const ownershipSelected = defineModel<OwnershipOption>('ownershipSelected')
const baseModelSelected = defineModel<Set<string>>('baseModelSelected')

type LayoutConfig = {
  columns: string
  itemHeight: number
  gap: string
}

function tracksOf(width: number): string {
  return `repeat(auto-fill, minmax(min(${width}px, 100%), 1fr))`
}

const LAYOUT_CONFIGS: Record<LayoutMode, LayoutConfig> = {
  grid: {
    columns: tracksOf(THUMBNAIL_SIZE.default),
    itemHeight: 120,
    gap: 'calc(var(--spacing) * 4) calc(var(--spacing) * 2)',
  },
  list: {
    columns: 'minmax(0, 1fr)',
    itemHeight: 64,
    gap: 'calc(var(--spacing) * 2)',
  },
  'list-small': {
    columns: 'minmax(0, 1fr)',
    itemHeight: 40,
    gap: 'var(--spacing)',
  },
}

const isZoomable = computed(
  () => !!hasThumbnailSizes && layoutMode.value === 'grid',
)

const layoutConfig = computed<LayoutConfig>(() => {
  if (!isZoomable.value) return LAYOUT_CONFIGS[layoutMode.value ?? 'grid']
  const tileWidth = zoomThumbnail(thumbnailSize.value, 1)
  return {
    ...LAYOUT_CONFIGS.grid,
    columns: tracksOf(tileWidth),
  }
})

const gridStyle = computed<CSSProperties>(() => ({
  display: 'grid',
  gridTemplateColumns: layoutConfig.value.columns,
  gap: layoutConfig.value.gap,
  padding: '1rem',
  width: '100%',
}))

const menuItems = computed(() => pagedItems(items))
const hasMore = computed(() => isPaged(items) && toValue(items.hasMore))
const revealIndex = computed(() =>
  searchQuery.value ? candidateIndex : menuItems.value.findIndex(isSelected),
)
const isLoadingMore = computed(() => isPaged(items) && toValue(items.isLoading))

function loadMore() {
  return isPaged(items) ? items.loadMore() : undefined
}

useThumbnailZoom(
  useTemplateRef<HTMLElement>('menuRoot'),
  thumbnailSize,
  () => isZoomable.value,
)
</script>

<template>
  <div
    ref="menuRoot"
    class="flex min-h-0 flex-1 flex-col rounded-lg bg-node py-4 outline -outline-offset-1 outline-node-border"
    data-capture-wheel="true"
    data-testid="form-dropdown-menu"
  >
    <FormDropdownMenuFilter
      v-if="filterOptions.length > 0"
      v-model:filter-selected="filterSelected"
      :filter-options
      :uploadable
      @show-picker="emit('show-picker')"
    />
    <FormDropdownMenuActions
      v-model:layout-mode="layoutMode"
      v-model:sort-selected="sortSelected"
      v-model:search-query="searchQuery"
      v-model:ownership-selected="ownershipSelected"
      v-model:base-model-selected="baseModelSelected"
      v-model:thumbnail-size="thumbnailSize"
      :has-thumbnail-sizes
      :sort-options
      :show-ownership-filter
      :ownership-options
      :show-base-model-filter
      :base-model-options
      :candidate-label
      @search-enter="emit('search-enter')"
    />
    <FormDropdownSelectionOrder
      v-if="maxSelectable > 1"
      :items="selectedItems"
      :max="maxSelectable"
      @reorder="emit('reorder', $event)"
      @deselect="emit('deselect', $event)"
    />
    <div
      v-if="menuItems.length === 0 && !hasMore"
      class="flex h-50 items-center justify-center"
    >
      <i
        :title="$t('g.noItems')"
        :aria-label="$t('g.noItems')"
        class="icon-[lucide--circle-off] size-30 text-muted-foreground/20"
      />
    </div>
    <VirtualGrid
      v-else
      :key="layoutMode"
      :items="menuItems"
      :grid-style
      :default-item-height="layoutConfig.itemHeight"
      :buffer-rows="2"
      :reveal-index
      class="mt-2 min-h-0 flex-1"
      :on-load-more="loadMore"
      :can-load-more="hasMore"
    >
      <template #item="{ item, index }">
        <FormDropdownMenuItem
          :index
          :candidate="index === candidateIndex"
          :selected="isSelected(item, index)"
          :preview-url="item.preview_url ?? ''"
          :name="item.name"
          :label="item.label"
          :layout="layoutMode"
          @click="emit('item-click', item, index)"
        />
      </template>
    </VirtualGrid>
    <div
      v-if="isLoadingMore"
      class="flex items-center justify-center py-2"
      data-testid="form-dropdown-loading-more"
    >
      <i
        :aria-label="$t('g.loading')"
        class="icon-[lucide--loader] size-6 animate-spin text-muted-foreground"
      />
    </div>
  </div>
</template>
