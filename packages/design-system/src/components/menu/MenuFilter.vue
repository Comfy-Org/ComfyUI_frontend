<script setup lang="ts">
import { DropdownMenuFilter } from 'reka-ui'
import { computed, ref } from 'vue'

import type { MenuItem, MenuItemFilter } from './types'

const { filter, items } = defineProps<{
  filter: MenuItemFilter
  items: MenuItem[]
}>()

const query = ref('')
const shown = computed(() =>
  query.value.trim() ? filter.search(query.value) : items
)
</script>

<template>
  <div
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
  <slot :items="shown" />
  <div
    v-if="!shown.length"
    data-part="menu-empty"
    class="px-3 py-1.5 text-sm text-muted-foreground"
  >
    {{ filter.emptyLabel }}
  </div>
</template>
