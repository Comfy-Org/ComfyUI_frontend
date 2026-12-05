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
  <DropdownMenuFilter
    v-model="query"
    auto-focus
    :placeholder="filter.placeholder"
    :aria-label="filter.placeholder"
    :size="1"
    data-part="menu-filter"
    class="mb-1 h-8 w-full rounded-md border bg-secondary px-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
    @keydown.left.stop
    @keydown.right.stop
  />
  <slot :items="shown" />
  <div
    v-if="!shown.length"
    data-part="menu-empty"
    class="px-3 py-1.5 text-sm text-muted-foreground"
  >
    {{ filter.emptyLabel }}
  </div>
</template>
