<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import type { ValidFavoritedWidget } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'

import { searchWidgets } from './widgetSearch'
import PanelSearchHeader from './PanelSearchHeader.vue'
import SectionValueControls from './SectionValueControls.vue'
import SectionWidgets from './SectionWidgets.vue'
import { useValueControlRows } from './useValueControlRows'

const canvasStore = useCanvasStore()
const favoritedWidgetsStore = useFavoritedWidgetsStore()
const searchQuery = ref('')
const searchedQuery = ref('')
const isFavoritesCollapsed = ref(false)
const { t } = useI18n()

const isSearching = computed(() => searchedQuery.value.trim().length > 0)

const favoritedWidgets = computed(
  () => favoritedWidgetsStore.validFavoritedWidgets
)

const label = computed(() =>
  favoritedWidgets.value.length === 0
    ? t('rightSidePanel.favoritesNone')
    : t('rightSidePanel.favorites')
)

const searchedFavoritedWidgets = shallowRef<ValidFavoritedWidget[]>(
  favoritedWidgets.value
)

const { rows: valueControlRows, isFiltered: isValueControlsFiltered } =
  useValueControlRows(() => canvasStore.rootGraphId, searchedQuery)

const showsFavorites = computed(
  () => !isSearching.value || searchedFavoritedWidgets.value.length > 0
)

const hasNoMatch = computed(
  () => !showsFavorites.value && valueControlRows.value.length === 0
)

function favoriteNodeTitle({ node }: ValidFavoritedWidget) {
  const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
  return resolveNodeDisplayName(node, {
    emptyLabel: fallbackNodeTitle,
    untitledLabel: fallbackNodeTitle
  })
}

async function searcher(query: string) {
  searchedQuery.value = query
  searchedFavoritedWidgets.value = searchWidgets(
    favoritedWidgets.value,
    query,
    favoriteNodeTitle
  )
}

function handleReorder({
  fromIndex,
  toIndex
}: {
  fromIndex: number
  toIndex: number
}) {
  const widgets = [...searchedFavoritedWidgets.value]
  const [moved] = widgets.splice(fromIndex, 1)
  if (!moved) return
  widgets.splice(toIndex, 0, moved)

  searchedFavoritedWidgets.value = widgets
  favoritedWidgetsStore.reorderFavorites(widgets)
}
</script>

<template>
  <PanelSearchHeader
    v-model="searchQuery"
    :searcher
    :update-key="favoritedWidgets"
  />
  <p
    v-if="hasNoMatch"
    class="px-4 py-10 text-center text-sm text-muted-foreground"
  >
    {{ t('rightSidePanel.noneSearchDesc') }}
  </p>
  <SectionWidgets
    v-if="showsFavorites"
    v-model:collapse="isFavoritesCollapsed"
    :label
    :widgets="searchedFavoritedWidgets"
    :is-draggable="!isSearching"
    hidden-favorite-indicator
    show-node-name
    enable-empty-state
    class="border-b"
    @reorder="handleReorder"
  >
    <template #empty>
      <div class="px-4 py-10 text-center text-sm text-muted-foreground">
        <p>{{ t('rightSidePanel.favoritesNoneDesc') }}</p>
        <i18n-t
          keypath="rightSidePanel.favoritesNoneHint"
          tag="p"
          class="mt-2 text-xs"
        >
          <template #moreIcon>
            <span
              aria-hidden="true"
              class="inline-flex size-5 items-center justify-center rounded-md bg-accent align-middle text-foreground"
            >
              <i class="icon-[lucide--more-vertical] text-sm" />
            </span>
          </template>
        </i18n-t>
      </div>
    </template>
  </SectionWidgets>
  <SectionValueControls
    :rows="valueControlRows"
    :is-filtered="isValueControlsFiltered"
    class="border-b"
  />
</template>
