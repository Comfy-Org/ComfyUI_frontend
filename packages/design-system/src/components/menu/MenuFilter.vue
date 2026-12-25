<script setup lang="ts">
import { useVirtualizer } from '@tanstack/vue-virtual'
import { DropdownMenuFilter } from 'reka-ui'
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'

import type { MenuItem, MenuItemFilter } from './types'

const {
  filter,
  items,
  inline = false,
} = defineProps<{
  filter: MenuItemFilter
  items: MenuItem[]
  inline?: boolean
}>()

const query = ref('')
const results = computed(() =>
  query.value.trim() ? filter.search(query.value) : undefined,
)

const scroller = useTemplateRef('scroller')
const virtualizer = useVirtualizer({
  get count() {
    return results.value?.length ?? 0
  },
  estimateSize: () => 48,
  getScrollElement: () => scroller.value,
  overscan: 8,
})
const rows = computed(() =>
  virtualizer.value.getVirtualItems().flatMap(({ index, key, start }) => {
    const item = results.value?.[index]
    return item ? [{ item, index, key, start }] : []
  }),
)
watch(results, () => virtualizer.value.scrollToOffset(0))

const field = useTemplateRef('field')
function filterInput() {
  return field.value?.querySelector('input')
}
onMounted(() => {
  filterInput()?.focus({ preventScroll: true })
})

function highlightThroughRekaArrowNavigation() {
  filterInput()?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown' }),
  )
}
watch(
  () => (results.value?.length === 1 ? rows.value[0]?.item : undefined),
  (onlyResult) => {
    if (onlyResult) highlightThroughRekaArrowNavigation()
  },
  { flush: 'post' },
)

function measure(row: Element | ComponentPublicInstance | null) {
  if (row instanceof Element) virtualizer.value.measureElement(row)
}
</script>

<template>
  <div
    ref="field"
    data-part="menu-filter-field"
    class="-mx-1 -mt-1 mb-1 flex h-9 items-center gap-2 border-b px-3"
  >
    <i
      data-part="menu-filter-icon"
      class="icon-[lucide--search] opacity-50"
      aria-hidden="true"
    />
    <DropdownMenuFilter
      v-model="query"
      auto-focus
      :placeholder="filter.placeholder"
      :aria-label="filter.placeholder"
      :size="1"
      data-part="menu-filter"
      class="h-9 w-full min-w-0 bg-transparent py-3 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      @keydown.left.stop
      @keydown.right.stop
    />
  </div>
  <slot v-if="!results" :items />
  <div
    v-else-if="results.length"
    ref="scroller"
    data-part="menu-filter-results"
    :class="
      inline
        ? 'max-h-80 w-full min-w-0 overflow-y-auto'
        : 'max-h-80 w-72 overflow-y-auto'
    "
  >
    <div
      class="relative"
      :style="{ height: `${virtualizer.getTotalSize()}px` }"
    >
      <div
        v-for="row in rows"
        :key="row.key.toString()"
        :ref="measure"
        :data-index="row.index"
        class="absolute inset-x-0 top-0"
        :style="{ transform: `translateY(${row.start}px)` }"
      >
        <slot :items="[row.item]" />
      </div>
    </div>
  </div>
  <div
    v-else
    data-part="menu-empty"
    class="px-3 py-1.5 text-sm text-muted-foreground"
  >
    {{ filter.emptyLabel }}
  </div>
</template>
